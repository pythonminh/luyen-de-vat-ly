"""Read source ZIP without extracting Windows-incompatible names. Never edit source."""
import hashlib
import json
import re
import zipfile
from pathlib import PurePosixPath

BEGIN=re.compile(r"\\begin\s*\{(ex|bt)\}")
END=re.compile(r"\\end\s*\{(ex|bt)\}")
MARK=re.compile(r"\\(choiceTF|choice|shortans|loigiai)\b")
DANG=re.compile(r"\\dang(?:bt)?\s*\{([^{}]+)\}")
LEVEL=re.compile(r"%\s*Mức(?: độ)?\s*:\s*(NB|TH|VDC|VD)\b",re.I)
COMMENT=re.compile(r"(?<!\\)%[^\n]*")
def arguments(s,start,limit=4):
    out=[]
    i=start
    while len(out)<limit:
        while i<len(s) and s[i].isspace(): i+=1
        if i<len(s) and s[i]=="[":
            end=s.find("]",i)
            if end<0:break
            i=end+1;continue
        if i==len(s) or s[i]!="{":break
        a=i+1;depth=1;i+=1
        while i<len(s) and depth:
            if s[i]=="\\" and i+1<len(s) and s[i+1] in "{}%":
                i+=2;continue
            if s[i]=="{":depth+=1
            elif s[i]=="}":depth-=1
            i+=1
        if depth:break
        out.append(s[a:i-1])
    return out

def parse(text,path,meta):
    rows=[];issues=[];previous=0
    # Mask comments without changing offsets; retain original text for difficulty metadata.
    active=COMMENT.sub(lambda m: " "*len(m.group()),text)
    for i,m in enumerate(BEGIN.finditer(active)):
        end=END.search(active,m.end())
        if not end or end.group(1)!=m.group(1):
            issues.append(f"{path}:{i+1}: unmatched environment");continue
        raw=text[m.end():end.start()]
        pre=text[previous:m.start()];previous=end.end()
        lv=LEVEL.findall(raw) or LEVEL.findall(pre)
        ds=DANG.findall(active[:m.start()])
        dang=ds[-1] if ds else "Chưa phân dạng"
        clean=COMMENT.sub("",raw)
        marks=list(MARK.finditer(clean))
        first=marks[0].start() if marks else len(clean)
        stem=clean[:first].strip()
        solution="";kind="TL";options=[];answer=""
        for mark in marks:
            cmd=mark.group(1)
            if cmd=="loigiai":
                a=arguments(clean,mark.end(),1);solution=a[0] if a else "";break
            if cmd in ("choice","choiceTF") and kind=="TL":
                kind="TN" if cmd=="choice" else "DS"
                for value in arguments(clean,mark.end()):
                    correct=bool(re.search(r"\\True\b",value))
                    options.append({"text":re.sub(r"\\True\b","",value).strip(),"correct":correct})
            elif cmd=="shortans" and kind=="TL":
                kind="TLN";a=arguments(clean,mark.end(),1);answer=a[0].strip() if a else ""
        valid=bool(stem) and ((kind=="TN" and len(options)==4 and sum(o["correct"] for o in options)==1) or (kind=="DS" and len(options)==4) or (kind=="TLN" and bool(answer)))
        if not valid and kind!="TL":issues.append(f"{path}:{i+1}: missing/invalid answer")
        rows.append({"id":hashlib.sha256((path+":"+str(i)).encode()).hexdigest()[:24],"path":path,"kind":kind,"level":lv[-1].upper() if lv else "Chưa xác định","dang":dang,"stem":stem,"options":options,"answer":answer,"solution":solution,"valid":valid,**meta})
    return rows,issues

def read_bank(source):
    rows=[];issues=[]
    with zipfile.ZipFile(source) as z:
        names=z.namelist()
        index=next((n for n in names if n.endswith("/bank_index.json") or n=="bank_index.json"),None)
        meta={}
        if index:
            for x in json.loads(z.read(index))["lessons"]:
                meta[x["path"]]={"subject":x.get("Mon",""),"grade":str(x.get("Lop","")),"chapter":x.get("Chuong",""),"lesson":x.get("BaiHoc","")}
        for n in names:
            parts=PurePosixPath(n).parts
            if "ngan-hang" not in parts or not n.lower().endswith(".tex") or "_lenh" in parts or parts[-1].lower() in ("lt.tex","pp.tex"):continue
            path="/".join(parts[parts.index("ngan-hang"):])
            if z.getinfo(n).file_size>10_000_000:
                issues.append(path+": file too large");continue
            p=path.split("/")
            info=meta.get(path,{"subject":p[1] if len(p)>1 else "","grade":p[2].replace("Lớp ","") if len(p)>2 else "","chapter":p[3] if len(p)>3 else "","lesson":p[4] if len(p)>4 else ""})
            q,e=parse(z.read(n).decode("utf-8-sig",errors="replace"),path,info);rows.extend(q);issues.extend(e)
    return rows,issues
