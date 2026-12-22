#!/usr/bin/env python3
"""Monta o protótipo do totem num arquivo só (letras, logo e fotos embutidas).

Uso, da raiz do repositório:  python3 cerebro/frentes/totens-prototipo/montar.py
Lê `fonte.html` (o que se edita) e grava `prototipo.html` (o que se abre e se publica).
Marcadores na fonte: __FOTO_<nome>__ (apps/site/public/fotos/<nome>.webp),
__MARCA_<nome>__ (apps/loja/public/marca/<nome>.webp), __LETRA_<arquivo>__ (paleta-da-marca/letras/<arquivo>.ttf).
"""
import base64, pathlib, re, sys

RAIZ = pathlib.Path(__file__).resolve().parents[3]
AQUI = pathlib.Path(__file__).resolve().parent
ORIGENS = {
    "FOTO": (RAIZ / "apps/site/public/fotos", ".webp", "image/webp"),
    "MARCA": (RAIZ / "apps/loja/public/marca", ".webp", "image/webp"),
    "LETRA": (RAIZ / "cerebro/empresa/paleta-da-marca/letras", ".ttf", "font/ttf"),
}

def embutir(m: re.Match) -> str:
    pasta, ext, tipo = ORIGENS[m.group(1)]
    arq = pasta / (m.group(2) + ext)
    if not arq.is_file():
        sys.exit(f"falta o arquivo {arq}")
    return f"data:{tipo};base64," + base64.b64encode(arq.read_bytes()).decode()

fonte = (AQUI / "fonte.html").read_text(encoding="utf-8")
saida = re.sub(r"__(FOTO|MARCA|LETRA)_([A-Za-z0-9-]+)__", embutir, fonte)
(AQUI / "prototipo.html").write_text(saida, encoding="utf-8")
print(f"prototipo.html: {len(saida) // 1024} KB")
