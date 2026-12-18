#!/usr/bin/env python3
"""
build_times.py — собирает times.json (время на ход по реальным партиям Lichess) для timer.js.
Без внешних библиотек, нужен только Python 3.8+.

Вход (любой из вариантов, можно несколько файлов):
  • .pgn / .pgn.bz2 — выгрузка database.lichess.org (в ней должны быть {[%clk ...]});
  • .ndjson         — партии из API Lichess с clocks=true (в них время в сотых долях секунды).
  • '-'             — читать PGN из stdin, например для .zst:
        zstd -dc lichess_db_standard_rated_2024-05.pgn.zst | python3 build_times.py -

Пример:
  python3 build_times.py lichess_2024-05.pgn.bz2 -o times.json --per-bucket 500
Параметры:
  --per-bucket N   сколько партий набирать на каждую пару (контроль, рейтинг), по умолчанию 500
  --max-games N    потолок числа прочитанных партий (по умолчанию 200000)
  --lv-min/--lv-max диапазон рейтингов, по умолчанию 600..2500
  --min-samples N  минимум ходов в группе, иначе группа не записывается (по умолчанию 60)

Ключи совпадают с форматом, который читает timer.js:
  контроль|рейтинг|тип_хода|фаза|(мало_ходов 0/1)|(цейтнот 0/1), затем укороченные ключи
  контроль|рейтинг|тип_хода|фаза и контроль|рейтинг.
В каждой группе 9 перцентилей времени хода (2, 10, 25, 40, 50, 60, 75, 90, 98 %).
Служебные ключи: _lv — диапазон рейтингов, _res — шаг данных в секундах (1 — целые секунды).
"""
import sys, re, json, bz2, argparse, random, collections, gzip

# ------------------------------------------------------------------ мини-движок
F = 'abcdefgh'
N8 = [(1, 2), (2, 1), (-1, 2), (-2, 1), (1, -2), (2, -1), (-1, -2), (-2, -1)]
KD = [(a, b) for a in (-1, 0, 1) for b in (-1, 0, 1) if a or b]
BD = [(1, 1), (1, -1), (-1, 1), (-1, -1)]
RD = [(1, 0), (-1, 0), (0, 1), (0, -1)]


def inb(x, y):
    return 0 <= x < 8 and 0 <= y < 8


def start():
    b = {}
    for i, p in enumerate('RNBQKBNR'):
        b[(i, 0)] = 'w' + p; b[(i, 7)] = 'b' + p
        b[(i, 1)] = 'wP'; b[(i, 6)] = 'bP'
    return {'b': b, 't': 'w', 'c': {'wK', 'wQ', 'bK', 'bQ'}, 'ep': None}


def attacked(b, sq, by):
    x, y = sq
    for dx, dy in N8:
        if b.get((x + dx, y + dy)) == by + 'N': return True
    for dx, dy in KD:
        if b.get((x + dx, y + dy)) == by + 'K': return True
    d = 1 if by == 'w' else -1
    for dx in (-1, 1):
        if b.get((x + dx, y - d)) == by + 'P': return True
    for ds, ps in ((BD, 'BQ'), (RD, 'RQ')):
        for dx, dy in ds:
            i, j = x + dx, y + dy
            while inb(i, j):
                p = b.get((i, j))
                if p:
                    if p[0] == by and p[1] in ps: return True
                    break
                i += dx; j += dy
    return False


def pseudo(s):
    b = s['b']; t = s['t']; out = []
    for (x, y), p in list(b.items()):
        if p[0] != t: continue
        k = p[1]
        if k == 'P':
            d = 1 if t == 'w' else -1; st = 1 if t == 'w' else 6
            if inb(x, y + d) and (x, y + d) not in b:
                out.append(((x, y), (x, y + d), k, 'n'))
                if y == st and (x, y + 2 * d) not in b: out.append(((x, y), (x, y + 2 * d), k, 'dbl'))
            for dx in (-1, 1):
                q = (x + dx, y + d)
                if q in b and b[q][0] != t: out.append(((x, y), q, k, 'cap'))
                elif q == s['ep']: out.append(((x, y), q, k, 'ep'))
        elif k in 'NK':
            for dx, dy in (N8 if k == 'N' else KD):
                q = (x + dx, y + dy)
                if inb(*q) and (q not in b or b[q][0] != t): out.append(((x, y), q, k, 'n'))
        else:
            ds = {'B': BD, 'R': RD, 'Q': BD + RD}[k]
            for dx, dy in ds:
                i, j = x + dx, y + dy
                while inb(i, j):
                    if (i, j) in b:
                        if b[(i, j)][0] != t: out.append(((x, y), (i, j), k, 'n'))
                        break
                    out.append(((x, y), (i, j), k, 'n')); i += dx; j += dy
    return out


