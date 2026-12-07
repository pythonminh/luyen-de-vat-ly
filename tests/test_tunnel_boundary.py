import tempfile
import unittest
from classroom.server import create_app
from classroom.tunnel import URL_RE

class TunnelBoundaryTests(unittest.TestCase):
    def test_public_boundary_even_from_loopback(self):
        with tempfile.TemporaryDirectory() as d:
            private=create_app(d)
            public=create_app(d,student_only=True)
            c=public.test_client()
            headers={"X-Admin-Key":public.config["ADMIN_KEY"],"X-Forwarded-For":"127.0.0.1"}
            for path in ["/teacher","/static/teacher.js","/api/admin/catalog","/api/admin/results","/api/admin/results.csv","/members.json"]:
                self.assertEqual(c.get(path,headers=headers).status_code,404,path)
            for path in ["/api/admin/import","/api/admin/exam","/api/admin/backup","/api/admin/gemini"]:
                self.assertEqual(c.post(path,headers=headers,json={}).status_code,404,path)
            self.assertEqual(c.get("/health").status_code,200)
            self.assertEqual(c.get("/").status_code,200)
            self.assertEqual(private.test_client().get("/api/admin/catalog",headers={"X-Admin-Key":private.config["ADMIN_KEY"]}).status_code,200)
    def test_url(self):
        self.assertEqual(URL_RE.search(" | https://abc-def.trycloudflare.com |").group(),"https://abc-def.trycloudflare.com")
        self.assertIsNone(URL_RE.search("https://other.example"))
