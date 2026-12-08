import tempfile, unittest
from pathlib import Path
from classroom.live_server import create_app, db_conn
class LiveTests(unittest.TestCase):
    def test_flow(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"test.sqlite3"
            admin=create_app(p,tmp,True,"test","http://student.test").test_client()
            student=create_app(p,tmp).test_client()
            self.assertEqual(student.get("/api/admin/sessions").status_code,403)
            self.assertEqual(admin.get("/api/admin/sessions").status_code,403)
            admin.post("/login",data={"password":"test"})
            q={"id":"1","kind":"TN","text":"test","gradable":True,"options":[{"correct":True},{"correct":False},{"correct":False},{"correct":False}]}
            sid=admin.post("/api/admin/create",json={"title":"Test","minutes":1,"questions":[q]}).json["session"]
            t=student.post("/api/live/join",json={"session":sid,"name":"Test","cls":"12"}).json["token"]
            self.assertEqual(student.post("/api/live/progress",json={"token":t,"seq":1,"pos":0,"answers":{"pilot:1":0},"submit":False}).status_code,200)
            self.assertEqual(admin.get("/api/admin/results/"+sid).json[0]["correct"],1)
            student.post("/api/live/progress",json={"token":t,"seq":2,"pos":0,"answers":{"pilot:1":0},"submit":True})
            student.post("/api/live/progress",json={"token":t,"seq":3,"pos":0,"answers":{"pilot:1":1}})
            self.assertEqual(admin.get("/api/admin/results/"+sid).json[0]["points"],10)
            self.assertEqual(admin.get("/api/admin/csv/"+sid).status_code,200)
            self.assertEqual(admin.post("/api/admin/backup",json={}).status_code,200)
            with db_conn(p) as db:self.assertEqual(db.execute("SELECT COUNT(*) FROM attempts").fetchone()[0],1)

class RoleTests(unittest.TestCase):
    def test_roles(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"test.sqlite3"
            admin=create_app(p,tmp,True,"test","http://student.test").test_client()
            guest=create_app(p,tmp).test_client()
            admin.post("/login",data={"password":"test"})
            q={"id":"1","kind":"TN","text":"test","raw":"SECRET","solution":"SECRET","answer":"A","gradable":True,"options":[{"text":str(i),"correct":i==0} for i in range(4)]}
            sid=admin.post("/api/admin/create",json={"title":"Test","minutes":1,"questions":[q]}).json["session"]
            self.assertNotIn("questions",guest.get("/api/live/exam/"+sid).json)
            self.assertEqual(guest.get("/bank-src/"+"a"*40+".tex").status_code,403)
            code=admin.post("/api/admin/vip/"+sid,json={}).json["code"]
            for role,c in [("guest",""),("vip",code)]:
                j=guest.post("/api/live/join",json={"session":sid,"name":role,"cls":"12","vip_code":c}).json
                self.assertEqual(j["role"],role)
                self.assertNotIn("solution",j["questions"][0]);self.assertNotIn("correct",j["questions"][0]["options"][0])
                r=guest.post("/api/live/progress",json={"token":j["token"],"seq":1,"pos":0,"answers":{"pilot:1":0},"submit":True}).json
                self.assertEqual(r["points"],10)
                self.assertEqual("questions" in r,role=="vip")
                self.assertEqual("answers" in r,role=="vip")
                if role=="vip":self.assertEqual(r["questions"][0]["solution"],"SECRET")
                r=guest.post("/api/live/resume",json={"token":j["token"],"session":sid}).json
                self.assertEqual("questions" in r,role=="vip")
            self.assertEqual(guest.post("/api/live/join",json={"session":sid,"name":"reuse","cls":"12","vip_code":code}).status_code,400)



class ShuffleTests(unittest.TestCase):
    def test_shuffle_and_persistence(self):
        from classroom.live_shuffle import shuffled_questions
        import random
        source=[{"id":str(i),"kind":"TN","text":"Đề độc lập "+str(i),"gradable":True,"solution":"Chọn A.","options":[{"text":"Phương án số "+str(j),"correct":j==0} for j in range(4)]} for i in range(1,9)]
        source += [{"id":"9","kind":"DS","text":"Xét các phát biểu.","gradable":True,"options":[{"text":str(j),"correct":j%2==0} for j in range(4)]}]
        config={"questions":True,"options":True,"tf":True}
        v=shuffled_questions(source,config,random.Random(1))
        self.assertNotEqual([q["id"] for q in v],[q["id"] for q in source])
        self.assertEqual(v[-1]["kind"],"DS")
        self.assertEqual(source[0]["options"][0]["correct"],True)
        for q in v:
            old=source[int(q["id"])-1]
            self.assertEqual(q["options"],[old["options"][i] for i in q["option_order"]])
        dependent={"id":"10","kind":"TN","text":"Dựa vào kết quả câu 1.","options":[{"text":str(i),"correct":i==0} for i in range(4)]}
        self.assertEqual([q["id"] for q in shuffled_questions(source+[dependent],config,random.Random(1))],[q["id"] for q in source+[dependent]])
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"test.sqlite3"
            admin=create_app(p,tmp,True,"test","http://student.test").test_client();student=create_app(p,tmp).test_client()
            admin.post("/login",data={"password":"test"})
            sid=admin.post("/api/admin/create",json={"title":"Shuffle","minutes":45,"questions":source,"shuffle":config}).json["session"]
            code=admin.post("/api/admin/vip/"+sid,json={}).json["code"]
            j=student.post("/api/live/join",json={"session":sid,"name":"VIP","cls":"12","vip_code":code}).json
            self.assertTrue(j["version_code"])
            with db_conn(p) as d:
                qs=__import__("json").loads(d.execute("SELECT question_snapshot FROM attempts WHERE token=?",(j["token"],)).fetchone()[0])
            answers={}
            for q in qs:
                answers["pilot:"+q["id"]]=next(i for i,o in enumerate(q["options"]) if o["correct"]) if q["kind"]=="TN" else {str(i):o["correct"] for i,o in enumerate(q["options"])}
            resume=create_app(p,tmp).test_client().post("/api/live/resume",json={"token":j["token"],"session":sid}).json
            self.assertEqual(resume["questions"],j["questions"])
            self.assertEqual(resume["version_code"],j["version_code"])
            result=student.post("/api/live/progress",json={"token":j["token"],"seq":1,"pos":0,"answers":answers,"submit":True}).json
            self.assertEqual(result["points"],10)
            self.assertEqual([q["id"] for q in result["questions"]],[q["id"] for q in j["questions"]])
            row=admin.get("/api/admin/results/"+sid).json[0]
            self.assertEqual(row["points"],10)
            self.assertEqual(row["version_code"],j["version_code"])
            self.assertEqual([q["source_number"] for q in row["rows"]],[q["source_number"] for q in qs])


class PracticeReviewTests(unittest.TestCase):
    def test_review_modes(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"test.sqlite3"
            admin=create_app(p,tmp,True,"test","http://student.test").test_client();student=create_app(p,tmp).test_client()
            admin.post("/login",data={"password":"test"})
            q={"id":"1","kind":"TN","text":"test","gradable":True,"solution":"Secret","options":[{"text":str(i),"correct":i==0} for i in range(4)]}
            for mode in ("practice","exam"):
                sid=admin.post("/api/admin/create",json={"title":mode,"minutes":45,"questions":[q],"review_mode":mode}).json["session"]
                code=admin.post("/api/admin/vip/"+sid,json={}).json["code"]
                for role,c in [("guest",""),("vip",code)]:
                    j=student.post("/api/live/join",json={"session":sid,"name":role,"cls":"12","vip_code":c}).json
                    self.assertNotIn("solution",j["questions"][0])
                    r=student.post("/api/live/review-question",json={"token":j["token"],"pos":0})
                    self.assertEqual(r.status_code,200 if role=="vip" and mode=="practice" else 403)
                    if r.status_code==200:self.assertEqual(r.json["question"]["solution"],"Secret")
                    student.post("/api/live/progress",json={"token":j["token"],"seq":1,"pos":0,"answers":{"pilot:1":0},"submit":True})
                    self.assertEqual(student.post("/api/live/review-question",json={"token":j["token"],"pos":0}).status_code,200 if role=="vip" else 403)


class EditorSecurityTests(unittest.TestCase):
    def test_editor_access_and_history(self):
        import json, hashlib
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);db=root/"test.sqlite3"
            original=r"\begin{ex}Test \choice{\True A}{B}{C}{D}\loigiai{A}\end{ex}"
            raw=original+"\n";sha=hashlib.sha1(("blob "+str(len(raw.encode()))+"\0").encode()+raw.encode()).hexdigest()
            fid=sha[:16]+"-12345678"
            (root/"bank-src").mkdir();(root/"bank-src"/(sha+".tex")).write_bytes(raw.encode())
            (root/"bank-manifest.json").write_text(json.dumps({"files":[{"id":fid,"sha":sha,"path":"ngan-hang/test.tex"}]}),encoding="utf-8")
            admin_app=create_app(db,root,True,"test-password","http://student.test")
            admin=admin_app.test_client();student=create_app(db,root).test_client()
            data={"file_id":fid,"question_id":"1","original":original,"draft":original.replace("Test","New")}
            for endpoint in ("history","save","restore"):
                for client in (admin,student):
                    self.assertEqual(client.post("/api/admin/editor/"+endpoint,json=data).status_code,403)
            self.assertEqual(admin.get("/login",headers={"Host":"evil.example"}).status_code,403)
            self.assertEqual(admin.post("/login",data={"password":"bad"}).status_code,200)
            self.assertEqual(admin.get("/api/admin/status").status_code,403)
            self.assertEqual(admin.post("/login",data={"password":"test-password"}).status_code,302)
            self.assertEqual(admin.post("/api/admin/editor/save",json=data,headers={"Origin":"https://evil.example"}).status_code,403)
            self.assertEqual(admin.post("/api/admin/editor/save",json={**data,"original":"wrong"}).status_code,400)
            first=admin.post("/api/admin/editor/save",json=data)
            self.assertEqual(first.status_code,200)
            second=admin.post("/api/admin/editor/save",json={**data,"draft":original.replace("Test","Second")})
            self.assertEqual(second.status_code,200)
            restored=admin.post("/api/admin/editor/restore",json={**data,"version":first.json["id"]})
            self.assertEqual(restored.json["draft"],data["draft"])
            self.assertEqual(len(admin.post("/api/admin/editor/history",json=data).json["versions"]),3)
            self.assertEqual((root/"bank-src"/(sha+".tex")).read_bytes(),raw.encode())
            self.assertEqual(student.post("/api/admin/editor/history",json=data).status_code,403)
            self.assertEqual(admin.post("/logout").status_code,302)
            self.assertEqual(admin.get("/api/admin/status").status_code,403)


class VipActivationTests(unittest.TestCase):
    def test_upgrade_attempt(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/"test.sqlite3"
            admin=create_app(p,tmp,True,"test-password","http://student.test").test_client()
            student=create_app(p,tmp).test_client()
            admin.post("/login",data={"password":"test-password"})
            q={"id":"1","kind":"TN","text":"Test","gradable":True,"solution":"Secret","options":[{"text":str(i),"correct":i==0} for i in range(4)]}
            sid=admin.post("/api/admin/create",json={"questions":[q],"minutes":45,"review_mode":"practice"}).json["session"]
            j=student.post("/api/live/join",json={"session":sid,"name":"HS","cls":"12"}).json
            code=admin.post("/api/admin/vip/"+sid,json={}).json["code"]
            body={"session":sid,"token":j["token"],"vip_code":code}
            self.assertEqual(student.post("/api/live/review-question",json={"token":j["token"],"pos":0}).status_code,403)
            self.assertEqual(student.post("/api/live/activate-vip",json={**body,"session":"wrong"}).status_code,403)
            r=student.post("/api/live/activate-vip",json=body)
            self.assertEqual(r.json["role"],"vip")
            self.assertEqual(r.json["deadline"],j["deadline"])
            self.assertEqual(r.json["version_code"],j["version_code"])
            self.assertNotIn("solution",r.json["questions"][0])
            self.assertEqual(student.post("/api/live/review-question",json={"token":j["token"],"pos":0}).json["question"]["solution"],"Secret")
            another=student.post("/api/live/join",json={"session":sid,"name":"HS2","cls":"12"}).json
            self.assertEqual(student.post("/api/live/activate-vip",json={**body,"token":another["token"]}).status_code,400)
if __name__=="__main__":unittest.main()
