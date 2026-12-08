import re

HEADER = re.compile(r'^\[(\w+) "([^"]*)"\]', re.M)
MOVE = re.compile(r"(\d+)\.(\.\.)? ([^\s{}?!]+)([?!]{1,2})? (?:\{ ([^}]*) \})?")
EVAL = re.compile(r"\[%eval ([^\]]+)\]")
CLOCK = re.compile(r"\[%clk (\d+):(\d\d):(\d\d)\]")

JUDGEMENTS = {"?!": "inaccuracy", "?": "mistake", "??": "blunder"}


def split_game(text):
    if not text.startswith("[Event "):
        text = "[Event " + text
    head, _, movetext = text.partition("\n\n")
    return dict(HEADER.findall(head)), movetext


def parse_moves(movetext):
    moves = []
    for number, black, san, nag, comment in MOVE.findall(movetext):
        ev = EVAL.search(comment)
        clk = CLOCK.search(comment)
        moves.append({
            "ply": 2 * int(number) - (0 if black else 1),
            "san": san,
            "judgement": JUDGEMENTS.get(nag),
            "eval": ev[1] if ev else None,
            "clock": int(clk[1]) * 3600 + int(clk[2]) * 60 + int(clk[3]) if clk else None,
        })
    return moves


def speed(time_control):
    # границы классов Lichess по оценке длительности партии base + 40 * increment, секунды
    if time_control == "-":
        return "correspondence"
    base, increment = map(int, time_control.split("+"))
    duration = base + 40 * increment
    for limit, name in ((30, "ultrabullet"), (180, "bullet"), (480, "blitz"), (1500, "rapid")):
        if duration < limit:
            return name
    return "classical"


def parse_eval(value):
    if value.startswith("#"):
        return None, int(value[1:])
    return round(float(value) * 100), None
