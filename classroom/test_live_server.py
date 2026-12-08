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
            admin.get("/login/test")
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
            admin.get("/login/test")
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

if __name__=="__main__":unittest.main()
