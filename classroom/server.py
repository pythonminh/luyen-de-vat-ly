import csv
import io
import json
import os
import re
import secrets
import time
import urllib.request
from pathlib import Path
from flask import Flask, abort, jsonify, request, send_from_directory, Response
from .db import connect,init,import_rows,backup
from .bank import read_bank
from .scoring import choose,total,student_question
from .media import prepare

ROOT=Path(__file__).resolve().parents[1]
def create_app(data, student_only=False):
    data=Path(data);data.mkdir(parents=True,exist_ok=True)
    dbpath=data/"classroom.sqlite3";init(dbpath)
    app=Flask(__name__,static_folder=None)
    app.config["MAX_CONTENT_LENGTH"]=2*1024*1024
    admin_key=secrets.token_urlsafe(32)
    app.config["ADMIN_KEY"]=admin_key
    @app.before_request
    def public_boundary():
        if student_only:
            allowed = {"home", "figure", "health", "join", "submit"}
            if request.endpoint == "static" and request.view_args.get("name") in {"style.css","student.js","common.js"}:
                return None
            if request.endpoint not in allowed:
                abort(404)
        return None
    def admin():
        if student_only:abort(404)
        if request.remote_addr not in ("127.0.0.1","::1") or not secrets.compare_digest(request.headers.get("X-Admin-Key",""),admin_key):abort(403)
    def payload():
        x=request.get_json(silent=True)
        if not isinstance(x,dict):abort(400)
        return x
    @app.errorhandler(ValueError)
    def invalid(e):return jsonify(error=str(e)),400
    @app.get("/")
    def home():return send_from_directory(ROOT/"web","student.html")
    @app.get("/teacher")
    def teacher():
        if request.remote_addr not in ("127.0.0.1","::1"):abort(403)
        return send_from_directory(ROOT/"web","teacher.html")
    @app.get("/static/<name>")
    def static(name):
        if name not in ("style.css","student.js","teacher.js","common.js"):abort(404)
        return send_from_directory(ROOT/"web",name)
    @app.get("/fig/<key>.svg")
    def figure(key):
        if not re.fullmatch("[a-f0-9]{24}",key):abort(404)
        return send_from_directory(data/"figures",key+".svg")
    @app.get("/health")
    def health():return jsonify(ok=True)
    @app.post("/api/admin/import")
    def import_bank():
        admin();x=payload()
        source=Path(x["path"])
        if not source.is_file() or source.suffix.lower()!=".zip":raise ValueError("Chọn ZIP ngân hàng gốc")
        rows,issues=read_bank(source)
        if not rows:raise ValueError("Không tìm thấy câu hỏi")
        failures=prepare(rows,data/"figures") if x.get("tikz") else None
        import_rows(dbpath,rows)
        (data/"import-report.json").write_text(json.dumps({"questions":len(rows),"issues":issues,"tikz_failed":failures},ensure_ascii=False,indent=2),encoding="utf-8")
        return jsonify(questions=len(rows),issues=len(issues),tikz_failed=failures)
    @app.get("/api/admin/catalog")
    def catalog():
        admin()
        with connect(dbpath) as db:rows=[json.loads(r[0]) for r in db.execute("SELECT data FROM questions")]
        return jsonify([{k:q[k] for k in ("subject","grade","chapter","lesson","dang","level","kind","valid")} for q in rows])
    @app.post("/api/admin/exam")
    def exam():
        admin();x=payload();duration=x.get("duration",45)
        if type(duration) is not int or not 1<=duration<=180:raise ValueError("Thời gian không hợp lệ")
        filters=x.get("filters",{});matrix=x.get("matrix",{})
        if not isinstance(filters,dict) or not isinstance(matrix,dict):raise ValueError("Ma trận không hợp lệ")
        filters={k:str(v) for k,v in filters.items() if k in ("subject","grade","chapter","lesson","dang")}
        with connect(dbpath) as db:
            rows=[json.loads(r[0]) for r in db.execute("SELECT data FROM questions")]
            chosen=choose(rows,filters,matrix)
            code=secrets.token_hex(4).upper()
            db.execute("INSERT INTO exams(code,title,questions,duration) VALUES(?,?,?,?)",(code,str(x.get("title","Đề luyện tập"))[:120],json.dumps(chosen,ensure_ascii=False),duration))
        return jsonify(code=code,count=len(chosen))
    @app.get("/api/admin/results")
    def results():
        admin()
        with connect(dbpath) as db:rows=[dict(r) for r in db.execute("SELECT code,name,class_name,score,submitted FROM attempts WHERE submitted IS NOT NULL ORDER BY submitted DESC")]
        return jsonify(rows)
    @app.get("/api/admin/results.csv")
    def results_csv():
        admin()
        with connect(dbpath) as db:rows=db.execute("SELECT code,name,class_name,score,submitted FROM attempts WHERE submitted IS NOT NULL").fetchall()
        out=io.StringIO();w=csv.writer(out);w.writerow(["Mã đề","Họ tên","Lớp","Điểm","Nộp lúc"])
        def cell(v):
            s=str(v)
            return "'"+s if s.lstrip().startswith(("=","+","-","@")) else s
        w.writerows([[cell(v) for v in r] for r in rows])
        return Response("\ufeff"+out.getvalue(),mimetype="text/csv",headers={"Content-Disposition":"attachment; filename=results.csv"})
    @app.post("/api/admin/backup")
    def backup_now():
        admin();folder=data/"backups";folder.mkdir(exist_ok=True)
        path=folder/(str(time.time_ns())+".sqlite3");backup(dbpath,path);return jsonify(file=str(path))
    @app.post("/api/admin/gemini")
    def gemini():
        admin();x=payload();key=str(x.get("key","")).strip();prompt=str(x.get("prompt","")).strip()
        if not key or not prompt or len(prompt)>12000:raise ValueError("Nhập API key và câu hỏi")
        model=str(x.get("model","gemini-2.5-flash"))
        if not re.fullmatch(r"gemini-[a-zA-Z0-9.-]+",model):raise ValueError("Model không hợp lệ")
        body=json.dumps({"contents":[{"parts":[{"text":"Giải bài Toán/Vật lí bằng tiếng Việt, trình bày từng bước, không tự sửa dữ kiện. "+prompt}]}]}).encode()
        req=urllib.request.Request("https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent",data=body,headers={"Content-Type":"application/json","x-goog-api-key":key})
        try:
            with urllib.request.urlopen(req,timeout=45) as res:r=json.load(res)
            answer="\n".join(p.get("text","") for p in r["candidates"][0]["content"]["parts"])
            return jsonify(answer=answer)
        except Exception:return jsonify(error="Gemini không phản hồi; kiểm tra key, model và Internet"),502
    @app.post("/api/join")
    def join():
        x=payload();code=str(x.get("code","")).strip().upper();name=str(x.get("name","")).strip();cls=str(x.get("class","")).strip()
        if not name or len(name)>120 or len(cls)>60:raise ValueError("Nhập tên và lớp hợp lệ")
        with connect(dbpath) as db:
            e=db.execute("SELECT * FROM exams WHERE code=?",(code,)).fetchone()
            if not e:abort(404)
            token=secrets.token_urlsafe(32);now=time.time()
            db.execute("INSERT INTO attempts(token,code,name,class_name,started) VALUES(?,?,?,?,?)",(token,code,name,cls,now))
            qs=json.loads(e["questions"])
        return jsonify(token=token,title=e["title"],seconds=e["duration"]*60,questions=[student_question(q) for q in qs])
    @app.post("/api/submit")
    def submit():
        x=payload();token=str(x.get("token",""));answers=x.get("answers",{})
        if not isinstance(answers,dict):raise ValueError("Đáp án không hợp lệ")
        with connect(dbpath) as db:
            db.execute("BEGIN IMMEDIATE")
            a=db.execute("SELECT a.*,e.questions,e.duration FROM attempts a JOIN exams e ON e.code=a.code WHERE token=?",(token,)).fetchone()
            if not a:abort(404)
            if a["submitted"] is not None:return jsonify(score=a["score"],already=True)
            if time.time()>a["started"]+a["duration"]*60+10:return jsonify(error="Đã hết giờ nộp bài"),409
            qs=json.loads(a["questions"]);score=total(qs,answers)
            db.execute("UPDATE attempts SET submitted=?,answers=?,score=? WHERE token=?",(time.time(),json.dumps(answers,ensure_ascii=False),score,token))
        return jsonify(score=score,solutions=[{"id":q["id"],"solution":q["solution"],"answer":q["answer"],"correct":[o["correct"] for o in q["options"]]} for q in qs])
    @app.after_request
    def safety(r):
        r.headers["X-Content-Type-Options"]="nosniff";r.headers["Cache-Control"]="no-store";r.headers["Referrer-Policy"]="no-referrer"
        return r
    return app
