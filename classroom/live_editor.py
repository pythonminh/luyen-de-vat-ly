"""Admin-only immutable draft history. Does not write or execute source TeX."""
import hashlib
import json
import re
from pathlib import Path
from flask import jsonify, abort

def register_editor(app,path,site,guard,db_conn,payload,now):
    def context(x):
        fid=x.get("file_id","");qid=x.get("question_id","");original=x.get("original","")
        if not isinstance(fid,str) or not re.fullmatch(r"[0-9a-f]{16}-[0-9a-f]{8}",fid) or not isinstance(qid,str) or not re.fullmatch(r"[1-9]\d{0,5}",qid):raise ValueError("Mã nguồn không hợp lệ")
        if not isinstance(original,str) or not 1<=len(original)<=200000:raise ValueError("Mã LaTeX gốc không hợp lệ")
        m=json.loads((Path(site)/"bank-manifest.json").read_text(encoding="utf-8"))
        f=next((f for f in m.get("files",[])+m.get("archive",[]) if f.get("id")==fid),None)
        if f is None:abort(404)
        sha=f.get("sha","")
        if not re.fullmatch(r"[0-9a-f]{40}",sha):raise ValueError("SHA nguồn không hợp lệ")
        source=(Path(site)/"bank-src"/(sha+".tex")).read_bytes().decode("utf-8")
        if source.count(original)!=1:raise ValueError("Không tìm thấy duy nhất khối gốc; cần kiểm tra lại nguồn")
        return fid,qid,hashlib.sha256(original.encode()).hexdigest(),original
    def valid_draft(draft,original):
        if not isinstance(draft,str) or not 1<=len(draft)<=200000:raise ValueError("Bản nháp quá dài hoặc trống")
        draft=draft.strip()
        pattern=r"\\begin\s*\{(ex|bt)\}[\s\S]*?\\end\s*\{\1\}"
        a=re.fullmatch(pattern,draft);b=re.fullmatch(pattern,original.strip())
        if not a or not b or a.group(1)!=b.group(1) or len(re.findall(r"\\begin\s*\{(?:ex|bt)\}",draft))!=1:raise ValueError("Chỉ lưu một khối câu cùng môi trường ex/bt")
        return draft
    def save(c,draft):
        fid,qid,h,original=c
        with db_conn(path) as d:
            cur=d.execute("INSERT INTO latex_drafts(file_id,question_id,source_hash,original,draft,created) VALUES(?,?,?,?,?,?)",(fid,qid,h,original,draft,now()))
            return cur.lastrowid
    @app.post("/api/admin/editor/history")
    def history():
        guard();fid,qid,h,_=context(payload())
        with db_conn(path) as d:
            rows=d.execute("SELECT id,created FROM latex_drafts WHERE file_id=? AND question_id=? AND source_hash=? ORDER BY id DESC LIMIT 100",(fid,qid,h)).fetchall()
        return jsonify(versions=[dict(r) for r in rows])
    @app.post("/api/admin/editor/save")
    def draft_save():
        guard();x=payload();c=context(x);draft=valid_draft(x.get("draft"),c[3]);return jsonify(id=save(c,draft))
    @app.post("/api/admin/editor/restore")
    def draft_restore():
        guard();x=payload();c=context(x);v=x.get("version")
        if type(v) is not int:raise ValueError("Phiên bản không hợp lệ")
        with db_conn(path) as d:
            row=d.execute("SELECT draft FROM latex_drafts WHERE id=? AND file_id=? AND question_id=? AND source_hash=?",(v,*c[:3])).fetchone()
        if row is None:abort(404)
        return jsonify(draft=row["draft"],id=save(c,row["draft"]))
