from fastapi import FastAPI, HTTPException
from fastapi.responses import HTMLResponse
from fastapi.staticfiles import StaticFiles
from pathlib import Path
import yaml

from .models import InterpretRequest, InterpretResponse
from .pharmacogenomics import interpret_cyp2c19, phenotype_details
from .ml import predict_phenotype

APP_DIR = Path(__file__).parent
ROOT = APP_DIR.parent
RULES_PATH = APP_DIR / "rules" / "cpic_rules.yaml"

app = FastAPI(title="PGx Telemed Starter", version="0.1.0")

FRONTEND_DIR = ROOT / "frontend"

@app.get("/api/v1/health")
def health():
    return {"status":"ok"}

@app.get("/api/v1/rules")
def get_rules():
    return yaml.safe_load(RULES_PATH.read_text())

@app.post("/api/v1/interpret", response_model=InterpretResponse)
def interpret(req: InterpretRequest):
    gene = req.gene.upper().strip()
    if gene != "CYP2C19":
        raise HTTPException(status_code=400, detail="Only CYP2C19 is supported in this demo")
    if not req.genotypes:
        raise HTTPException(status_code=400, detail="Provide genotypes for rs4244285, rs4986893, rs12248560")

    # Always compute stars/diplotype via rules for transparency
    stars, dip, phenotype_rule = interpret_cyp2c19(req.genotypes)

    if (req.mode or "rule").lower() == "ml":
        try:
            phenotype_code, _probs = predict_phenotype(req.genotypes)
        except Exception as e:
            # Fallback to rule-based if ML unavailable
            phenotype_code = phenotype_rule
    else:
        phenotype_code = phenotype_rule

    label, desc, recs = phenotype_details(phenotype_code)
    return InterpretResponse(
        gene="CYP2C19",
        star_summary=stars,
        diplotype=dip,
        phenotype=label,
        recommendations=recs,
        notes="Educational demo; not for clinical use."
    )

# Serve frontend
# 1) Root HTML
@app.get("/", response_class=HTMLResponse)
def index():
    return (FRONTEND_DIR / "index.html").read_text(encoding="utf-8")

# 2) Static assets under /static
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR), html=False), name="static")

# Debug: list routes
@app.get("/debug/routes")
def list_routes():
    return {"routes": [getattr(r, "path", str(r)) for r in app.routes]}
