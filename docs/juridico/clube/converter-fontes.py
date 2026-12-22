"""Opcional: converte a fonte Inter (OTF do sistema) para TTF em ./fontes, para o PDF sair com texto nítido em todo leitor.

Sem isto, gerar.js usa a Inter do sistema e o Chromium grava as letras como "Type 3" (o PDF fica igual, só menos nítido
em alguns leitores). Precisa do fontTools num ambiente isolado:
    python3 -m venv /tmp/venv-fontes && /tmp/venv-fontes/bin/pip install fonttools
    /tmp/venv-fontes/bin/python -I docs/juridico/clube/converter-fontes.py
"""
import sys
from fontTools.ttLib import TTFont, newTable
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.pens.ttGlyphPen import TTGlyphPen

def conv(src, dst):
    f = TTFont(src)
    gs = f.getGlyphSet()
    glyf = {}
    for name in f.getGlyphOrder():
        pen = TTGlyphPen(gs)
        gs[name].draw(Cu2QuPen(pen, 1.0, reverse_direction=True))
        glyf[name] = pen.glyph()
    f["loca"] = newTable("loca")
    t = f["glyf"] = newTable("glyf"); t.glyphOrder = f.getGlyphOrder(); t.glyphs = glyf
    del f["CFF "]
    if "VORG" in f: del f["VORG"]
    f["maxp"] = newTable("maxp"); m = f["maxp"]; m.tableVersion = 0x00010000
    for a in ("maxZones","maxTwilightPoints","maxStorage","maxFunctionDefs","maxInstructionDefs","maxStackElements","maxSizeOfInstructions","maxComponentElements"):
        setattr(m, a, 0)
    m.maxZones = 1
    f["head"].glyphDataFormat = 0
    f["post"].formatType = 2.0; f["post"].extraNames = []; f["post"].mapping = {}
    f["post"].glyphOrder = f.getGlyphOrder()
    f.sfntVersion = "\x00\x01\x00\x00"
    f.recalcBBoxes = True
    f.save(dst)

if __name__ == "__main__":
    import os
    aqui = os.path.dirname(os.path.abspath(__file__))
    destino = os.path.join(aqui, "fontes")
    os.makedirs(destino, exist_ok=True)
    origem = "/usr/share/fonts/opentype/inter"
    for nome in ["Regular", "Medium", "SemiBold", "Bold", "ExtraBold", "Italic"]:
        conv(os.path.join(origem, f"Inter-{nome}.otf"), os.path.join(destino, f"Inter-{nome}.ttf"))
        print("ok", nome)
