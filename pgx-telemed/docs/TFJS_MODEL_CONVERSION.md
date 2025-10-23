TF.js Conversion Guide (WebGPU Inference)

Prereqs (Python 3.10+):
- pip install "keras>=3" "tensorflow>=2.13,<2.16" tensorflowjs>=4

Convert one of your .keras models to TensorFlow.js:

1) From repo root, activate a Python 3.10+ venv (outside this repo is fine).

2) Install deps:
   pip install keras==3.3.3 tensorflow==2.13.1 tensorflowjs==4.20.0

3) Convert using helper script:
   python tools/convert_keras_to_tfjs.py models/best_cnn_lstm_model.keras frontend/models/vitals_model

4) Verify files exist:
   - frontend/models/vitals_model/model.json
   - frontend/models/vitals_model/group1-shard1ofN.bin

5) Start the app and open http://127.0.0.1:8000. In Live Vitals, Start Camera, set Vitals Mode = Deep Learning.
   - UI shows DL Model: loaded and TF Backend: webgpu/webgl.

Notes
- If your model expects video stacks [1, T, H, W, 3], the UI now supports that and will feed resized ROI frames automatically based on the model input shape.
- If your model expects sequences [1, T, 3], it feeds mean RGB ROI traces instead.
- SpO₂ predictions from RGB webcams are research‑only; expect noisy outputs.

