"""PM2.5 for the next hours at an air monitor, from its own recent hours.

Event: {"series": [[pm25 or null, ...], ...], "horizon": 24}, each series a
monitor's hourly readings, oldest first, ending at its latest hour.
Returns {"forecasts": [{"q10": [...], "q50": [...], "q90": [...]} or null]}.
"""
import os

import numpy as np

from chronos_np import ChronosBolt, HORIZON, QUANTILES

model = ChronosBolt(dict(np.load(os.path.join(os.path.dirname(__file__), "chronos-bolt-tiny.npz"))))
PICK = {"q10": QUANTILES.index(0.1), "q50": QUANTILES.index(0.5), "q90": QUANTILES.index(0.9)}


def handler(event, _context=None):
    horizon = min(int(event.get("horizon", 24)), HORIZON)
    out = []
    for s in event.get("series", []):
        x = np.array([np.nan if v is None else float(v) for v in s], dtype=np.float32)
        x[(x <= 0) | (x > 1500)] = np.nan
        if np.isnan(x).mean() > 0.25:
            out.append(None)
            continue
        with np.errstate(all="ignore"):
            q = model.quantiles(x)
        out.append({k: [round(float(max(0.0, v)), 1) for v in q[i, :horizon]] for k, i in PICK.items()})
    return {"forecasts": out}
