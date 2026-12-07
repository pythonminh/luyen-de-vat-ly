import json
from pathlib import Path
import tempfile
import unittest
import zipfile
from classroom.bank import parse,read_bank
from classroom.db import init,import_rows,connect,backup
from classroom.scoring import choose,grade,total,student_question
from classroom.media import prepare

META={"subject":"Toán","grade":"10","chapter":"C","lesson":"B"}
TEX=r"""% \begin{ex} fake \choice{1}{2}{3}{4}\end{ex}
% Mức: NB
\dangbt{Test}
\begin{ex}Tính $1+1$.\choice{1}{\True 2}{3}{4}\loigiai{$1+1=2$}\end{ex}
\begin{ex}% Mức: VD
Đúng sai?\choiceTF[t]{\True a}{b}{\True c}{d}\loigiai{Giải}\end{ex}
\begin{bt}% Mức: TH
Tính $3+4$.\shortans{7}\loigiai{7}\end{bt}
"""
class CoreTests(unittest.TestCase):
    def test_zip_and_parser(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"bank.zip"
            with zipfile.ZipFile(p,"w") as z:z.writestr("repo/ngan-hang/Toán/Lớp 10/Chương: 1/Bài: 1/de.tex",TEX)
            before=p.read_bytes()
            rows,issues=read_bank(p)
            self.assertEqual(p.read_bytes(),before)
            self.assertEqual(len(rows),3)
            self.assertFalse(issues)
            self.assertTrue(all(q["valid"] for q in rows))
            self.assertEqual([q["level"] for q in rows],["NB","VD","TH"])
            self.assertEqual(rows[0]["options"][1]["text"],"2")
    def test_matrix_and_grade(self):
        rows,_=parse(TEX,"test.tex",META)
        picked=choose(rows,{"subject":"Toán"},{"TN:NB":1,"DS:VD":1,"TLN:TH":1})
        self.assertEqual(len({q["id"] for q in picked}),3)
        answers={rows[0]["id"]:1,rows[1]["id"]:[True,False,True,False],rows[2]["id"]:"7,0"}
        self.assertEqual(total(picked,answers),10)
        self.assertEqual(grade(rows[1],[True,False,False,False]),.5)
        with self.assertRaises(ValueError):choose(rows,{}, {"TN:NB":2})
        self.assertNotIn("answer",student_question(rows[0]))
        self.assertNotIn("solution",student_question(rows[0]))
        self.assertIsInstance(student_question(rows[0])["options"][0],str)
    def test_sqlite_backup(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/"db.sqlite3";b=Path(d)/"backup.sqlite3"
            rows,_=parse(TEX,"test.tex",META)
            init(p);import_rows(p,rows);import_rows(p,rows)
            backup(p,b)
            with connect(b) as c:
                self.assertEqual(c.execute("SELECT count(*) FROM questions").fetchone()[0],3)
            with self.assertRaises(ValueError):backup(p,b)
    def test_missing_figure_not_gradable(self):
        from unittest.mock import patch
        rows,_=parse(TEX,"test.tex",META)
        rows[0]["stem"]+=r"\begin{tikzpicture}\draw (0,0)--(1,1);\end{tikzpicture}"
        with tempfile.TemporaryDirectory() as d,patch("classroom.media.render",return_value=None):
            self.assertEqual(prepare(rows,d),1)
        self.assertFalse(rows[0]["valid"])
if __name__=="__main__":unittest.main()
