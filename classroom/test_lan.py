import json
from pathlib import Path
import tempfile
import unittest
from classroom_lan import verify, make_app

class LanTests(unittest.TestCase):
    def test_static_allowlist(self):
        with tempfile.TemporaryDirectory() as temp:
            p=Path(temp)
            for name in ("index.html","classroom.js","classroom.css",".nojekyll","build-report.json"):
                (p/name).write_text("test")
            (p/"assets").mkdir()
            (p/"lessons").mkdir()
            key="a"*24
            (p/"catalog.json").write_text(json.dumps([{"id":key,"count":1}]))
            q={"id":"x","kind":"TN","level":"NB","dang":"test","text":"1+1","solution":"2","options":[{"text":str(i),"correct":i==2} for i in range(4)],"answer":"","gradable":True}
            (p/"lessons"/(key+".json")).write_text(json.dumps([q]))
            self.assertEqual(verify(p),1)
            c=make_app(p).test_client()
            self.assertEqual(c.get("/").status_code,200)
            self.assertEqual(c.get("/lessons/"+key+".json").status_code,200)
            self.assertEqual(c.get("/members.json").status_code,404)
            self.assertEqual(c.get("/build-report.json").status_code,404)
            (p/"members.json").write_text("{}")
            with self.assertRaises(ValueError):verify(p)
