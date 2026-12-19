# Chronos-Bolt Tiny (Amazon, Apache-2.0) forecasting PM2.5 at an air monitor
# from its last three days, run in numpy (chronos_np.py), so the image needs
# no torch and starts in about a second.

# The model's weights, fetched once at build time and kept as plain arrays.
FROM public.ecr.aws/lambda/python:3.12-arm64 AS weights
RUN pip install --no-cache-dir huggingface_hub==2.8.0 safetensors==0.8.0 numpy==2.2.6
RUN python -c "\
from huggingface_hub import hf_hub_download; from safetensors.numpy import load_file; import numpy as np; \
f = hf_hub_download('amazon/chronos-bolt-tiny', 'model.safetensors', revision='b2a474ce261ca45f27a2113e01fc731cf34f9095'); \
np.savez('/tmp/chronos-bolt-tiny.npz', **load_file(f))"

FROM public.ecr.aws/lambda/python:3.12-arm64
RUN pip install --no-cache-dir numpy==2.2.6
COPY --from=weights /tmp/chronos-bolt-tiny.npz ${LAMBDA_TASK_ROOT}/
COPY chronos_np.py app.py ${LAMBDA_TASK_ROOT}/
CMD ["app.handler"]
