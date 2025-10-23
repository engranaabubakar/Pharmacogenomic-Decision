from typing import Dict, Tuple
import yaml
from pathlib import Path

HERE = Path(__file__).parent
RULES = yaml.safe_load((HERE / "rules" / "cpic_rules.yaml").read_text())

def _count_alt_alleles(gt: str, alt: str) -> int:
    # gt examples: 'G/G', 'G|A', 'A/A', 'G', 'A', '0/1', but we expect base letters.
    if gt is None:
        return 0
    gt = gt.replace('|', '/').strip()
    parts = gt.split('/')
    # If only one allele provided (rare input), just count once
    if len(parts) == 1:
        return 1 if parts[0].upper() == alt.upper() else 0
    return sum(1 for a in parts if a.upper() == alt.upper())

def interpret_cyp2c19(genotypes: Dict[str,str]) -> Tuple[Dict[str,int], str, str]:
    """Return (star_summary, diplotype_text, phenotype_code)"""
    snps = RULES['snps']
    lof = 0
    gof = 0
    stars = {"*2":0, "*3":0, "*17":0}

    # Tally copies for each SNP
    for rsid, cfg in snps.items():
        alt = cfg['alt_allele']
        copies = _count_alt_alleles(genotypes.get(rsid, ""), alt)
        if copies > 0:
            stars[cfg['star']] += copies
            if cfg['effect'] == 'LOF':
                lof += copies
            elif cfg['effect'] == 'GOF':
                gof += copies

    # Phenotype logic (conservative, unphased)
    # PM: at least 2 LOF copies
    # IM: 1 LOF (with or without *17)
    # NM: 0 LOF, 0 *17
    # RM: 0 LOF, 1 *17
    # UM: 0 LOF, 2 *17
    if lof >= 2:
        phenotype = "PM"
        dip = "approx: two LOF alleles"
    elif lof == 1:
        phenotype = "IM"
        dip = "approx: one LOF (± *17)"
    else:
        if gof == 0:
            phenotype = "NM"; dip = "approx: *1/*1"
        elif gof == 1:
            phenotype = "RM"; dip = "approx: *1/*17"
        else:
            phenotype = "UM"; dip = "approx: *17/*17"
    return stars, dip, phenotype

def phenotype_details(code: str):
    ph = RULES['phenotypes'][code]
    return ph['label'], ph['description'], ph['recommendations']
