"""Check the numpy Chronos-Bolt (amplify/functions/air-chronos) against the
reference pipeline on the backtest's stations.

pip install chronos-forecasting safetensors; node fetch.mjs; python check.py
"""
import json, sys, time
from pathlib import Path

import numpy as np, torch
from chronos import BaseChronosPipeline
from huggingface_hub import hf_hub_download
from safetensors.numpy import load_file

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "amplify/functions/air-chronos"))
from chronos_np import ChronosBolt  # noqa: E402

m = ChronosBolt(load_file(hf_hub_download("amazon/chronos-bolt-tiny", "model.safetensors")))
pipe = BaseChronosPipeline.from_pretrained("amazon/chronos-bolt-tiny", device_map="cpu", dtype=torch.float32)
d = json.load(open("data.json"))
ctxs = [np.array([v for _, v in s["hours"][-72:]], np.float32) for s in d["stations"]]
ctxs[0][[3, 40]] = np.nan  # gaps too
ref, _ = pipe.predict_quantiles([torch.tensor(c) for c in ctxs], prediction_length=24, quantile_levels=[0.1, 0.5, 0.9])
t = time.time()
with np.errstate(all="ignore"):
    got = np.stack([m.quantiles(c)[[0, 4, 8], :24].T for c in ctxs])
print(f"numpy: {(time.time() - t) / len(ctxs) * 1000:.1f} ms per series")
diff = np.abs(got - ref.numpy())
print("max abs diff", float(diff.max()), "max rel", float((diff / np.abs(ref.numpy())).max()))
