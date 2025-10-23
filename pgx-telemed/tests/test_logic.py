import json
from backend.pharmacogenomics import interpret_cyp2c19

def test_nm():
    stars, dip, ph = interpret_cyp2c19({
        "rs4244285":"G/G","rs4986893":"G/G","rs12248560":"C/C"
    })
    assert ph == "NM"

def test_pm():
    stars, dip, ph = interpret_cyp2c19({
        "rs4244285":"A/A","rs4986893":"G/G","rs12248560":"C/C"
    })
    assert ph == "PM"

def test_rm():
    stars, dip, ph = interpret_cyp2c19({
        "rs4244285":"G/G","rs4986893":"G/G","rs12248560":"C/T"
    })
    assert ph == "RM"

def test_um():
    stars, dip, ph = interpret_cyp2c19({
        "rs4244285":"G/G","rs4986893":"G/G","rs12248560":"T/T"
    })
    assert ph == "UM"

def test_im_lof_plus_17():
    stars, dip, ph = interpret_cyp2c19({
        "rs4244285":"G/A","rs4986893":"G/G","rs12248560":"C/T"
    })
    assert ph == "IM"
