# PGx Telemed Starter (CYP2C19)

A minimal, **database/rule-based** pharmacogenomics decision-support app for **CYP2C19**.
- Interprets *2 (rs4244285), *3 (rs4986893), *17 (rs12248560)
- Predicts phenotype (PM/IM/NM/RM/UM)
- Returns example drug guidance (Clopidogrel, PPIs) from a simple YAML rule file
- FastAPI backend + tiny static frontend

## Quick Start

```bash
# 1) Create and activate a virtual environment (optional but recommended)
python3 -m venv .venv && source .venv/bin/activate  # Windows: .venv\Scripts\activate

# 2) Install deps
pip install -r requirements.txt

# 3) Run backend (serves the frontend too)
uvicorn backend.app:app --reload

# 4) Open the app
# Visit: http://127.0.0.1:8000  (frontend)
# API docs: http://127.0.0.1:8000/docs
```

## ML Option (Demo)

This repo includes a simple ML pipeline that mimics the rule-based CYP2C19 phenotype mapping using a small MLP classifier trained on synthetic genotypes derived from the same rules.

Train the model:

```bash
python -m backend.train_ml
```

Use ML for inference by adding `"mode": "ml"` in the request body:

```bash
curl -X POST http://127.0.0.1:8000/api/v1/interpret \
  -H 'Content-Type: application/json' \
  -d '{
        "gene":"CYP2C19",
        "mode":"ml",
        "genotypes":{
          "rs4244285":"G/A",
          "rs4986893":"G/G",
          "rs12248560":"C/T"
        }
      }'
```

Notes:
- ML is for demonstration and mirrors the rules; it’s not clinical.
- If the ML model is missing, the API falls back to rule-based behavior.

## Webcam Vitals (Experimental)

The frontend includes a Live Vitals section that can estimate heart rate from the webcam via classical rPPG and optionally via a deep‑learning model.

- Start camera: open the app, click Start Camera in the Live Vitals card.
- Choose Vitals Mode: Classical (default) or Deep Learning.
- SpO₂ is shown only when using a DL model that predicts it; otherwise it remains `--`.

Add a TF.js model (optional):
- Place a TensorFlow.js model under `frontend/models/vitals_model/` with `model.json` and weight shards.
- Expected input: `[1, 128, 3]` sequence of normalized RGB means from a forehead ROI.
- Expected output: `[1, 2]` → `[heart_rate_bpm, spo2_percent]`.
- If loading fails or the model is absent, the app falls back to classical HR estimation.

Model conversion for WebGPU (TF.js)
- See docs/TFJS_MODEL_CONVERSION.md for converting your `.keras` models to TF.js and placing them under `frontend/models/vitals_model/`.

## API

- `POST /api/v1/interpret`
  ```json
  {
    "gene": "CYP2C19",
    "genotypes": {
      "rs4244285": "G/A",        // *2 (A is LOF)
      "rs4986893": "G/G",        // *3 (A is LOF)
      "rs12248560": "C/T"        // *17 (T is GOF)
    },
    "metadata": {"age": 60, "sex":"M"}
  }
  ```

- Response (example):
  ```json
  {
    "gene": "CYP2C19",
    "star_summary": {"*2": 1, "*3": 0, "*17": 1},
    "diplotype": "approx: one LOF + one *17",
    "phenotype": "Intermediate metabolizer",
    "recommendations": {
      "clopidogrel": "Consider alternative (e.g., prasugrel/ticagrelor)",
      "omeprazole": "Use standard dose"
    },
    "notes": "Unphased genotype. Rules prioritize safety; see cpic_rules.yaml"
  }
  ```

## Notes

- This is **not** phasing alleles — it uses a **conservative, explainable** mapping from counts of
  LOF (*2/*3) and GOF (*17) to phenotype per CPIC-style guidance.
- For research, you can replace the rules engine with an ML/DL classifier and keep the same API.
- All guidance here is for demo/education only; not for clinical use.
