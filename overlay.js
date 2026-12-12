/* overlay.js — отдаёт подсказки скрипту на chess.com через postMessage (только по его запросу) */
(function () {
  'use strict';
  const OK = /^https:\/\/([\w-]+\.)?chess\.com$/;
  let to = null, origin = '', n = 1, seen = 0;
  addEventListener('message', e => {
    if (!OK.test(e.origin) || typeof e.data !== 'string') return;
    let d; try { d = JSON.parse(e.data); } catch (x) { return; }
    if (d.type !== 'ov:hello') return;
    to = e.source; origin = e.origin; n = Math.max(1, Math.min(3, d.n | 0)); seen = Date.now();
  });
  function state() {
    if (typeof G === 'undefined' || !G || !G.play) return null;
    const i = G.i, fen = G.fen[i], r = G.R[i];
    const s = { fen, sf: [], maia: [], ev: null, mark: null, theory: '', clock: '', timer: '' };
    if (hint && sideOk() && !G.resign && r && r.l) {
      const vis = r.l.filter(lnVis), mine = vis.filter(x => x.mp != null);
      if (mine.length) {
        s.maia = mine.slice(0, n).map(x => x.pv[0]);
        s.sf = vis.filter(x => x.best).slice(0, 1).map(x => x.pv[0]);
      } else s.sf = vis.slice(0, n).map(x => x.pv[0]);
    }
    if (r) s.ev = { p: wp(r.sc), t: fmt(r.sc) };
    const a = i > 0 && PC.live !== false ? G.A[i - 1] : null;
    if (a) { const k = CL[a.c]; s.mark = { sq: G.mv[i - 1].to, sym: k[0], col: k[1], name: k[2] }; }
    try {
      const b = bookRows(i);
      if (b.length) s.theory = 'Теория: ' + b.slice(0, 3).map(x => x.san + (x.nm ? ' · ' + x.nm : '')).join(', ');
      else if (i && G.bk[i - 1]) s.theory = 'Теория';
    } catch (e) {}
    if (G.ck) s.clock = '♔ ' + ckFmt(G.ck.w) + '   ♚ ' + ckFmt(G.ck.b);
    const t = document.getElementById('tmr');
    if (t && !t.hidden) s.timer = t.textContent;
    return s;
  }
  setInterval(() => {
    if (!to || Date.now() - seen > 5000) return;
    try { to.postMessage(JSON.stringify({ type: 'ov:state', s: state() }), origin); } catch (e) {}
  }, 250);
})();
