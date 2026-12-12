"""Время на ход по партиям людей: PGN из stdin -> times.json. Ключ: контроль|уровень|тип|фаза|ходов|цейтнот."""
import sys, io, re, json, collections, chess.pgn

PER = int(sys.argv[1]) if len(sys.argv) > 1 else 800  # партий на каждую пару контроль+уровень
data = collections.defaultdict(list)
done = collections.Counter()

def games():
    head, body = {}, []
    for line in sys.stdin:
        if line.startswith('['):
            m = re.match(r'\[(\w+) "(.*)"\]', line)
            if m: head[m[1]] = m[2]
        elif line.strip():
            body.append(line)
        elif body:
            yield head, ''.join(body)
            head, body = {}, []

for n, (h, moves) in enumerate(games()):
    if n > 8_000_000 or (len(done) == 27 and min(done.values()) >= PER): break
    try:
        we, be = int(h['WhiteElo']), int(h['BlackElo'])
        base, inc = map(int, h['TimeControl'].split('+'))
    except (KeyError, ValueError):
        continue
    est = base + 40 * inc
    ctl = 'bullet' if 29 <= est < 180 else 'blitz' if 180 <= est < 480 else 'rapid' if 480 <= est < 1500 else None
    lv = round((we + be) / 200) * 100
    if not ctl or not 1100 <= lv <= 1900 or abs(we - lv) > 100 or abs(be - lv) > 100: continue
    if done[ctl, lv] >= PER or '%clk' not in moves: continue
    game = chess.pgn.read_game(io.StringIO(moves))
    if game is None: continue
    done[ctl, lv] += 1
    board, clk, prev = game.board(), {True: base, False: base}, None
    for node in game.mainline():
        mv, side, left = node.move, board.turn, node.clock()
        if left is None: break
        spent = clk[side] + inc - left
        cnt = board.legal_moves.count()
        cap = board.is_capture(mv)
        kind = ('o' if cnt == 1 else 'r' if cap and prev == ('cap', mv.to_square) else
                'c' if cap else 'h' if board.gives_check(mv) else 'q')
        num = board.fullmove_number
        ph = 'a' if num <= 8 else 'b' if num <= 30 else 'c'
        low = int(clk[side] < max(15, base * .15))
        if num > 1 and 0 <= spent <= 300:
            p = f'{ctl}|{lv}'
            for key in (f'{p}|{kind}|{ph}|{int(cnt > 25)}|{low}', f'{p}|{kind}|{ph}', p):
                data[key].append(spent)
        clk[side] = left
        prev = ('cap', mv.to_square) if cap else None
        board.push(mv)

out = {}
for k, v in data.items():
    if len(v) >= 40:
        v.sort()
        out[k] = [round(v[len(v) * q // 4], 1) for q in (1, 2, 3)]
if not out: sys.exit('Нет данных: проверьте дамп')
json.dump(out, open('times.json', 'w'), separators=(',', ':'))
print('Партий:', sum(done.values()), 'ключей:', len(out))
