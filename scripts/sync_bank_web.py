"""Build a public static bank from Git objects; optionally publish to gh-pages.
Run in a clone on github-pages-classroom:
  python scripts/sync_bank_web.py
  python scripts/sync_bank_web.py --publish
Only the public ngan-hang .tex and raster image files are copied.
Old source snapshots stay available for previously shared question links.
"""
import argparse, hashlib, json, pathlib, re, shutil, subprocess, tempfile
ROOT=pathlib.Path(__file__).resolve().parents[1]
WEB=ROOT/"classroom"/"bank-web"
def git(*args,cwd=ROOT):
    return subprocess.check_output(["git",*args],cwd=cwd)
def hash_path(s):
    h=2166136261
    for c in s:
        h=((h^ord(c))*16777619)&0xffffffff
    return f"{h:08x}"
def build(dest,ref,old=None,tikz=False):
    commit=git("rev-parse",ref).decode().strip()
    entries=git("ls-tree","-r","-z",commit,"--","ngan-hang/").split(b"\0")
    files=[];images={};blobs={}
    for line in entries:
        if not line:continue
        meta,p=line.split(b"\t",1)
        mode,kind,sha=meta.decode().split()
        if kind!="blob" or mode not in ("100644","100755"):continue
        p=p.decode("utf-8");parts=p.split("/");suffix=pathlib.PurePosixPath(p).suffix.lower()
        if suffix==".tex":
            target=f"bank-src/{sha}.tex"
            exam_folders={"GK1":"GK1 – Giữa học kì I","HK1":"HK1 – Cuối học kì I","GK2":"GK2 – Giữa học kì II","HK2":"HK2 – Cuối học kì II"}
            folder=parts[3].upper() if len(parts)>=5 else ""
            if folder in exam_folders:
                chapter="Đề kiểm tra"
                lesson=exam_folders[folder]
            else:
                chapter=parts[3] if len(parts)>=6 else "Khác"
                lesson=parts[4] if len(parts)>=6 else "Tệp nguồn"
            files.append(dict(id=sha[:16]+"-"+hash_path(p),sha=sha,path=p,sourceCommit=commit,subject="Khác" if parts[1].startswith("_") else parts[1],grade=parts[2] if len(parts)>2 and parts[2].startswith("Lớp") else "Chưa phân loại",chapter=chapter,lesson=lesson,name=parts[-1],size=int(git("cat-file","-s",sha))))
        elif suffix in (".png",".jpg",".jpeg"):
            target=f"bank-img/{sha}{suffix}";images[p]=target
        else:continue
        blobs[target]=sha
    if not files or len({f["id"] for f in files})!=len(files):raise RuntimeError("Empty or duplicate index")
    if old:
        ids={f["id"] for f in files}
        archive={f["id"]:dict(f) for f in old.get("archive",[]) if f["id"] not in ids}
        archive.update({f["id"]:{**f,"sourceCommit":f.get("sourceCommit",old.get("sourceCommit"))} for f in old.get("files",[]) if f["id"] not in ids})
        images={**old.get("images",{}),**images}
    else:archive={}
    dest.mkdir(parents=True,exist_ok=True)
    for target,sha in blobs.items():
        out=dest/target;out.parent.mkdir(parents=True,exist_ok=True)
        if not out.exists():out.write_bytes(git("cat-file","blob",sha))
    # Preserve the PUBLIC frontend; never copy the private ADMIN frontend into Pages.
    for name in ("index.html","bank-core.js","bank-app.js","bank.css"):
        if not (dest/name).exists():(dest/name).write_bytes(git("show","origin/gh-pages:"+name))
    index=dict((old or {}).get("tikzImages",{}))
    if tikz:
        from export_bank_tikz import export
        export(dest,index)
    (dest/".nojekyll").touch()
    (dest/"bank-manifest.json").write_text(json.dumps(dict(version=1,sourceCommit=commit,files=files,archive=list(archive.values()),images=images,tikzImages=index),ensure_ascii=False),encoding="utf-8")
    print(f"Indexed {len(files)} TeX files and {len(blobs)} distinct blobs; {len(archive)} archived entries")
def main():
    p=argparse.ArgumentParser();p.add_argument("--publish",action="store_true");p.add_argument("--tikz",action="store_true");p.add_argument("--out",default="bank-preview");a=p.parse_args()
    subprocess.run(["git","fetch","origin","refs/heads/main:refs/remotes/origin/main","refs/heads/gh-pages:refs/remotes/origin/gh-pages"],cwd=ROOT,check=True)
    if not a.publish:
        out=ROOT/a.out
        if out.exists():raise RuntimeError("Choose a new output directory with --out")
        build(out,"origin/main",tikz=a.tikz);print("Preview: python -m http.server 8000 --directory",out);return
    if input("Type PUBLISH to update public gh-pages learning content: ").strip()!="PUBLISH":return
    with tempfile.TemporaryDirectory() as tmp:
        checkout=pathlib.Path(tmp)/"pages"
        subprocess.run(["git","worktree","add","--detach",str(checkout),"origin/gh-pages"],cwd=ROOT,check=True)
        try:
            path=checkout/"bank-manifest.json"
            old=json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
            build(checkout,"origin/main",old,tikz=a.tikz)
            subprocess.run(["git","add","--","index.html","bank-core.js","bank-app.js","bank.css","bank-manifest.json",".nojekyll","bank-src","bank-img"],cwd=checkout,check=True)
            if (checkout/"bank-tikz").exists():subprocess.run(["git","add","--","bank-tikz"],cwd=checkout,check=True)
            if subprocess.run(["git","diff","--cached","--quiet"],cwd=checkout).returncode==0:print("No changes");return
            subprocess.run(["git","commit","-m","Sync public bank snapshot"],cwd=checkout,check=True)
            subprocess.run(["git","push","origin","HEAD:refs/heads/gh-pages"],cwd=checkout,check=True)
        finally:subprocess.run(["git","worktree","remove","--force",str(checkout)],cwd=ROOT,check=True)
if __name__=="__main__":main()
