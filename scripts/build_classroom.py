"""Export only learning content to a fresh staging directory, never runtime data."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from urllib.parse import unquote
from concurrent.futures import ThreadPoolExecutor

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from build_bank_index import path_meta, get_header
import bleach
from bs4 import BeautifulSoup
os.environ.pop("RENDER", None)
os.environ.pop("RAILWAY_ENVIRONMENT_ID", None)
os.environ["FORCE_GITHUB_TEX"] = "0"
os.environ["GITHUB_TOKEN"] = ""
os.environ["GH_TOKEN"] = ""
import app

def export(out, render=True):
    print("Bắt đầu đọc ngân hàng LaTeX...", flush=True)
    out = Path(out).resolve()
    if out.exists():
        raise ValueError("Output must be a new directory")
    out.mkdir(parents=True)
    assets = out / "assets"
    assets.mkdir()
    (out / "lessons").mkdir()
    for name in ("index.html", "classroom.js", "classroom.css"):
        shutil.copy2(ROOT / "classroom" / name, out / name)
    (out / ".nojekyll").touch()
    figures = {}
    issues = []
    current = ""
    def tikz(block):
        key = hashlib.sha256(block.encode()).hexdigest()[:24]
        figures[key] = block
        return '<img class="diagram" src="assets/' + key + '.svg" alt="Hình TikZ">'
    app.tikz_to_html = tikz
    def convert(value, path):
        markup = app.html_question(value or "", path)
        soup = BeautifulSoup(markup, "html.parser")
        for tag in soup.find_all("img"):
            src = tag.get("src", "")
            if src.startswith("/bank-img/"):
                p = (ROOT / "ngan-hang" / unquote(src[len("/bank-img/"):])).resolve()
                if (ROOT / "ngan-hang").resolve() in p.parents and p.is_file() and p.suffix.lower() in {".png",".jpg",".jpeg",".webp",".gif"}:
                    target = hashlib.sha256(p.read_bytes()).hexdigest()[:24] + p.suffix.lower()
                    shutil.copyfile(p, assets / target)
                    tag["src"] = "assets/" + target
                else:
                    issues.append({"path":path,"issue":"Missing image"})
                    tag.replace_with("[Thiếu ảnh]")
            elif not re.fullmatch(r"assets/[a-f0-9]{24}\.svg", src):
                tag.replace_with("[Ảnh không hỗ trợ]")
        if soup.select(".tex-img-miss"):
            issues.append({"path":path,"issue":"Missing source image"})
        return bleach.clean(str(soup), tags={"div","span","p","br","b","strong","i","em","table","thead","tbody","tr","th","td","ul","ol","li","img","sup","sub"}, attributes={"*":["class"],"img":["src","alt"],"td":["colspan","rowspan"],"th":["colspan","rowspan"]}, protocols=['https'], strip=True)
    catalog = []
    total = 0
    paths = sorted((ROOT / "ngan-hang").rglob("*.tex"))
    for index, p in enumerate(paths, 1):
        if index % 10 == 0:
            print(f"Đọc LaTeX: {index}/{len(paths)}", flush=True)
        if "_lenh" in p.parts or p.name.lower() in {"lt.tex","pp.tex"}:
            continue
        rel = p.relative_to(ROOT).as_posix()
        tex = p.read_text(encoding="utf-8-sig", errors="replace")
        meta = {**path_meta(rel), **get_header(tex)}
        rows = []
        try:
            questions = app.parse_questions(tex)
        except Exception as exc:
            issues.append({"path":rel,"issue":"Parser: "+str(exc)[:160]})
            continue
        for q in questions:
            try:
                kind = q["kind"]
                opts = q.get("options") or q.get("statements") or []
                valid = (kind=="TN" and len(opts)==4 and sum(bool(o["correct"]) for o in opts)==1) or (kind=="DS" and len(opts)==4) or (kind=="TLN" and bool(str(q.get("answer","")).strip()))
                row = {"id": hashlib.sha256((rel+":"+str(q["idx"])).encode()).hexdigest()[:24],
                       "kind":kind,"level":q.get("level",""),"dang":q.get("dang","") or "Chưa phân dạng",
                       "text":convert(q["text"],rel),"solution":convert(q.get("solution"),rel),
                       "options":[{"text":convert(o["text"],rel),"correct":bool(o["correct"])} for o in opts],
                       "answer":str(q.get("answer","")),"gradable":valid}
                rows.append(row)
                if not valid and kind!="TL":
                    issues.append({"path":rel,"question":q["idx"]+1,"issue":"Invalid or missing answer"})
            except Exception as exc:
                issues.append({"path":rel,"question":q["idx"]+1,"issue":str(exc)[:160]})
        if not rows:
            continue
        key = hashlib.sha256(rel.encode()).hexdigest()[:24]
        (out / "lessons" / (key+".json")).write_text(json.dumps(rows,ensure_ascii=False),encoding="utf-8")
        catalog.append({"id":key,"subject":meta["Mon"],"grade":meta["Lop"],"chapter":meta["Chuong"],"lesson":meta["BaiHoc"],"count":len(rows),"types":sorted({q["dang"] for q in rows})})
        total += len(rows)
    def compile_figure(item):
        key, block = item
        try:
            with tempfile.TemporaryDirectory() as temp:
                d = Path(temp)
                (d/"figure.tex").write_text(app.tikz_standalone_document(block),encoding="utf-8")
                subprocess.run([app.pdflatex_bin() or "pdflatex","-no-shell-escape","-interaction=nonstopmode","-halt-on-error","figure.tex"],cwd=d,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,timeout=35,check=True)
                import fitz
                with fitz.open(d/"figure.pdf") as pdf:
                    if len(pdf) != 1:
                        raise ValueError("Expected one-page figure")
                    (assets/(key+".svg")).write_text(pdf[0].get_svg_image(text_as_path=True), encoding="utf-8")
                return None
        except Exception:
            return key
    failed = []
    if render:
        with ThreadPoolExecutor(max_workers=4) as pool:
            for index, k in enumerate(pool.map(compile_figure, figures.items()), 1):
                if k:
                    failed.append(k)
                if index % 20 == 0:
                    print(f"TikZ: {index}/{len(figures)}; lỗi {len(failed)}", flush=True)
    else:
        failed = list(figures)
    for k in failed:
        (assets/(k+".svg")).write_text('<svg xmlns="http://www.w3.org/2000/svg" width="420" height="70"><text x="10" y="35" font-size="16">TikZ: cần kiểm tra hình gốc</text></svg>',encoding="utf-8")
    (out/"catalog.json").write_text(json.dumps(catalog,ensure_ascii=False),encoding="utf-8")
    report={"files":len(catalog),"questions":total,"tikz":len(figures),"tikz_failed":len(failed),"issues":issues}
    (out/"build-report.json").write_text(json.dumps(report,ensure_ascii=False),encoding="utf-8")
    print(json.dumps({k:v for k,v in report.items() if k!="issues"}))
    if not total:
        raise RuntimeError("No questions exported")
    return report

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--out",required=True)
    p.add_argument("--no-tikz",action="store_true")
    a=p.parse_args()
    export(a.out,not a.no_tikz)
