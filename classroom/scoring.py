from decimal import Decimal,InvalidOperation
import random

def choose(rows,filters,matrix):
    pool=[q for q in rows if q["valid"] and all(not v or q.get(k)==v for k,v in filters.items())]
    selected=[]
    for kind in ("TN","DS","TLN"):
        for level in ("NB","TH","VD","VDC","Chưa xác định"):
            n=matrix.get(kind+":"+level,0)
            if type(n) is not int or not 0<=n<=100:raise ValueError("Số câu không hợp lệ")
            candidates=[q for q in pool if q["kind"]==kind and q["level"]==level]
            if n>len(candidates):raise ValueError(f"{kind} {level}: cần {n}, chỉ có {len(candidates)}")
            selected.extend(random.sample(candidates,n))
    if not 1<=len(selected)<=100:raise ValueError("Chọn từ 1 đến 100 câu")
    return selected

def numeric(s):
    return Decimal(str(s).strip().strip("$").replace("{,}",".").replace(",",".").replace(r"\,", "").replace(" ",""))
def grade(q,a):
    if q["kind"]=="TN":
        return float(type(a) is int and 0<=a<len(q["options"]) and q["options"][a]["correct"])
    if q["kind"]=="DS":
        a=a if isinstance(a,list) else []
        n=sum(i<len(a) and type(a[i]) is bool and a[i]==o["correct"] for i,o in enumerate(q["options"]))
        return [0,.1,.25,.5,1][n]
    if not isinstance(a,str) or not a.strip():return 0.
    try:
        x,y=numeric(a),numeric(q["answer"])
        if x.is_finite() and y.is_finite():return float(abs(x-y)<Decimal("0.000000001"))
    except (InvalidOperation,ValueError):pass
    return float(a.strip()==q["answer"].strip())

def total(questions,answers):
    return round(10*sum(grade(q,answers.get(q["id"])) for q in questions)/len(questions),2)

def student_question(q):
    return {k:q[k] for k in ("id","kind","level","dang","stem")} | {"options":[o["text"] for o in q["options"]]}
