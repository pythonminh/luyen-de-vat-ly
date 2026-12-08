"""Private live classroom server. Static practice bank stays separate from student data."""
import argparse, csv, io, json, os, re, secrets, hashlib, socket, sqlite3, subprocess, threading, time, urllib.request, zipfile, tempfile
from pathlib import Path
from contextlib import contextmanager
from decimal import Decimal, InvalidOperation
from flask import Flask, request, jsonify, abort, send_from_directory, Response
from .live_figures import prepare_question, figure_ids
from .live_shuffle import shuffled_questions
from .live_editor import register_editor
ROOT=Path(__file__).resolve().parents[1]
DATA=Path(os.environ.get("LOCALAPPDATA",str(Path.home())))/"LopHocThayMinh"/"live"
WEB=ROOT/"classroom"/"bank-web"
SITE=DATA/"site"
DB=DATA/"live.sqlite3"
ADMIN_PORT=8765
STUDENT_PORT=8766
def now():return int(time.time()*1000)
@contextmanager
def db_conn(path):
    con=sqlite3.connect(path,timeout=15)
    con.row_factory=sqlite3.Row
    try:
        con.execute("PRAGMA foreign_keys=ON")
        yield con
        con.commit()
    except Exception:
        con.rollback();raise
    finally:con.close()
def init(path):
    Path(path).parent.mkdir(parents=True,exist_ok=True)
    with db_conn(path) as d:
        d.execute("PRAGMA journal_mode=WAL")
        d.executescript("""
        CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,title TEXT,minutes INTEGER,questions TEXT,created INTEGER);
        CREATE TABLE IF NOT EXISTS attempts(token TEXT PRIMARY KEY,session TEXT REFERENCES sessions(id),name TEXT,cls TEXT,started INTEGER,deadline INTEGER,last_seen INTEGER,finished INTEGER,seq INTEGER DEFAULT 0,pos INTEGER DEFAULT 0,answers TEXT DEFAULT '{}',report TEXT);
        CREATE INDEX IF NOT EXISTS attempts_session ON attempts(session);
        CREATE TABLE IF NOT EXISTS latex_drafts(id INTEGER PRIMARY KEY AUTOINCREMENT,file_id TEXT NOT NULL,question_id TEXT NOT NULL,source_hash TEXT NOT NULL,original TEXT NOT NULL,draft TEXT NOT NULL,created INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS latex_drafts_source ON latex_drafts(file_id,question_id,source_hash,id);
        CREATE TABLE IF NOT EXISTS vip_invites(digest TEXT PRIMARY KEY,session TEXT NOT NULL REFERENCES sessions(id),created INTEGER NOT NULL,used INTEGER);
        """)
        if "role" not in {r["name"] for r in d.execute("PRAGMA table_info(attempts)")}:
            d.execute("ALTER TABLE attempts ADD COLUMN role TEXT NOT NULL DEFAULT 'guest'")
        columns={r["name"] for r in d.execute("PRAGMA table_info(attempts)")}
        if "question_snapshot" not in columns:d.execute("ALTER TABLE attempts ADD COLUMN question_snapshot TEXT")
        if "version_code" not in columns:d.execute("ALTER TABLE attempts ADD COLUMN version_code TEXT")
        if "shuffle_settings" not in {r["name"] for r in d.execute("PRAGMA table_info(sessions)")}:
            d.execute("ALTER TABLE sessions ADD COLUMN shuffle_settings TEXT NOT NULL DEFAULT '{}'")
        if "review_mode" not in {r["name"] for r in d.execute("PRAGMA table_info(sessions)")}:
            d.execute("ALTER TABLE sessions ADD COLUMN review_mode TEXT NOT NULL DEFAULT 'exam'")
