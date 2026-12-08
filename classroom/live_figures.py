"""Render trusted teacher-owned TikZ snippets, not student input."""
import copy
import hashlib
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

PICTURE = re.compile(r"\\begin\s*\{tikzpicture\}[\s\S]*?\\end\s*\{tikzpicture\}")
MARKER = re.compile(r"\\lhmfigure\{([0-9a-f]{32})\}")
# This is a local trusted-source compiler, not an untrusted TeX sandbox.
FORBIDDEN = re.compile(r"\\(?:write|read|openin|openout|input|include|directlua|catcode|csname|usepackage|documentclass|special|immediate|write18)\b|shell\s+escape",re.I)
PREAMBLE = r"""\documentclass[tikz,border=4pt]{standalone}
\usepackage{amsmath,amssymb}
\usepackage{pgfplots}
\pgfplotsset{compat=1.17}
\usetikzlibrary{arrows.meta,calc,angles,quotes,patterns,decorations.pathmorphing,decorations.markings,intersections,positioning,shapes.geometric,through,backgrounds}
\IfFileExists{tkz-euclide.sty}{\usepackage{tkz-euclide}}{}
\IfFileExists{circuitikz.sty}{\usepackage{circuitikz}}{}
\begin{document}
"""
def render_picture(source,folder):
    if len(source)>60000 or FORBIDDEN.search(source):raise ValueError("TikZ chứa lệnh ngoài phạm vi biên dịch được hỗ trợ")
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True)
    key=hashlib.sha256((PREAMBLE+source).encode("utf-8")).hexdigest()[:32]
    target=folder/(key+".png")
    if target.is_file():return key
    engine=shutil.which("xelatex") or shutil.which("pdflatex")
    if not engine:raise ValueError("Chưa cài TeX Live hoặc chưa thêm xelatex/pdflatex vào PATH")
    try:import fitz
    except ImportError:raise ValueError("Thiếu PyMuPDF (fitz). Chạy lại START_ADMIN_LIVE.bat")
    with tempfile.TemporaryDirectory(prefix="lhm-tikz-") as tmp:
        p=Path(tmp);(p/"figure.tex").write_text(PREAMBLE+source+"\n\\end{document}\n",encoding="utf-8")
        env=dict(os.environ,openin_any="p",openout_any="p")
        try:r=subprocess.run([engine,"-no-shell-escape","-interaction=nonstopmode","-halt-on-error","figure.tex"],cwd=p,env=env,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=20)
        except subprocess.TimeoutExpired:raise ValueError("Biên dịch TikZ quá 20 giây")
        if r.returncode or not (p/"figure.pdf").is_file():
            log=r.stdout.decode("utf-8",errors="replace")
            error=next((l for l in log.splitlines() if l.startswith("!")),"Không tạo được PDF")
            raise ValueError(error[:300])
        with fitz.open(p/"figure.pdf") as pdf:
            page=pdf[0];scale=min(3,1800/max(page.rect.width,page.rect.height,1))
            pix=page.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False)
            data=pix.tobytes("png")
        with tempfile.NamedTemporaryFile(dir=folder,suffix=".tmp",delete=False) as f:f.write(data);temp=f.name
        os.replace(temp,target)
    return key
def prepare_question(q,folder,strict=False):
    q=copy.deepcopy(q);errors=[];count=0
    def replace(s,label,required):
        nonlocal count
        def sub(m):
            nonlocal count
            count+=1
            if count>12:raise ValueError("Một câu có quá nhiều hình TikZ")
            try:return r"\lhmfigure{"+render_picture(m.group(0),folder)+"}"
            except ValueError as e:
                errors.append(label+": "+str(e))
                if strict and required:raise ValueError(label+": "+str(e))
                return m.group(0)
        result=PICTURE.sub(sub,str(s or ""))
        if strict and required and re.search(r"\\(?:begin\s*\{(?:tikzpicture|axis|pspicture|picture)\}|input\b)",result):raise ValueError(label+": hình nguồn chưa được biên dịch")
        return result
    q["text"]=replace(q.get("text"),"Hình đề bài",True)
    for i,o in enumerate(q.get("options",[])):o["text"]=replace(o.get("text"),"Hình phương án "+str(i+1),True)
    q["solution"]=replace(q.get("solution"),"Hình lời giải",False)
    q["figureErrors"]=errors
    return q
def figure_ids(q,review=False):
    s=[q.get("text",""),*[o.get("text","") for o in q.get("options",[])]]
    if review:s.append(q.get("solution",""))
    return set(MARKER.findall("\n".join(s)))
