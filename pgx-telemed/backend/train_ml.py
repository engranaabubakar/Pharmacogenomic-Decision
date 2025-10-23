from pathlib import Path
from typing import Dict, List, Tuple
import random

import joblib
import numpy as np
from sklearn.neural_network import MLPClassifier
from sklearn.model_selection import train_test_split
from sklearn.metrics import classification_report

from .pharmacogenomics import interpret_cyp2c19
from .ml import ARTIFACTS, MODEL_PATH, features_from_genotypes


def all_genotype_options() -> Dict[str, List[str]]:
    return {
        "rs4244285": ["G/G", "G/A", "A/A"],  # *2 LOF (A)
        "rs4986893": ["G/G", "G/A", "A/A"],  # *3 LOF (A)
        "rs12248560": ["C/C", "C/T", "T/T"],  # *17 GOF (T)
    }


def synthesize_dataset(n: int = 1000, seed: int = 42) -> Tuple[np.ndarray, np.ndarray]:
    rng = random.Random(seed)
    options = all_genotype_options()
    X: List[List[int]] = []
    y: List[str] = []

    # Systematically cover full grid a few times, then random samples
    grid = [
        {"rs4244285": a, "rs4986893": b, "rs12248560": c}
        for a in options["rs4244285"]
        for b in options["rs4986893"]
        for c in options["rs12248560"]
    ]
    for g in grid * max(1, n // len(grid)):
        X.append(features_from_genotypes(g))
        _, _, ph = interpret_cyp2c19(g)
        y.append(ph)

    # Random extras
    while len(X) < n:
        g = {k: rng.choice(v) for k, v in options.items()}
        X.append(features_from_genotypes(g))
        _, _, ph = interpret_cyp2c19(g)
        y.append(ph)

    return np.array(X, dtype=np.float32), np.array(y)


def train_and_save():
    X, y = synthesize_dataset(2000)
    Xtr, Xte, ytr, yte = train_test_split(X, y, test_size=0.25, random_state=1, stratify=y)

    clf = MLPClassifier(
        hidden_layer_sizes=(16,),
        activation="relu",
        alpha=1e-3,
        learning_rate_init=0.01,
        max_iter=500,
        random_state=1,
    )
    clf.fit(Xtr, ytr)

    ypred = clf.predict(Xte)
    print(classification_report(yte, ypred))

    ARTIFACTS.mkdir(parents=True, exist_ok=True)
    joblib.dump(clf, MODEL_PATH)
    print(f"Saved model to {MODEL_PATH}")


if __name__ == "__main__":
    train_and_save()

