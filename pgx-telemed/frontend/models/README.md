Place a TensorFlow.js model here for webcam vitals inference.

Expected path:
- `frontend/models/vitals_model/model.json`
- `frontend/models/vitals_model/group1-shard1ofN.bin` (and other shard files)

Model I/O contract (example):
- Input: Tensor shape `[1, 128, 3]` of normalized RGB means from a forehead ROI over 128 frames, values in [-1, 1].
- Output: Tensor shape `[1, 2]` with `[heart_rate_bpm, spo2_percent]`.

Notes:
- If the model is missing or fails to load, the UI falls back to a classical rPPG estimate for heart rate and leaves SpO₂ as `--`.
- These measurements are experimental and not for clinical use.
