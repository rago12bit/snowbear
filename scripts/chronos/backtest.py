"""Backtest: the bias-corrected CAMS forecast vs Chronos-Bolt vs a blend.

pip install chronos-forecasting pandas; OPENAQ_API_KEY=... node fetch.mjs 42; python backtest.py amazon/chronos-bolt-tiny


Every 6 hours over the test weeks, at every station, forecast the next 24 h
from what was known then, and score against what the station measured.
The blend weights are fitted on the first half of the issue times and
scored on the second half only.
"""
import json, sys, math
import numpy as np, pandas as pd, torch
from chronos import BaseChronosPipeline

MODEL = sys.argv[1] if len(sys.argv) > 1 else "amazon/chronos-bolt-small"
CTX, H, STEP = 72, 24, 6
FADE = 36.0  # the app's bias fade, hours

d = json.load(open("data.json"))
idx = pd.date_range(pd.Timestamp(d["start"]).floor("h"), pd.Timestamp(d["end"]).floor("h"), freq="h")
obs, mod = {}, {}
for s in d["stations"]:
    o = pd.Series({pd.Timestamp(t): v for t, v in s["hours"]}, dtype=float)
    o = o[(o > 0) & (o < 1500)]
    o.index = o.index.tz_convert("UTC") if o.index.tz is not None else o.index.tz_localize("UTC")
    # Stations report IST hours (:30 UTC); label each by the hour it centres on.
    o.index = (o.index + pd.Timedelta(minutes=30)).floor("h")
    obs[s["name"]] = o.groupby(level=0).mean().reindex(idx)
    m = pd.Series({pd.Timestamp(t): v for t, v in s["model"]}, dtype=float)
    m.index = m.index.tz_localize("UTC") if m.index.tz is None else m.index
    mod[s["name"]] = m.reindex(idx).interpolate(limit_direction="both")

names = list(obs)
issues = [t for t in idx[CTX : len(idx) - H] if t.hour % STEP == 0]
print(f"{len(names)} stations, {len(issues)} issue times, {idx[0]} to {idx[-1]}", flush=True)

pipe = BaseChronosPipeline.from_pretrained(MODEL, device_map="cpu", dtype=torch.float32)

rows = []  # (issue_i, station, lead, truth, raw, corrected, persist, chronos_q50, q10, q90)
batch_ctx, batch_meta = [], []

def flush():
    if not batch_ctx:
        return
    q, _ = pipe.predict_quantiles(batch_ctx, prediction_length=H, quantile_levels=[0.1, 0.5, 0.9])
    q = q.numpy()
    for (ii, n, t0, now_obs, now_mod), qq in zip(batch_meta, q):
        for L in range(1, H + 1):
            t = t0 + pd.Timedelta(hours=L)
            truth = obs[n].get(t)
            if truth is None or math.isnan(truth):
                continue
            raw = mod[n][t]
            x = math.log(max(1, now_obs) / max(1, now_mod))
            corr = raw * math.exp(x * math.exp(-L / FADE))
            rows.append((ii, n, L, truth, raw, corr, now_obs, qq[L - 1, 1], qq[L - 1, 0], qq[L - 1, 2]))
    batch_ctx.clear(); batch_meta.clear()

for ii, t0 in enumerate(issues):
    for n in names:
        ctx = obs[n][t0 - pd.Timedelta(hours=CTX - 1) : t0]
        if ctx.isna().mean() > 0.25 or math.isnan(ctx.iloc[-1]):
            continue
        ctx = ctx.interpolate(limit_direction="both")
        batch_ctx.append(torch.tensor(ctx.values, dtype=torch.float32))
        batch_meta.append((ii, n, t0, ctx.iloc[-1], mod[n][t0]))
        if len(batch_ctx) >= 256:
            flush()
flush()

df = pd.DataFrame(rows, columns=["issue", "station", "lead", "truth", "raw", "corr", "persist", "chronos", "q10", "q90"])
half = df.issue.max() / 2
fit, test = df[df.issue <= half], df[df.issue > half]

# Blend in log space, one weight per lead bucket, fitted on the first half.
buckets = [(1, 3), (4, 6), (7, 12), (13, 18), (19, 24)]
weights = {}
for a, b in buckets:
    f = fit[(fit.lead >= a) & (fit.lead <= b)]
    best = min(np.linspace(0, 1, 21), key=lambda w: np.abs(np.exp(w * np.log(f.chronos.clip(1)) + (1 - w) * np.log(f["corr"].clip(1))) - f.truth).mean())
    weights[(a, b)] = float(best)
def blend(r):
    w = next(weights[k] for k in buckets if k[0] <= r.lead <= k[1])
    return math.exp(w * math.log(max(1, r.chronos)) + (1 - w) * math.log(max(1, r["corr"])))
test = test.assign(blend=test.apply(blend, axis=1))

BANDS = [30, 60, 90, 120, 250]
band = lambda v: np.searchsorted(BANDS, v, side="left")
out = {"model": MODEL, "stations": len(names), "issues_test": int(test.issue.nunique()), "points_test": len(test), "weights": {f"{a}-{b}h": w for (a, b), w in weights.items()}, "by_lead": {}}
methods = ["raw", "corr", "persist", "chronos", "blend"]
for a, b in buckets + [(1, 24)]:
    t = test[(test.lead >= a) & (test.lead <= b)]
    out["by_lead"][f"{a}-{b}h"] = {m: {"mae": round(float(np.abs(t[m] - t.truth).mean()), 1), "band_hit": round(float((band(t[m]) == band(t.truth)).mean()), 3)} for m in methods}
cover = ((test.truth >= test.q10) & (test.truth <= test.q90)).mean()
out["chronos_80pct_interval_coverage"] = round(float(cover), 3)
print(json.dumps(out, indent=1))
json.dump(out, open(f"result-{MODEL.split('/')[-1]}.json", "w"), indent=1)
