"""Publish reviewed static output only, never copy a repository checkout."""
from pathlib import Path
import subprocess
import tempfile
import shutil
from tkinter import Tk, filedialog
from classroom_lan import HOME, verify
URL="https://github.com/pythonminh/luyen-de-vat-ly.git"
def main():
    root=Tk();root.withdraw()
    src=filedialog.askdirectory(initialdir=str(HOME),title="Chọn thư mục site đã chuyển đổi và kiểm tra")
    root.destroy()
    if not src:return
    src=Path(src)
    print("Câu hỏi:",verify(src))
    print("Xuất bản công khai toàn bộ câu hỏi và đáp án trong thư mục này.")
    if input("Gõ PUBLISH nếu đã duyệt hình, quyền công bố và dữ liệu: ").strip()!="PUBLISH":return
    with tempfile.TemporaryDirectory() as tmp:
        repo=Path(tmp)/"pages"
        subprocess.run(["git","clone","--single-branch","--branch","gh-pages",URL,str(repo)],check=True)
        allowed={"index.html","classroom.js","classroom.css",".nojekyll","catalog.json","lessons","assets"}
        existing={p.name for p in repo.iterdir()}-{".git"}
        if not existing<=allowed:raise ValueError("Unexpected files on gh-pages; refuse to modify")
        for name in allowed:
            p=src/name
            target=repo/name
            if p.is_dir():
                if target.exists():shutil.rmtree(target)
                shutil.copytree(p,target)
            else:shutil.copy2(p,target)
        subprocess.run(["git","add","--all"],cwd=repo,check=True)
        if subprocess.run(["git","diff","--cached","--quiet"],cwd=repo).returncode==0:
            print("Không có thay đổi.");return
        subprocess.run(["git","commit","-m","Publish reviewed classroom learning content"],cwd=repo,check=True)
        subprocess.run(["git","push","origin","gh-pages"],cwd=repo,check=True)
if __name__=="__main__":main()