def qkey(q):return (q.get("fileId") or "pilot")+":"+str(q["id"])+(":"+str(q["variant"]) if "variant" in q else "")
def validate_questions(qs):
    if not isinstance(qs,list) or not 1<=len(qs)<=500:raise ValueError("Chọn từ 1 đến 500 câu.")
    seen=set()
    for q in qs:
        if not isinstance(q,dict) or q.get("kind") not in ("TN","DS","TLN","TL") or not isinstance(q.get("text"),str) or not isinstance(q.get("id"),str):raise ValueError("Câu hỏi không hợp lệ")
        if qkey(q) in seen:raise ValueError("Câu trùng")
        seen.add(qkey(q))
        if q.get("gradable") and q["kind"] in ("TN","DS"):
            o=q.get("options",[])
            if len(o)!=4 or any(not isinstance(v.get("correct"),bool) for v in o) or (q["kind"]=="TN" and sum(v["correct"] for v in o)!=1):raise ValueError("Cấu trúc đáp án không hợp lệ")
    return qs
def clean_answers(qs,values):
    if not isinstance(values,dict):raise ValueError("Đáp án không hợp lệ")
    out={}
    for q in qs:
        k=qkey(q);v=values.get(k)
        if q["kind"]=="TN":
            if type(v) is int and 0<=v<4:out[k]=v
        elif q["kind"]=="DS":
            if isinstance(v,dict):out[k]={str(i):v[str(i)] for i in range(4) if type(v.get(str(i))) is bool}
        elif isinstance(v,str):out[k]=v[:4000]
    return out
def score_one(q,a):
    k=q["kind"]
    if k=="TN":done=type(a) is int and 0<=a<4
    elif k=="DS":done=isinstance(a,dict) and all(type(a.get(str(i))) is bool for i in range(4))
    else:done=isinstance(a,str) and bool(a.strip())
    if not q.get("gradable") or k=="TL":return done,None
    if k=="TN":return done,1 if done and q["options"][a]["correct"] else 0
    if k=="DS":
        n=sum(isinstance(a,dict) and a.get(str(i)) is o["correct"] for i,o in enumerate(q["options"]))
        return done,[0,.1,.25,.5,1][n]
    if not done:return done,0
    expected=str(q.get("answer","")).strip()
    try:
        x=Decimal(a.strip().replace("{,}",",").replace(",","."));y=Decimal(expected.replace("{,}",",").replace(",","."))
        if x.is_finite() and y.is_finite():return done,int(abs(x-y)<Decimal("0.000000001"))
    except InvalidOperation:pass
    return done,int(a.strip()==expected)
def report(qs,answers):
    rows=[]
    for i,q in enumerate(qs):
        a=answers.get(qkey(q));done,s=score_one(q,a)
        status="Chưa làm" if not done else "Tự chấm" if s is None else "Đúng" if s==1 else "Sai" if s==0 else "Một phần"
        detail=[]
        if q.get("gradable") and q["kind"]=="DS":
            for j,o in enumerate(q["options"]):
                chosen=a.get(str(j)) if isinstance(a,dict) else None
                detail.append(dict(item="abcd"[j],chosen=chosen,expected=o["correct"],correct=None if chosen is None else chosen is o["correct"]))
        expected=None
        if q.get("gradable"):
            if q["kind"]=="TN":expected=next((i for i,o in enumerate(q["options"]) if o["correct"]),None)
            elif q["kind"]=="TLN":expected=q.get("answer","")
        rows.append(dict(number=i+1,source_number=q.get("source_number",i+1),option_order=q.get("option_order",list(range(len(q.get("options",[]))))),kind=q["kind"],answer=a,expected=expected,items=detail,done=done,score=s,status=status))
    auto=[r for r in rows if r["score"] is not None]
    return dict(total=len(rows),done=sum(r["done"] for r in rows),correct=sum(r["done"] and r["score"]==1 for r in auto),wrong=sum(r["done"] and r["score"]==0 for r in auto),partial=sum(0<r["score"]<1 for r in auto),points=round(sum(r["score"] for r in auto)/len(auto)*10,2) if auto else None,rows=rows)
def finalize(d,a,qs,stamp):
    r=report(qs,json.loads(a["answers"]))
    d.execute("UPDATE attempts SET finished=?,report=? WHERE token=? AND finished IS NULL",(min(stamp,a["deadline"]),json.dumps(r,ensure_ascii=False),a["token"]))
