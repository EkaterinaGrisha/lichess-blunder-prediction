import json
import sys
from pathlib import Path

import matplotlib
import numpy as np
import pandas as pd

matplotlib.use("Agg")
import matplotlib.pyplot as plt

report, out = Path(sys.argv[1]), Path(sys.argv[2])
out.mkdir(parents=True, exist_ok=True)

TEXT, MUTED, GRID = "#191919", "#666666", "#e6e6e6"
COLORS = {"logreg": "#257de0", "gbt": "#f47230", "bullet": "#257de0", "blitz": "#f47230", "rapid": "#00b894"}
NAMES = {"logreg": "Логистическая регрессия", "gbt": "Градиентный бустинг"}
plt.rcParams.update({
    "font.size": 10, "text.color": TEXT, "axes.labelcolor": TEXT, "axes.edgecolor": MUTED,
    "xtick.color": MUTED, "ytick.color": MUTED, "axes.grid": True, "grid.color": GRID,
    "axes.spines.top": False, "axes.spines.right": False, "lines.linewidth": 2, "figure.dpi": 150,
})


def aggregate(name):
    return pd.read_csv(next((report / "aggregates" / name).glob("*.csv")))


def save(fig, name):
    fig.tight_layout()
    fig.savefig(out / f"{name}.png", bbox_inches="tight")
    plt.close(fig)


def by_speed(name, column, xlabel, min_moves=500):
    df = aggregate(name)
    fig, ax = plt.subplots(figsize=(7, 4))
    for speed in ("bullet", "blitz", "rapid"):
        part = df[(df.speed == speed) & (df.moves >= min_moves)]
        if part.empty:
            continue
        ax.plot(part[column], part.blunder_rate * 100, color=COLORS[speed], label=speed)
        ax.annotate(speed, (part[column].iloc[-1], part.blunder_rate.iloc[-1] * 100),
                    xytext=(4, 0), textcoords="offset points", va="center", color=TEXT)
    ax.set_xlabel(xlabel)
    ax.set_ylabel("Доля зевков, % ходов")
    ax.set_ylim(bottom=0)
    ax.legend(frameon=False)
    save(fig, name)


bench = json.loads((report / "benchmark.json").read_text())
formats = pd.DataFrame(bench["formats"])
formats["label"] = formats.format.map({"csv": "CSV", "parquet": "Parquet"}) + " " + formats.codec
scale, unit = (1e9, "ГБ") if formats.bytes.max() >= 1e9 else (1e6, "МБ")
fig, (left, right) = plt.subplots(1, 2, figsize=(9, 3.5), sharey=True)
for ax, values, xlabel, fmt in ((left, formats.bytes / scale, f"Размер, {unit}", "{:.1f}"),
                                (right, formats.read_s, "Полное чтение, с", "{:.1f}")):
    bars = ax.barh(formats.label, values, color=COLORS["logreg"], height=0.6)
    ax.bar_label(bars, [fmt.format(v) for v in values], padding=3, color=TEXT, fontsize=8)
    ax.set_xlabel(xlabel)
    ax.grid(axis="y", visible=False)
left.invert_yaxis()
save(fig, "formats")

metrics = json.loads((report / "metrics.json").read_text())
fig, (roc_ax, pr_ax) = plt.subplots(1, 2, figsize=(9, 4))
for name in ("logreg", "gbt"):
    pred = pd.read_parquet(report / "predictions" / name).sort_values("p", ascending=False)
    tp = pred.label.cumsum().to_numpy()
    fp = (1 - pred.label).cumsum().to_numpy()
    m = metrics["models"][name]
    roc_ax.plot(fp / fp[-1], tp / tp[-1], color=COLORS[name], label=f"{NAMES[name]}, AUC {m['roc_auc']:.3f}")
    pr_ax.plot(tp / tp[-1], tp / np.arange(1, len(tp) + 1), color=COLORS[name],
               label=f"{NAMES[name]}, AUC {m['pr_auc']:.3f}")
roc_ax.plot([0, 1], [0, 1], color=MUTED, linestyle="--", linewidth=1)
pr_ax.axhline(metrics["positive_rate"], color=MUTED, linestyle="--", linewidth=1)
pr_ax.annotate("доля зевков", (0, metrics["positive_rate"]), xytext=(4, -10), textcoords="offset points",
               color=MUTED, fontsize=8)
roc_ax.set(xlabel="Доля ложных срабатываний", ylabel="Полнота", title="ROC")
pr_ax.set(xlabel="Полнота", ylabel="Точность", title="Precision–Recall")
roc_ax.legend(frameon=False, loc="lower right", fontsize=8)
pr_ax.legend(frameon=False, loc="upper right", fontsize=8)
save(fig, "roc_pr")

fig, ax = plt.subplots(figsize=(5, 5))
for name in ("logreg", "gbt"):
    pred = pd.read_parquet(report / "predictions" / name)
    bins = pred.groupby(pd.qcut(pred.p, 10, duplicates="drop"), observed=True).agg(p=("p", "mean"), y=("label", "mean"))
    ax.plot(bins.p, bins.y, marker="o", markersize=5, color=COLORS[name], label=NAMES[name])
lim = max(ax.get_xlim()[1], ax.get_ylim()[1])
ax.plot([0, lim], [0, lim], color=MUTED, linestyle="--", linewidth=1)
ax.set(xlabel="Предсказанная вероятность (децили)", ylabel="Наблюдаемая доля зевков")
ax.legend(frameon=False)
save(fig, "calibration")

weights = pd.Series(metrics["models"]["gbt"]["weights"]).sort_values()
fig, ax = plt.subplots(figsize=(6, 5))
ax.barh(weights.index, weights.values, color=COLORS["logreg"], height=0.6)
ax.set_xlabel("Важность признака в бустинге")
ax.grid(axis="y", visible=False)
save(fig, "importance")

games = aggregate("games_by_speed")
fig, ax = plt.subplots(figsize=(6, 3))
ax.barh(games.speed, games.games / 1e6, color=COLORS["logreg"], height=0.6, label="все партии")
ax.barh(games.speed, games.games_with_eval / 1e6, color=COLORS["gbt"], height=0.6, label="с оценкой движка")
ax.invert_yaxis()
ax.set_xlabel("Партий, млн")
ax.legend(frameon=False)
save(fig, "games_by_speed")

by_speed("blunder_by_elo", "elo_bin", "Рейтинг игрока")
by_speed("blunder_by_clock", "clock_bin", "Доля оставшегося времени на часах")
by_speed("blunder_by_move", "move_bin", "Номер хода")
