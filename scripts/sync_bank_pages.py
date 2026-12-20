#!/usr/bin/env python3
"""Đồng bộ ngan-hang/**/*.tex trên nhánh main sang website (nhánh gh-pages).

Chạy từ thư mục gốc của main, với gh-pages đã checkout vào PAGES_DIR (mặc định _pages).
- Tệp .tex mới      -> thêm vào bank-manifest.json + bank-src/<sha>.tex
- Tệp .tex đã sửa   -> ID mới (giữ đuôi ID cũ), bản cũ đưa vào archive để link cũ vẫn mở được
- Tệp .tex đã xóa   -> chuyển sang archive (không xóa link cũ)
- Ảnh mới trong ngan-hang -> bank-img/<sha>.<đuôi>
Thư mục GK1, GK2, HK1, HK2 ngay dưới Lớp được xếp vào "Đề kiểm tra".
Cách tính ID giống Worker (cloud-latex-editor/worker.js).
"""
import json, os, re, subprocess, sys

PAGES = os.environ.get("PAGES_DIR", "_pages")
SRC_ROOT = "ngan-hang"
IMG_EXT = (".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".svg")
TERM_LABEL = {
    "GK1": "GK1 – Giữa học kì I", "HK1": "HK1 – Cuối học kì I",
    "GK2": "GK2 – Giữa học kì II", "HK2": "HK2 – Cuối học kì II",
}


def git(*args, binary=False):
    out = subprocess.run(["git", *args], check=True, capture_output=True).stdout
    return out if binary else out.decode("utf-8")


def fnv_path_hash(path):
    # Giống worker.js: FNV-1a 32 bit trên các đơn vị UTF-16 của chuỗi
    h = 2166136261
    data = path.encode("utf-16-le")
    for i in range(0, len(data), 2):
        h = ((h ^ (data[i] | data[i + 1] << 8)) * 16777619) & 0xFFFFFFFF
    return format(h, "08x")


def location(path):
    segs = path.split("/")
    subject = segs[1] if len(segs) > 2 else "Khác"
    grade = re.sub(r"\s+", " ", segs[2]).strip() if len(segs) > 3 else "Chưa phân loại"
    if subject.startswith("_"):
        return "Khác", "Chưa phân loại", "Khác", "Tệp nguồn"
    if len(segs) > 4:
        term = re.fullmatch(r"(GK|HK)\s*([12])", segs[3].strip(), re.I)
        if term:
            code = term.group(1).upper() + term.group(2)
            return subject, grade, "Đề kiểm tra", TERM_LABEL[code]
    chapter = segs[3] if len(segs) > 4 else "Khác"
    lesson = segs[4] if len(segs) > 5 else "Tệp nguồn"
    return subject, grade, chapter, lesson


BLOCK = re.compile(r"\\begin\{(ex|bt)\}.*?\\end\{\1\}", re.S)


def blocks(raw):
    return [re.sub(r"\s+", " ", b.group(0)).strip() for b in BLOCK.finditer(raw)]


def carry_figures(manifest, old_id, new_id, old_raw, new_raw):
    """Giữ hình đã dựng sẵn cho các câu không đổi (so khớp nguyên văn, duy nhất)."""
    old_b, new_b = blocks(old_raw), blocks(new_raw)
    for key in ("questionFigures", "solutionFigures"):
        figs = manifest.get(key) or {}
        for i, b in enumerate(new_b, 1):
            hits = [j for j, x in enumerate(old_b, 1) if x == b]
            if len(hits) == 1 and f"{old_id}:{hits[0]}" in figs:
                figs[f"{new_id}:{i}"] = figs[f"{old_id}:{hits[0]}"]
        manifest[key] = figs


def main():
    head = git("rev-parse", "HEAD").strip()
    mpath = os.path.join(PAGES, "bank-manifest.json")
    with open(mpath, encoding="utf-8") as fh:
        m = json.load(fh)
    m.setdefault("archive", [])
    m.setdefault("images", {})

    tex, imgs = {}, {}
    for rec in git("ls-tree", "-r", "-z", "HEAD", "--", SRC_ROOT).split("\0"):
        if not rec:
            continue
        meta, path = rec.split("\t", 1)
        sha = meta.split()[2]
        if path.endswith(".tex"):
            tex[path] = sha
        elif path.lower().endswith(IMG_EXT):
            imgs[path] = sha

    def blob(sha):
        return git("cat-file", "blob", sha, binary=True)

    def write_src(sha, data):
        p = os.path.join(PAGES, "bank-src", sha + ".tex")
        if not os.path.exists(p):
            os.makedirs(os.path.dirname(p), exist_ok=True)
            with open(p, "wb") as fh:
                fh.write(data)

    if not tex:
        sys.exit("Không thấy tệp .tex nào trong ngan-hang/ của nhánh hiện tại — dừng để không xóa nhầm.")
    by_path = {f["path"]: f for f in m["files"]}
    added = changed = removed = new_imgs = 0

    for path, sha in sorted(tex.items()):
        old = by_path.get(path)
        if old and old["sha"] == sha:
            continue
        data = blob(sha)
        write_src(sha, data)
        if old:
            new_id = sha[:16] + "-" + old["id"][-8:]
            if not any(a["id"] == old["id"] for a in m["archive"]):
                m["archive"].append(dict(old))
            old_src = os.path.join(PAGES, "bank-src", old["sha"] + ".tex")
            if os.path.exists(old_src):
                with open(old_src, encoding="utf-8", errors="replace") as fh:
                    carry_figures(m, old["id"], new_id, fh.read(), data.decode("utf-8", "replace"))
            m["archive"] = [a for a in m["archive"] if a["id"] != new_id]
            old.update(id=new_id, sha=sha, size=len(data), sourceCommit=head)
            changed += 1
        else:
            subject, grade, chapter, lesson = location(path)
            entry = {
                "id": sha[:16] + "-" + fnv_path_hash(path), "sha": sha, "path": path,
                "subject": subject, "grade": grade, "chapter": chapter, "lesson": lesson,
                "name": path.rsplit("/", 1)[1], "size": len(data), "sourceCommit": head,
            }
            m["files"].append(entry)
            by_path[path] = entry
            added += 1

    gone = [f for f in m["files"] if f["path"].startswith(SRC_ROOT + "/") and f["path"] not in tex]
    if len(gone) > max(10, len(m["files"]) // 5) and os.environ.get("ALLOW_MASS_REMOVE") != "1":
        sys.exit(f"Sẽ gỡ {len(gone)} tệp khỏi website — quá nhiều, dừng lại. Đặt ALLOW_MASS_REMOVE=1 nếu thật sự muốn.")
    for f in gone:
        if not any(a["id"] == f["id"] for a in m["archive"]):
            m["archive"].append(f)
        removed += 1
    if gone:
        ids = {f["id"] for f in gone}
        m["files"] = [f for f in m["files"] if f["id"] not in ids]

    for path, sha in imgs.items():
        if path in m["images"]:
            continue
        ext = os.path.splitext(path)[1].lower()
        dest = "bank-img/" + sha + ext
        full = os.path.join(PAGES, dest)
        if not os.path.exists(full):
            os.makedirs(os.path.dirname(full), exist_ok=True)
            with open(full, "wb") as fh:
                fh.write(blob(sha))
        m["images"][path] = dest
        new_imgs += 1

    if added or changed or removed or new_imgs:
        with open(mpath, "w", encoding="utf-8") as fh:
            json.dump(m, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"Thêm {added} · Sửa {changed} · Lưu trữ {removed} · Ảnh mới {new_imgs}")


if __name__ == "__main__":
    sys.exit(main())
