from pathlib import Path
from typing import Dict, List, Tuple

import joblib

from .pharmacogenomics import _count_alt_alleles

HERE = Path(__file__).parent
ARTIFACTS = HERE / "artifacts"
MODEL_PATH = ARTIFACTS / "cyp2c19_mlp.joblib"

_model = None
_label_order = ["PM", "IM", "NM", "RM", "UM"]


def ensure_model_loaded():
    global _model
    if _model is None:
        if not MODEL_PATH.exists():
            raise RuntimeError(
                f"ML model not found at {MODEL_PATH}. Train it via backend/train_ml.py."
            )
        _model = joblib.load(MODEL_PATH)
    return _model


def features_from_genotypes(genotypes: Dict[str, str]) -> List[int]:
    # Features: [*2 copies, *3 copies, *17 copies, LOF total, GOF total]
    s2 = _count_alt_alleles(genotypes.get("rs4244285", ""), "A")  # *2 LOF
    s3 = _count_alt_alleles(genotypes.get("rs4986893", ""), "A")  # *3 LOF
    s17 = _count_alt_alleles(genotypes.get("rs12248560", ""), "T")  # *17 GOF
    lof = s2 + s3
    gof = s17
    return [s2, s3, s17, lof, gof]


def predict_phenotype(genotypes: Dict[str, str]) -> Tuple[str, Dict[str, float]]:
    model = ensure_model_loaded()
    X = [features_from_genotypes(genotypes)]
    probs = model.predict_proba(X)[0]
    pred_idx = int(probs.argmax())
    code = model.classes_[pred_idx]
    return code, {cls: float(p) for cls, p in zip(model.classes_, probs)}

