import tempfile
import unittest
import zipfile
from pathlib import Path
from classroom.bank import parse,read_bank
from classroom.scoring import grade
from classroom.server import create_app
from classroom.db import import_rows,connect

TEX=r"""% Mức: NB
\dangbt{Test}
\begin{ex}Tính $1+1$.\choice{1}{\True 2}{3}{4}\loigiai{$1+1=2$}\end{ex}
\begin{bt}% Mức: TH
Tính $3+4$.\shortans{7}\loigiai{7}\end{bt}
"""
META={"subject":"Toán","grade":"10","chapter":"C","lesson":"B"}
class Tests(unittest.TestCase):
    def test_parser_zip(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"bank.zip"
            with zipfile.ZipFile(p,"w") as z:z.writestr("repo/ngan-hang/Toán/Lớp 10/Chương: 1/Bài: 1/de.tex",TEX)
            rows,issues=read_bank(p)
            self.assertEqual(len(rows),2);self.assertTrue(all(q["valid"] for q in rows));self.assertEqual(rows[0]["options"][1]["text"],"2")
    def test_end_to_end(self):
        with tempfile.TemporaryDirectory() as d:
            app=create_app(d);c=app.test_client();key={"X-Admin-Key":app.config["ADMIN_KEY"]}
            rows,_=parse(TEX,"test.tex",META);import_rows(Path(d)/"classroom.sqlite3",rows)
            self.assertEqual(c.get("/api/admin/catalog").status_code,403)
            self.assertEqual(c.get("/api/admin/catalog",headers=key,environ_overrides={"REMOTE_ADDR":"192.168.1.4"}).status_code,403)
            e=c.post("/api/admin/exam",headers=key,json={"matrix":{"TN:NB":1,"TLN:TH":1},"duration":45}).get_json()
            a=c.post("/api/join",json={"code":e["code"],"name":"Test","class":"10A"}).get_json()
            self.assertNotIn("solution",a["questions"][0])
            self.assertNotIn("answer",a["questions"][1])
            b=c.post("/api/submit",json={"token":a["token"],"answers":{rows[0]["id"]:1,rows[1]["id"]:"7"}}).get_json()
            self.assertEqual(b["score"],10)
            self.assertTrue(c.post("/api/submit",json={"token":a["token"],"answers":{}}).get_json()["already"])
            self.assertEqual(len(c.get("/api/admin/results",headers=key).get_json()),1)
            self.assertEqual(c.post("/api/admin/backup",headers=key,json={}).status_code,200)
            self.assertEqual(c.get("/members.json").status_code,404)
    def test_ds(self):
        q={"kind":"DS","options":[{"correct":x} for x in [True,False,True,False]]}
        self.assertEqual(grade(q,[True,False,False,False]),.5)
if __name__=="__main__":unittest.main()
