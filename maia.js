/* maia.js — нейросеть Maia (формат lc0, maia-1100…1900 .pb.gz) прямо в браузере, без зависимостей.
   API:
     await Maia.load(1600, {base:'maia/'})            -> сеть (кэшируется, держим не больше 2 штук)
     Maia.predict(net, fens, legalUci)                -> {moves:[{uci,p}], wdl:[win,draw,loss]}  (с точки зрения ходящего)
         fens — список FEN от старых к новым (последний = текущая позиция, до 8 штук берётся с конца)
         legalUci — легальные ходы ('e2e4','e7e8q'); недопревращения получают p=0
     Maia.pick(moves, {temp:1, top:0, rnd:Math.random}) -> uci   (выбор хода «как человек»)
   Поле: Maia.levels = [1100,…,1900]. */
(function (root) {
  'use strict';
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq';
  const PIECES = 'PNBRQK';

  // ---------- protobuf ----------
  function varint(b, i) { let r = 0, s = 0; for (;;) { const c = b[i++]; r += (c & 127) * Math.pow(2, s); s += 7; if (c < 128) return [r, i]; } }
  function fields(b) {
    const out = []; let i = 0;
    while (i < b.length) {
      let k; [k, i] = varint(b, i); const f = Math.floor(k / 8), t = k & 7; let v;
      if (t === 0) [v, i] = varint(b, i);
      else if (t === 2) { let l; [l, i] = varint(b, i); v = b.subarray(i, i + l); i += l; }
      else if (t === 5) { v = b.subarray(i, i + 4); i += 4; }
      else if (t === 1) { v = b.subarray(i, i + 8); i += 8; }
      else break;
      out.push([f, t, v]);
    }
    return out;
  }
  function layer(b) {
    let mn = 0, mx = 0, par = null;
    for (const [f, , v] of fields(b)) {
      if (f === 1) mn = new DataView(v.buffer, v.byteOffset, 4).getFloat32(0, true);
      else if (f === 2) mx = new DataView(v.buffer, v.byteOffset, 4).getFloat32(0, true);
      else if (f === 3) par = v;
    }
    const n = par.length >> 1, out = new Float32Array(n), dv = new DataView(par.buffer, par.byteOffset, par.length), k = (mx - mn) / 65535;
    for (let i = 0; i < n; i++) out[i] = mn + dv.getUint16(i * 2, true) * k;
    return out;
  }
  function convblock(b, cout, cin, k) { // BN сразу вшиваем в веса
    const d = {}; for (const [f, , v] of fields(b)) d[f] = layer(v);
    const w = d[1], per = cin * k * k, W = new Float32Array(w.length), B = new Float32Array(cout);
    for (let o = 0; o < cout; o++) {
      const sc = (d[5] ? d[5][o] : 1) / Math.sqrt(d[4][o] + 1e-5);
      for (let j = 0; j < per; j++) W[o * per + j] = w[o * per + j] * sc;
      B[o] = (d[6] ? d[6][o] : 0) + ((d[2] ? d[2][o] : 0) - d[3][o]) * sc;
    }
    return { w: W, b: B, cin, cout, k };
  }
  function parseNet(raw) {
    const top = fields(raw), W = top.find(x => x[0] === 10)[2], net = { res: [] };
    for (const [f, , v] of fields(W)) {
      if (f === 1) net.inp = convblock(v, 64, 112, 3);
      else if (f === 2) {
        const r = {}; for (const [f2, , v2] of fields(v)) r[f2] = v2;
        const se = {}; for (const [f3, , v3] of fields(r[3])) se[f3] = layer(v3);
        net.res.push({ c1: convblock(r[1], 64, 64, 3), c2: convblock(r[2], 64, 64, 3), se });
      }
      else if (f === 11) net.pol1 = convblock(v, 64, 64, 3);
      else if (f === 3) { const d = {}; for (const [f2, , v2] of fields(v)) d[f2] = layer(v2); net.pol2 = { w: d[1], b: d[2], cin: 64, cout: 80, k: 3 }; }
      else if (f === 6) net.val = convblock(v, 32, 64, 1);
      else if (f === 7) net.v1w = layer(v); else if (f === 8) net.v1b = layer(v);
      else if (f === 9) net.v2w = layer(v); else if (f === 10) net.v2b = layer(v);
    }
    if (!net.inp || net.res.length < 1 || !net.pol2 || !net.v2b) throw new Error('Неизвестный формат сети Maia');
    return net;
  }

  // ---------- расчёт ----------
  function conv(x, L, relu, nz) {
    const { w, b, cin, cout, k } = L, out = new Float32Array(cout * 64), p = k >> 1, per = cin * k * k;
    for (let o = 0; o < cout; o++) {
      const ob = o * 64; out.fill(b[o], ob, ob + 64);
      for (let i = 0; i < cin; i++) {
        if (nz && !nz[i]) continue;
        const xi = i * 64, wo = o * per + i * k * k;
        for (let ky = 0; ky < k; ky++) {
          const dy = ky - p, y0 = Math.max(0, -dy), y1 = Math.min(8, 8 - dy);
          for (let kx = 0; kx < k; kx++) {
            const dx = kx - p, wv = w[wo + ky * k + kx]; if (wv === 0) continue;
            const x0 = Math.max(0, -dx), x1 = Math.min(8, 8 - dx);
            for (let y = y0; y < y1; y++) {
              const ro = ob + y * 8, ri = xi + (y + dy) * 8 + dx;
              for (let xx = x0; xx < x1; xx++) out[ro + xx] += wv * x[ri + xx];
            }
          }
        }
      }
      if (relu) for (let s = 0; s < 64; s++) if (out[ob + s] < 0) out[ob + s] = 0;
    }
    return out;
  }
  function forward(net, planes, nz) {
    let x = conv(planes, net.inp, true, nz);
    for (const r of net.res) {
      const y = conv(conv(x, r.c1, true), r.c2, false), se = r.se;
      const pool = new Float32Array(64);
      for (let c = 0; c < 64; c++) { let s = 0; for (let j = 0; j < 64; j++) s += y[c * 64 + j]; pool[c] = s / 64; }
      const nh = se[2].length, h = new Float32Array(nh);
      for (let o = 0; o < nh; o++) { let s = se[2][o]; for (let c = 0; c < 64; c++) s += se[1][o * 64 + c] * pool[c]; h[o] = s > 0 ? s : 0; }
      const so = new Float32Array(128);
      for (let o = 0; o < 128; o++) { let s = se[4][o]; for (let j = 0; j < nh; j++) s += se[3][o * nh + j] * h[j]; so[o] = s; }
      const nx = new Float32Array(4096);
      for (let c = 0; c < 64; c++) {
        const g = 1 / (1 + Math.exp(-so[c])), bb = so[64 + c];
        for (let j = 0; j < 64; j++) { const v = g * y[c * 64 + j] + bb + x[c * 64 + j]; nx[c * 64 + j] = v > 0 ? v : 0; }
      }
      x = nx;
    }
    const pol = conv(conv(x, net.pol1, true), net.pol2, false);
    const v = conv(x, net.val, true), v1 = new Float32Array(128);
    for (let o = 0; o < 128; o++) { let s = net.v1b[o]; const wo = o * 2048; for (let j = 0; j < 2048; j++) s += net.v1w[wo + j] * v[j]; v1[o] = s > 0 ? s : 0; }
    const v2 = new Float32Array(3);
    for (let o = 0; o < 3; o++) { let s = net.v2b[o]; for (let j = 0; j < 128; j++) s += net.v2w[o * 128 + j] * v1[j]; v2[o] = s; }
    const m = Math.max(v2[0], v2[1], v2[2]), e = [Math.exp(v2[0] - m), Math.exp(v2[1] - m), Math.exp(v2[2] - m)], sm = e[0] + e[1] + e[2];
    return { pol, wdl: [e[0] / sm, e[1] / sm, e[2] / sm] };
  }

  // ---------- карта политики: «плоскость*64 + клетка старта» ----------
  const PMAP = (function () {
    const m = {}, dirs = [[0, 1], [1, 1], [1, 0], [1, -1], [0, -1], [-1, -1], [-1, 0], [-1, 1]],
      kn = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
    const sq = (f, r) => 'abcdefgh'[f] + (r + 1); let plane = 0;
    for (const d of dirs) for (let st = 1; st <= 7; st++, plane++)
      for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
        const f2 = f + d[0] * st, r2 = r + d[1] * st;
        if (f2 >= 0 && f2 < 8 && r2 >= 0 && r2 < 8) m[sq(f, r) + sq(f2, r2)] = plane * 64 + r * 8 + f;
      }
    for (const [dx, dy] of kn) {
      for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
        const f2 = f + dx, r2 = r + dy;
        if (f2 >= 0 && f2 < 8 && r2 >= 0 && r2 < 8) m[sq(f, r) + sq(f2, r2)] = plane * 64 + r * 8 + f;
      }
      plane++;
    }
    return m;
  })();
  const flipSq = s => s[0] + (9 - +s[1]);

  // ---------- кодирование позиции ----------
  function parse(fen) {
    const p = fen.trim().split(/\s+/), b = [];
    for (let r = 0; r < 8; r++) b.push(new Array(8).fill(null));
    p[0].split('/').forEach((row, ri) => { const r = 7 - ri; let f = 0; for (const ch of row) { if (ch >= '0' && ch <= '9') f += +ch; else b[r][f++] = ch; } });
    return { b, stm: p[1] || 'w', cast: p[2] || '-', r50: +(p[4] || 0) };
  }
  function encode(fens) {
    fens = fens.slice(-8);
    const cur = parse(fens[fens.length - 1]), black = cur.stm === 'b', planes = new Float32Array(112 * 64);
    const hist = fens.slice().reverse(), keys = hist.map(f => f.trim().split(/\s+/).slice(0, 4).join(' '));
    hist.forEach((fen, i) => {
      const { b } = parse(fen);
      for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
        const ch = b[r][f]; if (!ch) continue;
        const ours = (ch === ch.toUpperCase()) !== black, rr = black ? 7 - r : r;
        planes[(i * 13 + (ours ? 0 : 6) + PIECES.indexOf(ch.toUpperCase())) * 64 + rr * 8 + f] = 1;
      }
      if (keys.indexOf(keys[i], i + 1) >= 0) planes.fill(1, (i * 13 + 12) * 64, (i * 13 + 13) * 64);
    });
    if (hist.length < 8 && keys[keys.length - 1].split(' ').slice(0, 3).join(' ') !== START) { // FEN без истории: дублируем самую старую позицию
      const s = (hist.length - 1) * 13 * 64;
      for (let i = hist.length; i < 8; i++) planes.copyWithin(i * 13 * 64, s, s + 12 * 64);
    }
    const c = cur.cast, has = ch => c.indexOf(ch) >= 0, set = (pl, v) => { if (v) planes.fill(1, pl * 64, pl * 64 + 64); };
    set(104, has(black ? 'q' : 'Q')); set(105, has(black ? 'k' : 'K')); set(106, has(black ? 'Q' : 'q')); set(107, has(black ? 'K' : 'k'));
    set(108, black); planes.fill(cur.r50, 109 * 64, 110 * 64); set(111, 1);
    const nz = new Uint8Array(112);
    for (let i = 0; i < 112; i++) { for (let j = 0; j < 64; j++) if (planes[i * 64 + j] !== 0) { nz[i] = 1; break; } }
    return { planes, nz, black };
  }

  // ---------- публичное ----------
  function predict(net, fens, legal) {
    const { planes, nz, black } = encode(fens), { pol, wdl } = forward(net, planes, nz);
    const lg = [];
    for (const u of legal) {
      if (u.length === 5 && u[4] !== 'q') { lg.push(-Infinity); continue; }
      const a = u.slice(0, 2), b = u.slice(2, 4), key = black ? flipSq(a) + flipSq(b) : a + b, idx = PMAP[key];
      lg.push(idx === undefined ? -Infinity : pol[idx]);
    }
    let mx = -Infinity; for (const v of lg) if (v > mx) mx = v;
    const e = lg.map(v => v === -Infinity ? 0 : Math.exp(v - mx)), s = e.reduce((a, b) => a + b, 0) || 1;
    const moves = legal.map((u, i) => ({ uci: u, p: e[i] / s })).sort((a, b) => b.p - a.p);
    return { moves, wdl };
  }
  function pick(moves, o) {
    o = o || {}; const T = o.temp == null ? 1 : o.temp, rnd = o.rnd || Math.random;
    let m = moves.filter(x => x.p > 0); if (o.top > 0) m = m.slice(0, o.top); if (!m.length) return moves[0] && moves[0].uci;
    if (T <= 0.01) return m[0].uci;
    const w = m.map(x => Math.pow(x.p, 1 / T)), s = w.reduce((a, b) => a + b, 0); let k = rnd() * s;
    for (let i = 0; i < m.length; i++) { k -= w[i]; if (k <= 0) return m[i].uci; }
    return m[m.length - 1].uci;
  }

  const cache = new Map();
  async function gunzip(buf) {
    if (typeof DecompressionStream !== 'undefined') {
      const ds = new DecompressionStream('gzip'), r = new Response(new Blob([buf]).stream().pipeThrough(ds));
      return new Uint8Array(await r.arrayBuffer());
    }
    throw new Error('Браузер не поддерживает распаковку gzip (DecompressionStream)');
  }
  async function load(level, o) {
    o = o || {}; const base = o.base || 'maia/', url = base + 'maia-' + level + '.pb.gz';
    if (cache.has(level)) { const n = cache.get(level); cache.delete(level); cache.set(level, n); return n; }
    let buf; if (o.read) buf = await o.read(url); else { const r = await fetch(url); if (!r.ok) throw new Error('Нет файла ' + url); buf = await r.arrayBuffer(); }
    const raw = o.gunzip ? await o.gunzip(buf) : await gunzip(buf), net = parseNet(raw); net.level = level;
    cache.set(level, net); while (cache.size > 2) cache.delete(cache.keys().next().value);
    return net;
  }
  const api = { load, parseNet, predict, pick, encode, levels: [1100, 1200, 1300, 1400, 1500, 1600, 1700, 1800, 1900] };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Maia = api;
})(typeof self !== 'undefined' ? self : this);
