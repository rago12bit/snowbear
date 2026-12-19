"""Chronos-Bolt's forward pass in plain numpy.

Chronos-Bolt (Amazon, Apache-2.0) is a small T5 encoder-decoder that reads a
series in patches of 16 and returns nine quantiles for the next 64 steps in
one pass. The tiny model is 9M parameters, so numpy runs it in milliseconds
and the function needs no torch. Checked against the reference pipeline to
within float rounding (see check.py).
"""
import math

import numpy as np

PATCH = 16
HEADS = 4
D_KV = 64
BUCKETS = 32
MAX_DISTANCE = 128
EPS = 1e-6
QUANTILES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]
HORIZON = 64


class ChronosBolt:
    def __init__(self, weights: dict[str, np.ndarray], layers: int = 4):
        self.w = {k: v.astype(np.float32) for k, v in weights.items()}
        self.layers = layers

    # ---------- pieces ----------

    def _lin(self, x, name, bias=False):
        y = x @ self.w[f"{name}.weight"].T
        return y + self.w[f"{name}.bias"] if bias else y

    def _norm(self, x, name):
        """T5's layer norm: scale by the root mean square, no centring."""
        return x / np.sqrt(np.mean(x * x, axis=-1, keepdims=True) + EPS) * self.w[f"{name}.weight"]

    def _residual(self, x, name):
        hid = np.maximum(self._lin(x, f"{name}.hidden_layer", True), 0)
        return self._lin(hid, f"{name}.output_layer", True) + self._lin(x, f"{name}.residual_layer", True)

    def _attend(self, x, kv, name, bias, mask):
        q = self._lin(x, f"{name}.q").reshape(len(x), HEADS, D_KV).transpose(1, 0, 2)
        k = self._lin(kv, f"{name}.k").reshape(len(kv), HEADS, D_KV).transpose(1, 0, 2)
        v = self._lin(kv, f"{name}.v").reshape(len(kv), HEADS, D_KV).transpose(1, 0, 2)
        s = q @ k.transpose(0, 2, 1) + bias + np.where(mask, 0.0, np.finfo(np.float32).min)[None, None, :]
        s = np.exp(s - s.max(-1, keepdims=True))
        a = (s / s.sum(-1, keepdims=True)) @ v
        return self._lin(a.transpose(1, 0, 2).reshape(len(x), HEADS * D_KV), f"{name}.o")

    def _ff(self, x, name):
        return self._lin(np.maximum(self._lin(x, f"{name}.wi"), 0), f"{name}.wo")

    @staticmethod
    def _bucket(rel):
        """T5's bidirectional relative-position buckets."""
        half = BUCKETS // 2
        out = (rel > 0).astype(np.int64) * half
        n = np.abs(rel)
        exact = half // 2
        big = exact + (np.log(np.maximum(n, 1) / exact) / math.log(MAX_DISTANCE / exact) * (half - exact)).astype(np.int64)
        return out + np.where(n < exact, n, np.minimum(big, half - 1))

    # ---------- forward ----------

    def quantiles(self, series: np.ndarray) -> np.ndarray:
        """Nine quantiles for the next 64 steps after `series` (1-D, NaN where missing): shape (9, 64)."""
        x = np.asarray(series, dtype=np.float32)
        ok = ~np.isnan(x)
        loc = float(x[ok].mean()) if ok.any() else 0.0
        scale = float(np.sqrt(((x[ok] - loc) ** 2).mean())) if ok.any() else 1.0
        scale = scale or 1e-5
        x = (x - loc) / scale
        pad = (-len(x)) % PATCH
        x = np.concatenate([np.full(pad, np.nan, np.float32), x])
        m = np.concatenate([np.zeros(pad, np.float32), ok.astype(np.float32)])
        px, pm = x.reshape(-1, PATCH), m.reshape(-1, PATCH)
        px = np.where(pm > 0, px, 0.0)
        h = self._residual(np.concatenate([px, pm], axis=-1), "input_patch_embedding")
        h = np.concatenate([h, self.w["shared.weight"][1:2]])  # the [REG] token
        mask = np.concatenate([pm.sum(-1) > 0, [True]])

        # Encoder, with position bias from the first block, shared by all.
        n = len(h)
        pos = np.arange(n)
        bias = self.w["encoder.block.0.layer.0.SelfAttention.relative_attention_bias.weight"][self._bucket(pos[None, :] - pos[:, None])].transpose(2, 0, 1)
        for i in range(self.layers):
            b = f"encoder.block.{i}"
            h = h + self._attend(self._norm(h, f"{b}.layer.0.layer_norm"), self._norm(h, f"{b}.layer.0.layer_norm"), f"{b}.layer.0.SelfAttention", bias, mask)
            h = h + self._ff(self._norm(h, f"{b}.layer.1.layer_norm"), f"{b}.layer.1.DenseReluDense")
        enc = self._norm(h, "encoder.final_layer_norm")

        # Decoder: one step from the start token.
        d = self.w["shared.weight"][0:1]
        self_bias = self.w["decoder.block.0.layer.0.SelfAttention.relative_attention_bias.weight"][0][:, None, None]
        for i in range(self.layers):
            b = f"decoder.block.{i}"
            y = self._norm(d, f"{b}.layer.0.layer_norm")
            d = d + self._attend(y, y, f"{b}.layer.0.SelfAttention", self_bias, np.array([True]))
            d = d + self._attend(self._norm(d, f"{b}.layer.1.layer_norm"), enc, f"{b}.layer.1.EncDecAttention", 0.0, mask)
            d = d + self._ff(self._norm(d, f"{b}.layer.2.layer_norm"), f"{b}.layer.2.DenseReluDense")
        d = self._norm(d, "decoder.final_layer_norm")

        q = self._residual(d, "output_patch_embedding").reshape(len(QUANTILES), HORIZON)
        return q * scale + loc
