import re
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "jobs"))
from pgn import parse_moves, speed, split_game

MONTH_GAMES = 95_146_393

with open(sys.argv[1], encoding="utf-8") as f:
    records = f.read().split("\n\n[Event ")

speeds = Counter(speed(re.search(r'\[TimeControl "([^"]+)"\]', r)[1]) for r in records)
times = re.findall(r'\[UTCTime "([^"]+)"\]', records[0] + records[-1])

labels = Counter()
evaluated = plies = 0
for record in records:
    if "%eval" not in record:
        continue
    moves = parse_moves(split_game(record)[1])
    evaluated += 1
    plies += len(moves)
    labels.update(m["judgement"] for m in moves if m["eval"] is not None)

games = len(records)
share = evaluated / games
moves_total = sum(labels.values())
print(f"партий: {games} ({times[0]}–{times[-1]} UTC), с оценкой: {evaluated} ({share:.2%})")
print("по контролю времени:", dict(speeds.most_common()))
print(f"полуходов в партиях с оценкой: {plies}, в среднем {plies / evaluated:.1f}")
for name in ("blunder", "mistake", "inaccuracy", None):
    print(f"  {name}: {labels[name]} ({labels[name] / moves_total:.2%})")
print(f"оценка на месяц: {MONTH_GAMES * share / 1e6:.1f} млн партий с оценкой, "
      f"{MONTH_GAMES * share * plies / evaluated / 1e6:.0f} млн полуходов")
