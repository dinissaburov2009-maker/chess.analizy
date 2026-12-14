/* bridge.js — приём ходов через локальный Termux (127.0.0.1:8765).
   Каждый FEN превращается в ход через штатный doMove(). */
(function () {
  'use strict';
  const KEY = f => f.split(' ').slice(0, 2).join(' ');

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

  function begin(fen) {
    const old = PC.mode; PC.mode = 'two';
    try { startPlay(); } finally { PC.mode = old; savePC(); }
    if (KEY(fen) !== KEY(G.fen[0])) { G.fen = [fen]; G.i = 0; moves(); pdraw(false); lvSync(); }
  }

  function setSide(me) {
    if ((me !== 'w' && me !== 'b') || !G || !G.play || G.me === me) return;
    lvStop(); G.me = me; G.fl = me === 'b';
    buildSq(); els.forEach(o => place(o, o.sq)); pdraw(false); lvSync();
  }

  function apply(fen) {
    fen = fen.trim();
    if (!new Chess().load(fen)) return;
    if (typeof G === 'undefined' || !G || !G.play) return begin(fen);
    if (G.i !== G.mv.length) go(G.mv.length);
    const cur = G.fen[G.mv.length];
    if (cur.split(' ')[0] === fen.split(' ')[0]) return;
    const p = path(cur, fen, 3);
    if (p) playFast(p);
    else begin(fen);
  }

  // Ход с планшета: короткая анимация, а тяжёлый пересчёт подсказок — после отрисовки хода
  function playFast(p) {
    const bd = document.getElementById('board'), real = lvSync;
    let pend = false;
    if (bd) { bd.classList.add('fast'); setTimeout(() => bd.classList.remove('fast'), 220); }
    lvSync = () => { pend = true; };
    try { p.forEach(m => doMove(m[0], m[1], m[2] || undefined)); }
    finally { lvSync = real; }
    if (pend) requestAnimationFrame(() => setTimeout(() => { if (G && G.play) lvSync(); }, 0));
  }

  // Значок связи в углу экрана (зелёный = Termux на связи)
  const chip = document.createElement('div');
  chip.style.cssText = 'position:fixed;right:8px;bottom:8px;z-index:99999;font:12px system-ui;color:#fff;background:#555;padding:4px 9px;border-radius:12px;opacity:.85';
  chip.textContent = '📡 Termux';
  document.body.appendChild(chip);

  const URL = 'http://127.0.0.1:8765/sse';
  let es = null, lastSeen = 0, gotPing = false, retry = null, wl = null;

  // Не даём экрану гаснуть, пока вкладка на виду (Android при этом реже рвёт связь)
  async function keepAwake() {
    if (wl || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
    try {
      wl = await navigator.wakeLock.request('screen');
      wl.addEventListener('release', () => { wl = null; });
    } catch (e) { wl = null; }
  }

  // Связь держит только одна вкладка (последняя открытая на виду):
  // Chrome даёт не больше 6 соединений на сервер, и лишние вкладки вечно висели бы «жёлтыми».
  let active = true;
  const bc = window.BroadcastChannel ? new BroadcastChannel('termux-bridge') : null;
  const claim = () => { active = true; if (bc) bc.postMessage('take'); };
  if (bc) bc.onmessage = () => {
    active = false; clearTimeout(retry);
    if (es) { es.onopen = es.onerror = es.onmessage = null; es.close(); es = null; }
    chip.style.background = '#555';                 // серый = связь в другой вкладке
  };

  function connect() {
    clearTimeout(retry);
    if (es) { es.onopen = es.onerror = es.onmessage = null; es.close(); }
    gotPing = false; lastSeen = Date.now();
    chip.style.background = '#c80';                 // оранжевый = подключаюсь
    es = new EventSource(URL);
    es.onopen = () => { lastSeen = Date.now(); chip.style.background = '#2a8f4a'; };
    es.addEventListener('ping', () => { gotPing = true; lastSeen = Date.now(); });
    es.onerror = () => {
      chip.style.background = '#a33';
      // Если браузер сдался (CLOSED), сам он уже не переподключится — делаем это вручную
      if (es.readyState === 2) { clearTimeout(retry); retry = setTimeout(connect, 1000); }
    };
    es.onmessage = ev => {
      lastSeen = Date.now();
      if (!ev.data) return;
      try {
        const [fen, me] = ev.data.split('|');
        apply(fen);
        setSide(me);
      } catch (e) {
        console.error('[2nd screen]', e);
      }
    };
  }

  // Сторож: соединение мёртвое или «зависшее» (нет пингов 25 с) — переподключаем
  setInterval(() => {
    if (!active) return;
    if (!es || es.readyState === 2 || (es.readyState === 0 && Date.now() - lastSeen > 12000) || (gotPing && Date.now() - lastSeen > 25000)) connect();
  }, 5000);

  // Вернулись на вкладку / сеть появилась — сразу переподключаемся.
  // Релей отдаёт последнюю позицию, так что доска догоняет сама.
  const wake = () => { if (document.visibilityState !== 'visible') return; claim(); keepAwake(); connect(); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') wake(); });
  addEventListener('online', wake);
  addEventListener('pageshow', wake);

  if (document.visibilityState === 'visible') claim();
  connect();
  keepAwake();
})();
