import json
from pathlib import Path
import unittest

class ExportTests(unittest.TestCase):
    def test_public_output(self):
        p=Path("_classroom_site")
        catalog=json.loads((p/"catalog.json").read_text(encoding="utf-8"))
        self.assertTrue(catalog)
        count=0
        for lesson in catalog:
            rows=json.loads((p/"lessons"/(lesson["id"]+".json")).read_text(encoding="utf-8"))
            self.assertEqual(len(rows),lesson["count"])
            for q in rows:
                self.assertNotIn("raw",q)
                self.assertNotIn("members",q)
                if q["gradable"] and q["kind"]=="TN":
                    self.assertEqual(sum(o["correct"] for o in q["options"]),1)
                if q["gradable"] and q["kind"]=="DS":
                    self.assertEqual(len(q["options"]),4)
            count+=len(rows)
        self.assertGreater(count,0)
        self.assertFalse(list(p.rglob("members.json")))
        self.assertFalse(list(p.rglob("lesson_access.json")))
        self.assertEqual({x.name for x in p.iterdir()},{"index.html","classroom.js","classroom.css",".nojekyll","catalog.json","build-report.json","lessons","assets"})
