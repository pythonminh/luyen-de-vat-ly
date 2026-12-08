"""Export TikZ from trusted public bank sources into portable PNG assets.
Requires XeLaTeX (TeX Live), PyMuPDF, and a local Git checkout.
Run through sync_bank_web.py --tikz; never compile untrusted student input.
"""
import hashlib, json, pathlib, re, shutil, subprocess, tempfile, os
PICTURE=re.compile(r"\\begin\{tikzpicture\}[\s\S]*?\\end\{tikzpicture\}")
COMMENT=re.compile(r"(^|[^\\])(?:\\\\)*%[^\r\n]*")
def clean(s):
    return COMMENT.sub(lambda m:m.group(0)[:m.group(0).index("%")],s).replace("\r\n","\n")
def key(s):return re.sub(r"\s+"," ",clean(s)).strip()
PREAMBLE=r"""\documentclass[tikz,border=5pt]{standalone}
\usepackage{fontspec}
\IfFontExistsTF{DejaVu Sans}{\setmainfont{DejaVu Sans}}{\IfFontExistsTF{Arial}{\setmainfont{Arial}}{}}
\usepackage{amsmath,amssymb,pgfplots}
\pgfplotsset{compat=1.17}
\usetikzlibrary{arrows.meta,calc,angles,quotes,patterns,decorations.pathmorphing,decorations.markings,intersections,positioning,shapes.geometric,through,backgrounds}
\IfFileExists{tkz-euclide.sty}{\usepackage{tkz-euclide}}{}
\IfFileExists{circuitikz.sty}{\usepackage{circuitikz}}{}
\begin{document}
"""
FORBIDDEN=re.compile(r"\\(?:write|read|openin|openout|input|include|directlua|catcode|csname|usepackage|documentclass|special|immediate|write18)\b",re.I)
def export(dest,index):
    import fitz
    engine=shutil.which("xelatex")
    if not engine:raise RuntimeError("Cần cài XeLaTeX trước khi xuất hình")
    dest=pathlib.Path(dest);folder=dest/"bank-tikz";folder.mkdir(exist_ok=True)
    seen=set();failures=[];count=0
    for path in sorted((dest/"bank-src").glob("*.tex")):
        for m in PICTURE.finditer(clean(path.read_text(encoding="utf-8",errors="replace"))):
            src=m.group(0);k=key(src)
            if k in seen:continue
            seen.add(k)
            old=index.get(k,"")
            if re.fullmatch(r"bank-tikz/[A-Za-z0-9_-]+\.(?:png|svg)",old) and (dest/old).is_file():continue
            try:
                if len(src)>60000 or FORBIDDEN.search(src):raise ValueError("Lệnh ngoài phạm vi biên dịch")
                name=hashlib.sha256(k.encode()).hexdigest()[:32]+".png"
                with tempfile.TemporaryDirectory() as tmp:
                    p=pathlib.Path(tmp);(p/"figure.tex").write_text(PREAMBLE+src+"\n\\end{document}\n",encoding="utf-8")
                    result=subprocess.run([engine,"-no-shell-escape","-interaction=nonstopmode","-halt-on-error","figure.tex"],cwd=p,env=dict(os.environ,openin_any="p",openout_any="p"),stdout=subprocess.PIPE,stderr=subprocess.STDOUT,timeout=20)
                    if result.returncode or not (p/"figure.pdf").is_file():
                        line=next((l for l in result.stdout.decode("utf-8",errors="replace").splitlines() if l.startswith("!")),"Không tạo được PDF")
                        raise ValueError(line)
                    with fitz.open(p/"figure.pdf") as pdf:
                        page=pdf[0];scale=min(3,2200/max(page.rect.width,page.rect.height,1));page.get_pixmap(matrix=fitz.Matrix(scale,scale),alpha=False).save(str(folder/name))
                index[k]="bank-tikz/"+name;count+=1
                print("OK",path.name,name,flush=True)
            except Exception as exc:
                failures.append({"file":path.name,"source":src[:300],"error":str(exc)[:400]})
    report={"total":len(seen),"new":count,"failed":len(failures),"failures":failures}
    print(json.dumps(report,ensure_ascii=False,indent=2),flush=True)
    return report
