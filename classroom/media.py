"""Render only trusted teacher-imported TikZ on the local machine."""
import hashlib
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

TIKZ=re.compile(r"\\begin\s*\{tikzpicture\}[\s\S]*?\\end\s*\{tikzpicture\}")
def render(block,cache):
    key=hashlib.sha256(block.encode()).hexdigest()[:24]
    path=Path(cache)/(key+".svg")
    if path.exists():return key
    # Reject explicit file I/O and shell-related primitives. TeX is not a sandbox.
    if re.search(r"\\(?:input|include|openin|openout|read|write|immediate|catcode|csname|usepackage|directlua)\b",block):return None
    exe=shutil.which("pdflatex")
    if not exe:return None
    document=r"\documentclass[tikz,border=3pt]{standalone}"+"\n"+r"\usepackage[utf8]{inputenc}\usepackage[T5]{fontenc}\usepackage[vietnamese]{babel}\usepackage{amsmath,amssymb,pgfplots}\usetikzlibrary{arrows.meta,calc,positioning,patterns,intersections,angles,quotes,shapes.geometric}\pgfplotsset{compat=1.18}\begin{document}"+"\n"+block+"\n"+r"\end{document}"
    try:
        import fitz
        with tempfile.TemporaryDirectory() as tmp:
            d=Path(tmp);(d/"fig.tex").write_text(document,encoding="utf-8")
            subprocess.run([exe,"-no-shell-escape","-halt-on-error","-interaction=nonstopmode","fig.tex"],cwd=d,timeout=40,check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
            with fitz.open(d/"fig.pdf") as pdf:
                if len(pdf)!=1:return None
                svg=pdf[0].get_svg_image(text_as_path=True)
            path.parent.mkdir(parents=True,exist_ok=True);path.write_text(svg,encoding="utf-8")
            return key
    except Exception:return None
def prepare(rows,cache):
    failures=0;seen={}
    def replace(m):
        nonlocal failures
        s=m.group()
        if s not in seen:seen[s]=render(s,cache)
        key=seen[s]
        if not key:failures+=1;return "[Hình TikZ chưa biên dịch]"
        return "[[FIG:"+key+"]]"
    for q in rows:
        q["stem"]=TIKZ.sub(replace,q["stem"])
        for o in q["options"]:o["text"]=TIKZ.sub(replace,o["text"])
        # Never auto-grade a question whose necessary figure could not be produced.
        if any("[Hình TikZ chưa biên dịch]" in t for t in [q["stem"]]+[o["text"] for o in q["options"]]):
            q["valid"]=False
        q["solution"]=TIKZ.sub(replace,q["solution"])
    return failures
