/* bridge.js — «Второй экран» внутри основного приложения.
   Принимает позиции (FEN) с планшета через ppng.io и ведёт ПАРТИЮ В САМОМ ПРИЛОЖЕНИИ:
   каждый новый FEN превращается в ход(ы) через штатный doMove(), поэтому подсказки, теория,
   уровни, оценка ходов и таймеры работают точно так же, как в обычной игре.
   Режим партии — «Игра за обе стороны» (соперник сам НЕ ходит, ходы приходят с планшета).
   Свой цвет выбери в настройках партии ("Белые"/"Чёрные") — подсказки показываются за него.
   Топик общий с second-screen.html (localStorage 'ss_topic'). */
(function () {
  'use strict';
  const KEY = f => f.split(' ').slice(0, 2).join(' ');       // расстановка + чей ход (рокировки/ep у chess.com могут отличаться)
  let TOPIC = new URLSearchParams(location.search).get('t') || localStorage.getItem('ss_topic');
  if (!TOPIC) { const r = crypto.getRandomValues(new Uint8Array(9)); TOPIC = 'ss-' + Array.from(r, b => b.toString(36).padStart(2, '0')).join(''); }
  try { localStorage.setItem('ss_topic', TOPIC); } catch (e) {}

  // Ищем цепочку из ≤depth ходов от позиции from до позиции target (если пришло сразу 2–3 хода)
  function path(from, target, depth) {
    const t = KEY(target); let layer = [{ fen: from, mv: [] }];
    for (let d = 0; d < depth; d++) {
      const next = [];
      for (const n of layer) {
        const c = new Chess(n.fen);
        for (const m of c.moves({ verbose: true })) {
          c.move(m); const f = c.fen(), mv = n.mv.concat([[m.from, m.to, m.promotion]]);
          if (KEY(f) === t) return mv;
          next.push({ fen: f, mv }); c.undo();
        }
      }
      layer = next; if (layer.length > 1500) break;
    }
    return null;
  }

  // Новая партия: штатный startPlay() в режиме «две стороны», потом возвращаем сохранённый режим пользователя
  function begin(fen) {
    const old = PC.mode; PC.mode = 'two';
    try { startPlay(); } finally { PC.mode = old; savePC(); }
    if (KEY(fen) !== KEY(G.fen[0])) { G.fen = [fen]; G.i = 0; moves(); pdraw(false); lvSync(); } // партия не с начальной позиции
  }

  // цвет игрока приходит с доски (кто снизу — тот и вы)
  function setSide(me) {
    if ((me !== 'w' && me !== 'b') || !G || !G.play || G.me === me) return;
    lvStop(); G.me = me; G.fl = me === 'b';
    buildSq(); els.forEach(o => place(o, o.sq)); pdraw(false); lvSync();
  }

  function apply(fen) {
    fen = fen.trim();
    if (!new Chess().load(fen)) return;
    if (typeof G === 'undefined' || !G || !G.play) return begin(fen);
    if (G.i !== G.mv.length) go(G.mv.length);                 // если листали назад — вернуться к текущей позиции
    const cur = G.fen[G.mv.length];
    // фигуры не двигались: не перезапускаем партию, даже если отправщик ошибся с очередью хода
    if (cur.split(' ')[0] === fen.split(' ')[0]) return;
    const p = path(cur, fen, 3);
    if (p) p.forEach(m => doMove(m[0], m[1], m[2] || undefined));          // ход(ы) → обычная логика приложения
    else begin(fen);                                          // не сходится (новая партия/откат хода) → начинаем заново
  }

  // ---- значок связи в углу (клик — показать/сменить топик) ----
  const chip = document.createElement('div');
  chip.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:99999;font:12px system-ui;color:#fff;background:#555;padding:4px 9px;border-radius:12px;opacity:.8;cursor:pointer';
  chip.textContent = '📡 2-й экран';
  chip.onclick = () => {
    const v = prompt('Топик для скрипта на планшете (можно изменить):', TOPIC);
    if (v && v.trim() && v.trim() !== TOPIC) { TOPIC = v.trim(); localStorage.setItem('ss_topic', TOPIC); connect(); }
  };
  document.body.appendChild(chip);

  let activeConn = 0;
  async function connect() {
    const id = ++activeConn;
    chip.style.background = '#2b6cb0'; // синий = ждёт позицию
    while (id === activeConn) {
      try {
        const res = await fetch('https://ppng.io/' + encodeURIComponent(TOPIC), { cache: 'no-store' });
        if (id !== activeConn) break;
        if (!res.ok) throw new Error(res.status);
        chip.style.background = '#2a8f4a'; // зелёный = связь работает
        const msg = (await res.text()).trim();
        if (msg) {
          try { const [fen, me] = msg.split('|'); apply(fen); setSide(me); } catch (e) { console.error('[2nd screen]', e); }
        }
      } catch (e) {
        if (id !== activeConn) break;
        chip.style.background = '#a33';
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  }
  connect();
})();