def apply(s, m, promo=None):
    b = dict(s['b']); f, to, k, kind = m; t = s['t']
    p = b.pop(f)
    if kind == 'ep': b.pop((to[0], f[1]))
    if k == 'P' and to[1] in (0, 7): p = t + (promo or 'Q')
    b[to] = p
    c = set(s['c'])
    if k == 'K': c -= {t + 'K', t + 'Q'}
    for sq, r in (((0, 0), 'wQ'), ((7, 0), 'wK'), ((0, 7), 'bQ'), ((7, 7), 'bK')):
        if f == sq or to == sq: c.discard(r)
    ep = (f[0], (f[1] + to[1]) // 2) if kind == 'dbl' else None
    return {'b': b, 't': 'b' if t == 'w' else 'w', 'c': c, 'ep': ep}


def kingsq(b, t):
    for q, p in b.items():
        if p == t + 'K': return q


def legal(s):
    r = []; t = s['t']; o = 'b' if t == 'w' else 'w'
    for m in pseudo(s):
        n = apply(s, m)
        if not attacked(n['b'], kingsq(n['b'], t), o): r.append(m)
    b = s['b']; y = 0 if t == 'w' else 7
    if not attacked(b, (4, y), o):
        if t + 'K' in s['c'] and (5, y) not in b and (6, y) not in b and b.get((7, y)) == t + 'R' \
                and not attacked(b, (5, y), o) and not attacked(b, (6, y), o):
            r.append(((4, y), (6, y), 'K', 'OO'))
        if t + 'Q' in s['c'] and all((i, y) not in b for i in (1, 2, 3)) and b.get((0, y)) == t + 'R' \
                and not attacked(b, (3, y), o) and not attacked(b, (2, y), o):
            r.append(((4, y), (2, y), 'K', 'OOO'))
    return r


SAN_RE = re.compile(r'([NBRQK])?([a-h])?([1-8])?(x)?([a-h][1-8])(=([NBRQ]))?')


def step(s, san, L):
    """Ход SAN из списка легальных L. Возвращает (новая позиция, это взятие, поле назначения) или None."""
    t = s['t']
    x = san.rstrip('+#')
    if x in ('O-O', 'O-O-O', '0-0', '0-0-0'):
        want = 'OO' if x in ('O-O', '0-0') else 'OOO'
        for m in L:
            if m[3] == want:
                n = apply(s, m); b = n['b']; y = m[0][1]
                if want == 'OO': b[(5, y)] = b.pop((7, y))
                else: b[(3, y)] = b.pop((0, y))
                n['c'] -= {t + 'K', t + 'Q'}
                return n, False, m[1]
        return None
    mm = SAN_RE.fullmatch(x)
    if not mm: return None
    pc = mm.group(1) or 'P'
    df, dr, cap, dst, pr = mm.group(2), mm.group(3), mm.group(4), mm.group(5), mm.group(7)
    to = (F.index(dst[0]), int(dst[1]) - 1)
    c = [m for m in L if m[3] not in ('OO', 'OOO') and m[2] == pc and m[1] == to
         and (not df or F[m[0][0]] == df) and (not dr or str(m[0][1] + 1) == dr)]
    if len(c) != 1: return None
    m = c[0]
    iscap = (to in s['b']) or m[3] == 'ep'
    if bool(cap) != iscap: return None
    return apply(s, m, pr), iscap, to


# ------------------------------------------------------------------ чтение партий
CLK = re.compile(r'\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]')
TOK = re.compile(r'\{[^}]*\}|\([^)]*\)|\$\d+|\d+\.(?:\.\.)?|1-0|0-1|1/2-1/2|\*|[A-Za-z][A-Za-z0-9=+#\-]*')


def open_any(path):
    if path == '-': return sys.stdin
    if path.endswith('.bz2'): return bz2.open(path, 'rt', encoding='utf-8', errors='replace')
    if path.endswith('.gz'): return gzip.open(path, 'rt', encoding='utf-8', errors='replace')
    if path.endswith('.zst'):
        sys.exit('Файл .zst: распакуйте его через  zstd -dc файл.zst | python3 build_times.py -')
    return open(path, 'r', encoding='utf-8', errors='replace')


def games_pgn(f):
    hdr = {}; mt = []
    for line in f:
        line = line.strip()
        if line.startswith('[') and line.endswith(']'):
            if mt:  # началась новая партия
                yield hdr, ' '.join(mt)
                hdr = {}; mt = []
            m = re.match(r'\[(\w+)\s+"(.*)"\]', line)
            if m: hdr[m.group(1)] = m.group(2)
        elif line:
            mt.append(line)
    if hdr and mt: yield hdr, ' '.join(mt)


def parse_pgn_game(hdr, text):
    tc = hdr.get('TimeControl', '')
    m = re.fullmatch(r'(\d+)\+(\d+)', tc)
    if not m: return None
    base, inc = int(m.group(1)), int(m.group(2))
    sans = []; clks = []
    for tok in TOK.findall(text):
        if tok[0] == '{':
            c = CLK.search(tok)
            if c and sans and len(clks) < len(sans):
                clks.append(int(c.group(1)) * 3600 + int(c.group(2)) * 60 + float(c.group(3)))
        elif tok[0] in '($' or tok[0].isdigit() or tok in ('*',):
            continue
        else:
            sans.append(tok.rstrip('!?'))
            while len(clks) < len(sans) - 1: clks.append(None)
    if len(clks) < len(sans): clks += [None] * (len(sans) - len(clks))
    try:
        we, be = int(hdr['WhiteElo']), int(hdr['BlackElo'])
    except (KeyError, ValueError):
        return None
    if hdr.get('WhiteTitle') == 'BOT' or hdr.get('BlackTitle') == 'BOT': return None
    return base, inc, (we, be), sans, clks


def parse_ndjson_game(line):
    try:
        g = json.loads(line)
        ck = g['clock']; base, inc = int(ck['initial']), int(ck['increment'])
        we = g['players']['white']['rating']; be = g['players']['black']['rating']
        sans = g['moves'].split(); clks = [c / 100.0 for c in g['clocks']]
    except (KeyError, ValueError, TypeError):
        return None
    if len(clks) < len(sans): clks += [None] * (len(sans) - len(clks))
    return base, inc, (we, be), sans, clks


def speed_of(base, inc):
    est = base + 40 * inc
    if est < 30: return None          # ультрапуля — не нужна
    if est < 180: return 'bullet'
    if est < 480: return 'blitz'
    return 'rapid'                    # рапид и классика вместе


def process(game, args, acc, stats):
    base, inc, elos, sans, clks = game
    ctl = speed_of(base, inc)
    if not ctl: return
    if len(sans) < 12 or any(c is None for c in clks[:len(sans)]): return
    lv = [min(args.lv_max, max(args.lv_min, int(round(e / 100.0)) * 100)) for e in elos]
    if all(stats['games'][(ctl, l)] >= args.per_bucket for l in lv): return
    # берсерк (время урезано вдвое): первая запись часов заметно меньше базы
    if clks[0] < base * 0.9 or clks[1] < base * 0.9: return
    if any(abs(c - round(c)) > 1e-6 for c in clks[:6]): stats['frac'] += 1
    s = start(); prev = [base, base]; last_cap_to = None; last_was_cap = False
    rows = []
    for ply, san in enumerate(sans[:120]):
        L = legal(s)
        side = ply % 2
        r = step(s, san, L)
        if r is None: return                       # партия не разобралась — не берём целиком
        ns, iscap, to = r
        nlegal = len(L)
        if ply >= 2:                                # первые ходы каждой стороны без времени
            spent = prev[side] + inc - clks[ply]
            if spent < 0: spent = 0.0
            if spent <= base:                       # отбрасываем явные артефакты
                num = ply // 2 + 1
                recap = last_was_cap and iscap and last_cap_to == to
                kind = 'o' if nlegal == 1 else 'r' if recap else 'c' if iscap else 'h' if ('+' in san or '#' in san) else 'q'
                ph = 'a' if num <= 8 else 'b' if num <= 30 else 'c'
                low = 1 if prev[side] < max(15, base * 0.15) else 0
                rows.append((side, kind, ph, 0 if nlegal <= 25 else 1, low, spent))
        prev[side] = clks[ply]
        last_was_cap = iscap; last_cap_to = to
        s = ns
    for side, kind, ph, nb, low, spent in rows:
        l = lv[side]
        acc[(ctl, l, kind, ph, nb, low)].append(spent)
    for side in (0, 1):
        stats['games'][(ctl, lv[side])] += 1
    stats['used'] += 1


QS = [.02, .1, .25, .4, .5, .6, .75, .9, .98]


def quantiles(v):
    v = sorted(v); n = len(v)
    out = []
    for q in QS:
        pos = q * (n - 1); i = int(pos); f = pos - i
        x = v[i] if i + 1 >= n else v[i] * (1 - f) + v[i + 1] * f
        out.append(round(x, 2))
    return out


def build(acc, args, res):
    out = {'_lv': [args.lv_min, args.lv_max], '_res': res}
    agg4 = collections.defaultdict(list); agg2 = collections.defaultdict(list)
    for (ctl, l, kind, ph, nb, low), v in acc.items():
        agg4[(ctl, l, kind, ph)].extend(v)
        agg2[(ctl, l)].extend(v)
        if len(v) >= args.min_samples:
            out['|'.join([ctl, str(l), kind, ph, str(nb), str(low)])] = quantiles(v)
    for (ctl, l, kind, ph), v in agg4.items():
        if len(v) >= args.min_samples: out['|'.join([ctl, str(l), kind, ph])] = quantiles(v)
    for (ctl, l), v in agg2.items():
        if len(v) >= args.min_samples: out['|'.join([ctl, str(l)])] = quantiles(v)
    return out


def main():
    ap = argparse.ArgumentParser(description='Сборка times.json из партий Lichess')
    ap.add_argument('files', nargs='+')
    ap.add_argument('-o', '--out', default='times.json')
    ap.add_argument('--per-bucket', type=int, default=500)
    ap.add_argument('--max-games', type=int, default=200000)
    ap.add_argument('--lv-min', type=int, default=600)
    ap.add_argument('--lv-max', type=int, default=2500)
    ap.add_argument('--min-samples', type=int, default=60)
    args = ap.parse_args()
    acc = collections.defaultdict(list)
    stats = {'games': collections.defaultdict(int), 'used': 0, 'read': 0, 'frac': 0}
    done = False
    for path in args.files:
        f = open_any(path)
        first = f.readline()
        if first.lstrip().startswith('{'):          # NDJSON
            def it():
                yield first
                yield from f
            for line in it():
                if not line.strip(): continue
                g = parse_ndjson_game(line); stats['read'] += 1
                if g: process(g, args, acc, stats)
                if stats['read'] % 2000 == 0: print('прочитано', stats['read'], 'взято', stats['used'], file=sys.stderr)
                if stats['read'] >= args.max_games: done = True; break
        else:
            def it2():
                yield first
                yield from f
            for hdr, text in games_pgn(it2()):
                stats['read'] += 1
                g = parse_pgn_game(hdr, text)
                if g: process(g, args, acc, stats)
                if stats['read'] % 2000 == 0: print('прочитано', stats['read'], 'взято', stats['used'], file=sys.stderr)
                if stats['read'] >= args.max_games: done = True; break
        if done: break
    nrows = sum(len(v) for v in acc.values())
    res = 0.01 if nrows and stats['frac'] > 0.2 * stats['used'] else 1
    out = build(acc, args, res)
    with open(args.out, 'w', encoding='utf-8') as fo:
        json.dump(out, fo, ensure_ascii=False, separators=(',', ':'))
    print('партий прочитано %d, использовано %d, ходов %d, ключей %d, шаг данных %s с' %
          (stats['read'], stats['used'], nrows, len(out) - 2, res), file=sys.stderr)


if __name__ == '__main__':
    main()
