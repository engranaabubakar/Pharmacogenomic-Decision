from pydantic import BaseModel, Field
from typing import Dict, Optional

class InterpretRequest(BaseModel):
    gene: str = Field(default="CYP2C19")
    genotypes: Dict[str, str]  # e.g. { "rs4244285": "G/A", ... }
    mode: Optional[str] = Field(default="rule", description="'rule' (default) or 'ml'")
    metadata: Optional[Dict[str, str]] = None

class InterpretResponse(BaseModel):
    gene: str
    star_summary: Dict[str, int]
    diplotype: str
    phenotype: str
    recommendations: Dict[str, str]
    notes: str