def public_question(q,review=False):
    out={k:q[k] for k in ("id","fileId","variant","kind","text","level","dang","gradable") if k in q}
    out["options"]=[{"text":str(o.get("text","")),**({"correct":bool(o.get("correct"))} if review else {})} for o in q.get("options",[])]
    if review:
        out["answer"]=q.get("answer","")
        out["solution"]=q.get("solution","")
    return out
def state(a):
    submitted=a["finished"] is not None
    result=dict(pos=a["pos"],seq=a["seq"],student=dict(name=a["name"],cls=a["cls"]),started=a["started"],deadline=a["deadline"],finished=a["finished"],submitted=submitted,role=a["role"],version_code=a["version_code"] or "GỐC",review_mode=a["review_mode"])
    if submitted:
        r=json.loads(a["report"]) if a["report"] else report(json.loads(a["questions"]),json.loads(a["answers"]))
        result["points"]=r["points"]
        if a["role"]!="vip":return result
    result["answers"]=json.loads(a["answers"])
    return result
def digest_code(code):return hashlib.sha256(code.encode("utf-8")).hexdigest()
def create_app(path,site,admin=False,admin_key="",public_base=""):
    init(path);figure_dir=Path(path).parent/"figures";app=Flask(__name__,static_folder=None);app.config["MAX_CONTENT_LENGTH"]=(32 if admin else 4)*1024*1024
    if admin and not admin_key:raise ValueError("Cần mật khẩu ADMIN")
    admin_session=secrets.token_urlsafe(32);salt=secrets.token_bytes(16)
    password_hash=hashlib.scrypt(admin_key.encode(),salt=salt,n=16384,r=8,p=1) if admin else b""
    login_lock=threading.Lock();failures=[]
    @app.before_request
    def local_admin_only():
        if admin and (request.remote_addr not in ("127.0.0.1","::1") or request.host not in ("127.0.0.1:"+str(ADMIN_PORT),"localhost:"+str(ADMIN_PORT),"localhost","127.0.0.1")):abort(403)
    @app.errorhandler(ValueError)
    def value_error(e):return jsonify(error=str(e)),400
    @app.errorhandler(404)
    def not_found(e):return jsonify(error="Không tìm thấy"),404
    @app.errorhandler(403)
    def forbidden(e):return jsonify(error="Không có quyền ADMIN"),403
    @app.after_request
    def headers(r):
        r.headers["Cache-Control"]="no-store";r.headers["X-Content-Type-Options"]="nosniff";r.headers["Referrer-Policy"]="no-referrer";return r
    def guard():
        if not admin or request.remote_addr not in ("127.0.0.1","::1") or not secrets.compare_digest(request.cookies.get("lhm_admin",""),admin_session):abort(403)
        if request.method=="POST" and request.headers.get("Origin") not in (None,"http://127.0.0.1:"+str(ADMIN_PORT),"http://localhost:"+str(ADMIN_PORT)):abort(403)
    def payload():
        x=request.get_json(silent=True)
        if not isinstance(x,dict):raise ValueError("Dữ liệu không hợp lệ")
        return x
    @app.route("/login",methods=["GET","POST"])
    def login():
        if not admin:abort(403)
        message=""
        if request.method=="POST":
            if request.headers.get("Origin") not in (None,"http://127.0.0.1:"+str(ADMIN_PORT),"http://localhost:"+str(ADMIN_PORT)):abort(403)
            with login_lock:
                stamp=time.monotonic()
                failures[:]=[t for t in failures if stamp-t<60]
                if len(failures)>=5:return Response("Quá nhiều lần đăng nhập sai. Thử lại sau 60 giây.",status=429)
                password=request.form.get("password","")
                ok=len(password)<=256 and secrets.compare_digest(hashlib.scrypt(password.encode(),salt=salt,n=16384,r=8,p=1),password_hash)
                if ok:
                    failures.clear();r=app.redirect("/");r.set_cookie("lhm_admin",admin_session,httponly=True,samesite="Strict",path="/",max_age=43200);return r
                failures.append(stamp);message="Mật khẩu không đúng."
        return Response("""<!doctype html><html lang="vi"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ADMIN đăng nhập</title><style>body{font:16px system-ui;background:#eef3fa;color:#17324d;display:grid;place-items:center;min-height:90vh}form{background:white;border-radius:14px;padding:25px;width:min(85vw,400px);box-shadow:0 4px 20px #19364d22}input,button{box-sizing:border-box;width:100%;padding:12px;margin:8px 0;font:inherit}button{background:#175aa2;color:white;border:0;border-radius:8px}</style><form method="post"><h2>Lớp Học Thầy Minh · ADMIN</h2><p>Nhập mật khẩu đã đặt khi khởi động máy chủ.</p><label>Mật khẩu<input type="password" name="password" required maxlength="256" autocomplete="current-password"></label><button>Đăng nhập</button><p>"""+message+"</p></form></html>",mimetype="text/html")
    @app.post("/logout")
    def logout():
        nonlocal admin_session
        guard();admin_session=secrets.token_urlsafe(32);r=app.redirect("/login");r.delete_cookie("lhm_admin",path="/");return r
    @app.get("/")
    def home():
        if admin:
            if not secrets.compare_digest(request.cookies.get("lhm_admin",""),admin_session):return app.redirect("/login")
            guard()
        elif not request.args.get("session"):return Response("<!doctype html><html lang=vi><meta charset=utf-8><h2>Lớp Học Thầy Minh</h2><p>Hãy mở link đề do giáo viên gửi.</p></html>",mimetype="text/html")
        return send_from_directory(site,"index.html")
    @app.get("/<path:name>")
    def static(name):
        if name in ("bank-app.js","bank-core.js","bank.css") or re.fullmatch(r"bank-img/[0-9a-f]{40}\.(png|jpg|jpeg)",name):return send_from_directory(site,name)
        if name=="bank-manifest.json":
            if admin:
                guard();return send_from_directory(site,name)
            try:m=json.loads((Path(site)/name).read_text(encoding="utf-8"))
            except (OSError,ValueError):m={}
            return jsonify(files=[],images=m.get("images",{}))
        if name=="index.html":
            if admin:guard()
            elif not request.args.get("session"):abort(403)
            return send_from_directory(site,name)
        if re.fullmatch(r"bank-src/[0-9a-f]{40}\.tex",name) or name=="lessons/boyle-khoi12.json":
            guard();return send_from_directory(site,name)
        abort(404)
    register_editor(app,path,site,guard,db_conn,payload,now)
    @app.get("/api/admin/status")
    def admin_status():guard();return jsonify(admin=True)
    @app.get("/admin")
    def dashboard():guard();return send_from_directory(ROOT/"classroom"/"live-admin","index.html")
    @app.get("/admin.js")
    def dashboard_js():guard();return send_from_directory(ROOT/"classroom"/"live-admin","admin.js")
    @app.post("/api/admin/create")
    def create():
        guard();x=payload();minutes=x.get("minutes")
        if type(minutes) is not int or not 1<=minutes<=180:raise ValueError("Thời gian không hợp lệ")
        qs=validate_questions(x.get("questions"));sid=secrets.token_hex(8)
        qs=[prepare_question(q,figure_dir,strict=True) for q in qs]
        config=x.get("shuffle",{})
        if not isinstance(config,dict) or any(type(v) is not bool for v in config.values()):raise ValueError("Cấu hình xáo trộn không hợp lệ")
        settings={k:config.get(k,False) for k in ("questions","options","tf")}
        mode=x.get("review_mode","exam")
        if mode not in ("practice","exam"):raise ValueError("Chế độ giao đề không hợp lệ")
        with db_conn(path) as d:d.execute("INSERT INTO sessions(id,title,minutes,questions,created,shuffle_settings,review_mode) VALUES(?,?,?,?,?,?,?)",(sid,str(x.get("title","Bài luyện tập"))[:100],minutes,json.dumps(qs,ensure_ascii=False),now(),json.dumps(settings),mode))
        return jsonify(session=sid,url=public_base.rstrip("/")+"/?session="+sid)
    @app.post("/api/admin/figure-preview")
    def figure_preview():
        guard();x=payload()
        qs=validate_questions([x.get("question")])
        return jsonify(question=prepare_question(qs[0],figure_dir))
    @app.get("/live-fig/<key>.png")
    def live_figure(key):
        if not re.fullmatch(r"[0-9a-f]{32}",key):abort(404)
        if admin:guard()
        else:
            with db_conn(path) as d:
                a=lookup(d,request.args.get("t",""))
                if a["finished"] is not None and a["role"]!="vip":abort(403)
                if not any(key in figure_ids(q,a["role"]=="vip" and (a["finished"] is not None or a["review_mode"]=="practice")) for q in json.loads(a["questions"])):abort(403)
        return send_from_directory(figure_dir,key+".png")
    @app.get("/api/live/exam/<sid>")
    def exam(sid):
        with db_conn(path) as d:s=d.execute("SELECT * FROM sessions WHERE id=?",(sid,)).fetchone()
        if s is None:abort(404)
        return jsonify(title=s["title"],minutes=s["minutes"],count=len(json.loads(s["questions"])),review_mode=s["review_mode"])
    @app.post("/api/live/join")
    def join():
        x=payload();name=str(x.get("name","")).strip();cls=str(x.get("cls","")).strip();sid=x.get("session")
        if not name or not cls or len(name)>100 or len(cls)>40:raise ValueError("Nhập họ tên và lớp hợp lệ")
        code=str(x.get("vip_code","")).strip().upper()
        with db_conn(path) as d:
            d.execute("BEGIN IMMEDIATE")
            s=d.execute("SELECT * FROM sessions WHERE id=?",(sid,)).fetchone()
            if not s:abort(404)
            role="guest"
            if code:
                if not re.fullmatch(r"[A-F0-9]{24}",code):raise ValueError("Mã VIP không hợp lệ")
                n=d.execute("UPDATE vip_invites SET used=? WHERE digest=? AND session=? AND used IS NULL",(now(),digest_code(code),sid)).rowcount
                if n!=1:raise ValueError("Mã VIP sai, đã dùng hoặc không thuộc đề này")
                role="vip"
            token=secrets.token_urlsafe(32);start=now();deadline=start+s["minutes"]*60000
            source=json.loads(s["questions"]);settings=json.loads(s["shuffle_settings"])
            qs=shuffled_questions(source,settings);version_code=secrets.token_hex(4).upper()
            d.execute("INSERT INTO attempts(token,session,name,cls,started,deadline,last_seen,role,question_snapshot,version_code) VALUES(?,?,?,?,?,?,?,?,?,?)",(token,sid,name,cls,start,deadline,start,role,json.dumps(qs,ensure_ascii=False),version_code))
        return jsonify(token=token,started=start,deadline=deadline,role=role,version_code=version_code,review_mode=s["review_mode"],questions=[public_question(q) for q in qs],files=media_files(qs))
    def media_files(qs):
        try:m=json.loads((Path(site)/"bank-manifest.json").read_text(encoding="utf-8"))
        except (OSError,ValueError):return []
        ids={q.get("fileId") for q in qs}
        return [{k:f[k] for k in ("id","path","subject","grade","chapter","lesson","name") if k in f} for f in m.get("files",[])+m.get("archive",[]) if f["id"] in ids]
    def lookup(d,token):
        a=d.execute("SELECT a.*,COALESCE(a.question_snapshot,s.questions) AS questions,s.review_mode FROM attempts a JOIN sessions s ON a.session=s.id WHERE token=?",(token,)).fetchone()
        if not a:abort(404)
        return a
    @app.post("/api/live/resume")
    def resume():
        x=payload()
        with db_conn(path) as d:
            d.execute("BEGIN IMMEDIATE");a=lookup(d,x.get("token"))
            if a["session"]!=x.get("session"):abort(403)
            if a["finished"] is None and now()>=a["deadline"]:finalize(d,a,json.loads(a["questions"]),now());a=lookup(d,a["token"])
            result=state(a)
            if not result["submitted"] or a["role"]=="vip":
                qs=json.loads(a["questions"]);result["questions"]=[public_question(q,result["submitted"] and a["role"]=="vip") for q in qs];result["files"]=media_files(qs)
            return jsonify(result)
    @app.post("/api/live/activate-vip")
    def activate_vip():
        x=payload();code=str(x.get("vip_code","")).strip().upper()
        with db_conn(path) as d:
            d.execute("BEGIN IMMEDIATE");a=lookup(d,x.get("token"))
            if a["session"]!=x.get("session"):abort(403)
            if a["role"]!="vip":
                if not re.fullmatch(r"[A-F0-9]{24}",code):raise ValueError("Mã VIP không hợp lệ")
                n=d.execute("UPDATE vip_invites SET used=? WHERE digest=? AND session=? AND used IS NULL",(now(),digest_code(code),a["session"])).rowcount
                if n!=1:raise ValueError("Mã VIP sai, đã dùng hoặc không thuộc đề này")
                d.execute("UPDATE attempts SET role='vip' WHERE token=?",(a["token"],))
                a=lookup(d,a["token"])
            qs=json.loads(a["questions"])
            if a["finished"] is None and now()>=a["deadline"]:finalize(d,a,qs,now());a=lookup(d,a["token"])
            result=state(a)
            result["questions"]=[public_question(q,result["submitted"]) for q in qs]
            result["files"]=media_files(qs)
            return jsonify(result)
    @app.post("/api/live/review-question")
    def review_question():
        x=payload();pos=x.get("pos")
        if type(pos) is not int:raise ValueError("Câu hỏi không hợp lệ")
        with db_conn(path) as d:
            d.execute("BEGIN IMMEDIATE");a=lookup(d,x.get("token"));qs=json.loads(a["questions"])
            if a["role"]!="vip":abort(403)
            if a["finished"] is None and now()>=a["deadline"]:finalize(d,a,qs,now());a=lookup(d,a["token"])
            if a["finished"] is None and a["review_mode"]!="practice":abort(403)
            if not 0<=pos<len(qs):raise ValueError("Câu hỏi không hợp lệ")
            return jsonify(question=public_question(qs[pos],True))
    @app.post("/api/live/progress")
    def progress():
        x=payload();seq=x.get("seq");pos=x.get("pos")
        if type(seq) is not int or seq<1 or type(pos) is not int:raise ValueError("Tiến trình không hợp lệ")
        with db_conn(path) as d:
            d.execute("BEGIN IMMEDIATE");a=lookup(d,x.get("token"));qs=json.loads(a["questions"]);stamp=now()
            if a["finished"] is None:
                if stamp>=a["deadline"]:finalize(d,a,qs,stamp)
                elif seq>a["seq"]:
                    ans=clean_answers(qs,x.get("answers",{}))
                    d.execute("UPDATE attempts SET answers=?,pos=?,seq=?,last_seen=? WHERE token=?",(json.dumps(ans,ensure_ascii=False),max(0,min(pos,len(qs)-1)),seq,stamp,a["token"]))
                    if x.get("submit") is True:finalize(d,lookup(d,a["token"]),qs,stamp)
            a=lookup(d,a["token"]);result=state(a)
            if result["submitted"] and a["role"]=="vip":result["questions"]=[public_question(q,True) for q in qs];result["files"]=media_files(qs)
            return jsonify(result)
    @app.post("/api/admin/vip/<sid>")
    def create_vip(sid):
        guard()
        with db_conn(path) as d:
            if not d.execute("SELECT 1 FROM sessions WHERE id=?",(sid,)).fetchone():abort(404)
            code=secrets.token_hex(12).upper();d.execute("INSERT INTO vip_invites(digest,session,created) VALUES(?,?,?)",(digest_code(code),sid,now()))
        return jsonify(code=code)
    @app.get("/api/admin/sessions")
    def sessions():
        guard()
        with db_conn(path) as d:rs=d.execute("SELECT id,title,minutes,created FROM sessions ORDER BY created DESC").fetchall()
        return jsonify([dict(r) for r in rs])
    def get_results(sid):
        with db_conn(path) as d:
            d.execute("BEGIN IMMEDIATE")
            s=d.execute("SELECT * FROM sessions WHERE id=?",(sid,)).fetchone()
            if not s:abort(404)
            stamp=now();out=[]
            for a in d.execute("SELECT * FROM attempts WHERE session=? ORDER BY started DESC",(sid,)).fetchall():
                qs=json.loads(a["question_snapshot"] or s["questions"])
                if a["finished"] is None and stamp>=a["deadline"]:finalize(d,a,qs,stamp);a=d.execute("SELECT * FROM attempts WHERE token=?",(a["token"],)).fetchone()
                r=report(qs,json.loads(a["answers"]))
                out.append(dict(name=a["name"],cls=a["cls"],role=a["role"],version_code=a["version_code"] or "GỐC",pos=a["pos"]+1,status="Đã nộp" if a["finished"] else "Đang làm" if stamp-a["last_seen"]<15000 else "Mất kết nối",seconds=max(0,((a["finished"] or stamp)-a["started"])//1000),**r))
            return out
    @app.get("/api/admin/results/<sid>")
    def results(sid):guard();return jsonify(get_results(sid))
    @app.get("/api/admin/csv/<sid>")
    def export_csv(sid):
        guard();data=get_results(sid);f=io.StringIO();w=csv.writer(f)
        w.writerow(["Họ tên","Lớp","Quyền","Mã đề cá nhân","Trạng thái","Điểm","Đã làm","Đúng","Sai","Một phần","Giây","Chi tiết từng câu"])
        def cell(v):
            s=str(v if v is not None else "");return "'"+s if s.lstrip().startswith(("=","+","-","@")) else s
        for r in data:w.writerow([cell(v) for v in [r["name"],r["cls"],r["role"],r["version_code"],r["status"],r["points"],r["done"],r["correct"],r["wrong"],r["partial"],r["seconds"],json.dumps(r["rows"],ensure_ascii=False)]])
        return Response("\ufeff"+f.getvalue(),mimetype="text/csv",headers={"Content-Disposition":"attachment; filename=ket-qua.csv"})
    @app.post("/api/admin/backup")
    def backup():
        guard();folder=Path(path).parent/"backups";folder.mkdir(exist_ok=True);dest=folder/(str(time.time_ns())+".sqlite3")
        with db_conn(path) as source:
            with sqlite3.connect(dest) as target:source.backup(target)
        return jsonify(file=str(dest))
    return app
def prepare_local_bank():
    """First-start fallback: index the trusted bank included in the downloaded source ZIP."""
    bank=ROOT/"ngan-hang"
    if not bank.is_dir():raise RuntimeError("Không có ngân hàng đề trong thư mục giải nén.")
    files=[];images={}
    for src in sorted(bank.rglob("*")):
        if not src.is_file() or src.suffix.lower() not in (".tex",".png",".jpg",".jpeg"):continue
        rel=src.relative_to(ROOT).as_posix();parts=rel.split("/")
        if len(parts)<2:continue
        raw=src.read_bytes();sha=hashlib.sha1(("blob "+str(len(raw))+"\0").encode()+raw).hexdigest()
        suffix=src.suffix.lower()
        if suffix==".tex":
            h=2166136261
            for char in rel:h=((h^ord(char))*16777619)&0xffffffff
            target="bank-src/"+sha+".tex"
            files.append(dict(id=sha[:16]+"-"+format(h,"08x"),sha=sha,path=rel,subject="Khác" if parts[1].startswith("_") else parts[1],grade=parts[2] if len(parts)>2 and parts[2].startswith("Lớp") else "Chưa phân loại",chapter=parts[3] if len(parts)>=6 else "Khác",lesson=parts[4] if len(parts)>=6 else "Tệp nguồn",name=parts[-1],size=len(raw)))
        else:
            target="bank-img/"+sha+suffix;images[rel]=target
        out=SITE/target;out.parent.mkdir(parents=True,exist_ok=True)
        if not out.exists():out.write_bytes(raw)
    if not files:raise RuntimeError("Không tìm thấy tệp LaTeX trong ngân hàng đi kèm.")
    dest=SITE/"bank-manifest.json";temp=dest.with_suffix(".tmp")
    temp.write_text(json.dumps(dict(version=1,sourceCommit="github-pages-classroom",files=files,archive=[],images=images,tikzImages={}),ensure_ascii=False),encoding="utf-8")
    temp.replace(dest)
    print("Dùng ngân hàng đi kèm bản tải về:",len(files),"tệp LaTeX.",flush=True)

def prepare_site():
    SITE.mkdir(parents=True,exist_ok=True)
    print("[2/4] Kiểm tra ngân hàng đề...",flush=True)
    # Download only public static learning assets; never extract arbitrary paths.
    url="https://github.com/pythonminh/luyen-de-vat-ly/archive/refs/heads/gh-pages.zip"
    try:
        with tempfile.TemporaryDirectory() as tmp:
            archive=Path(tmp)/"bank.zip"
            with urllib.request.urlopen(url,timeout=45) as r,archive.open("wb") as f:
                total=0
                while True:
                    block=r.read(1024*1024)
                    if not block:break
                    total+=len(block)
                    if total>100*1024*1024:raise ValueError("Tệp học liệu quá lớn")
                    f.write(block)
            with zipfile.ZipFile(archive) as z:
                for info in z.infolist():
                    p=info.filename.split("/",1)
                    if len(p)!=2 or info.is_dir():continue
                    name=p[1]
                    if name=="bank-manifest.json" or name=="lessons/boyle-khoi12.json" or re.fullmatch(r"bank-src/[0-9a-f]{40}\.tex",name) or re.fullmatch(r"bank-img/[0-9a-f]{40}\.(png|jpg|jpeg)",name):
                        out=SITE/name;out.parent.mkdir(parents=True,exist_ok=True);out.write_bytes(z.read(info))
    except Exception as e:
        print("Không tải được học liệu từ GitHub:",e,flush=True)
        if not (SITE/"bank-manifest.json").exists():prepare_local_bank()
        else:print("Dùng học liệu đã tải trước đó.",flush=True)
    import shutil
    for n in ("index.html","bank-app.js","bank-core.js","bank.css"):shutil.copy2(WEB/n,SITE/n)
def lan_ip():
    try:
        with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:s.connect(("8.8.8.8",80));return s.getsockname()[0]
    except OSError:return "127.0.0.1"
def main():
    from waitress import serve
    import webbrowser
    print("[1/4] Khởi động ADMIN. Dữ liệu:",DB,flush=True)
    DATA.mkdir(parents=True,exist_ok=True);prepare_site();init(DB)
    lan=f"http://{lan_ip()}:{STUDENT_PORT}"
    print("Link LAN:",lan)
    print("Nếu cần Internet, chạy cloudflared tunnel --url http://127.0.0.1:8766 trong cửa sổ khác sau khi máy chủ chạy, rồi dùng URL HTTPS đó khi khởi động lại hoặc cấu hình tunnel cố định.")
    base=input("URL học sinh (Enter dùng LAN; nhập URL HTTPS tunnel cố định nếu có): ").strip() or lan
    if base!=lan and not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?",base):raise ValueError("URL HTTPS không hợp lệ")
    from getpass import getpass
    print("[3/4] Đặt mật khẩu ADMIN. Khi gõ mật khẩu, cửa sổ không hiện ký tự; đây là bình thường.",flush=True)
    while True:
        key=getpass("Dat mat khau ADMIN (it nhat 12 ky tu): ")
        if 12<=len(key)<=256 and key==getpass("Nhap lai mat khau ADMIN: "):break
        print("Mat khau qua ngan hoac khong khop.")
    student=create_app(DB,SITE,False,public_base=base)
    admin=create_app(DB,SITE,True,key,base)
    threading.Thread(target=lambda:serve(student,host="0.0.0.0",port=STUDENT_PORT,threads=12),daemon=True).start()
    print("[4/4] ADMIN đang khởi động tại http://127.0.0.1:8765/login",flush=True)
    print("ADMIN chỉ trên máy giáo viên. Dữ liệu:",DB,flush=True)
    threading.Timer(1,lambda:webbrowser.open(f"http://127.0.0.1:{ADMIN_PORT}/login")).start()
    serve(admin,host="127.0.0.1",port=ADMIN_PORT,threads=8)
if __name__=="__main__":main()
