"""LHM Video Studio V87 — local Windows renderer. No AI-generated code is executed."""
import asyncio, base64, json, math, os, re, subprocess, tempfile, threading, time, urllib.request, urllib.error, uuid
from pathlib import Path
import tkinter as tk
from tkinter import ttk, filedialog, messagebox, scrolledtext
from PIL import Image, ImageDraw, ImageFont
import matplotlib
matplotlib.use("Agg")
from matplotlib.mathtext import math_to_image
from io import BytesIO
import imageio_ffmpeg
import edge_tts

W,H=1280,720
BG="#101d2b"; PANEL="#192b3b"; WHITE="#f5f7fa"; BLUE="#8dd9ff"; GOLD="#ffd77e"; GREEN="#8ce8b4"
BRAND="Lớp học thầy Minh • Zalo: 0946 1111 07"
HOME=Path.home()/"LHM_Video_Studio"
HOME.mkdir(exist_ok=True)
FF=imageio_ffmpeg.get_ffmpeg_exe()
WIN=0x08000000 if os.name=="nt" else 0

def run(args):
    p=subprocess.run([str(a) for a in args],capture_output=True,text=True,encoding="utf-8",errors="replace",creationflags=WIN)
    if p.returncode: raise RuntimeError(p.stderr[-3500:] or str(args[0]))
    return p.stderr

def font(size,bold=False):
    names=["segoeuib.ttf","arialbd.ttf"] if bold else ["segoeui.ttf","arial.ttf"]
    for name in names:
        p=Path(os.environ.get("WINDIR","C:/Windows"))/"Fonts"/name
        if p.exists(): return ImageFont.truetype(str(p),size)
    return ImageFont.truetype("DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf",size)

def wrap(draw,text,f,width):
    lines=[]
    for paragraph in str(text).splitlines():
        line=""
        for word in paragraph.split():
            trial=(line+" "+word).strip()
            if draw.textlength(trial,font=f)<=width: line=trial
            else:
                if line: lines.append(line)
                if draw.textlength(word,font=f)>width: raise ValueError("Từ/công thức quá dài: "+word[:50])
                line=word
        if line: lines.append(line)
    return lines

def fittext(draw,text,x,y,width,bottom,size=30,color=WHITE,bold=False):
    f=font(size,bold)
    for line in wrap(draw,text,f,width):
        if y+size+9>bottom: raise ValueError("Nội dung tràn khung; hãy tách cảnh trong JSON: "+str(text)[:90])
        draw.text((x,y),line,font=f,fill=color)
        y+=size+9
    return y

def formula_image(s,maxw,maxh):
    # MathText renders a safe subset of LaTeX, without running AI-supplied commands.
    b=BytesIO()
    try:
        math_to_image("$"+s.strip().strip("$")+"$",b,prop=matplotlib.font_manager.FontProperties(size=28),dpi=135,format="png",color=BLUE)
    except Exception as e:
        raise ValueError("Công thức không được hỗ trợ: "+s+" — "+str(e)) from e
    b.seek(0); im=Image.open(b).convert("RGBA")
    im.thumbnail((maxw,maxh),Image.Resampling.LANCZOS)
    if im.height<14: raise ValueError("Công thức quá dài, cần chia dòng: "+s)
    return im

def diagram(im,d):
    draw=ImageDraw.Draw(im)
    x,y,w,h=815,125,425,493
    if not isinstance(d,dict): d={}
    typ=d.get("type","notes")
    y=fittext(draw,d.get("title","Dữ kiện / phương pháp"),x+18,y+12,w-36,y+80,24,GOLD,True)+18
    if typ=="graph":
        pts=d.get("points",[])
        if len(pts)<2: raise ValueError("Đồ thị phải có ít nhất hai điểm chính xác.")
        if len(pts)>40: raise ValueError("Quá nhiều điểm đồ thị.")
        vals=[(float(p[0]),float(p[1])) for p in pts]
        if not all(math.isfinite(a) and math.isfinite(b) for a,b in vals): raise ValueError("Tọa độ không hợp lệ.")
        xl,xh=min(a for a,b in vals),max(a for a,b in vals); yl,yh=min(b for a,b in vals),max(b for a,b in vals)
        if xl==xh: xl-=1; xh+=1
        if yl==yh: yl-=1; yh+=1
        left,right,top,bottom=x+74,x+w-32,y+45,505
        if top>=bottom: raise ValueError("Tiêu đề đồ thị quá dài.")
        def coord(p): return (left+(p[0]-xl)/(xh-xl)*(right-left),bottom-(p[1]-yl)/(yh-yl)*(bottom-top))
        draw.line((left,top,left,bottom,right,bottom),fill=WHITE,width=2)
        for i in range(5):
            a=xl+(xh-xl)*i/4; b=yl+(yh-yl)*i/4
            xx=left+(right-left)*i/4; yy=bottom-(bottom-top)*i/4
            draw.line((xx,bottom,xx,top),fill="#30485b",width=1)
            draw.line((left,yy,right,yy),fill="#30485b",width=1)
            draw.text((xx,bottom+5),f"{a:.3g}",font=font(15),fill=WHITE,anchor="mt")
            draw.text((left-7,yy),f"{b:.3g}",font=font(15),fill=WHITE,anchor="rm")
        xy=[coord(p) for p in vals]
        draw.line(xy,fill=BLUE,width=4)
        for xx,yy in xy: draw.ellipse((xx-4,yy-4,xx+4,yy+4),fill=GOLD)
        fittext(draw,d.get("y_label","y"),left,top-30,right-left,top,17)
        fittext(draw,d.get("x_label","x"),left,bottom+33,right-left,590,17)
        fittext(draw,d.get("note","Đồ thị dựng từ dữ liệu đã cung cấp"),x+18,585,w-36,620,16,GOLD)
    else:
        nodes=d.get("items",[])
        if not isinstance(nodes,list): raise ValueError("diagram.items phải là danh sách.")
        for i,item in enumerate(nodes):
            if i>=5: raise ValueError("Tối đa 5 khối sơ đồ mỗi cảnh.")
            draw.rounded_rectangle((x+19,y,x+w-19,y+61),radius=10,outline="#59768a",width=2)
            fittext(draw,item,x+30,y+7,w-60,y+61,21,WHITE)
            y+=61
            if i<len(nodes)-1:
                draw.line((x+w/2,y,x+w/2,y+13),fill=BLUE,width=2)
                draw.polygon([(x+w/2-5,y+8),(x+w/2+5,y+8),(x+w/2,y+15)],fill=BLUE)
                y+=17
            if y>605: raise ValueError("Sơ đồ quá dài; hãy tách cảnh.")

def frame(scene,path,title,qid,answer="",kind="",source_image=None):
    im=Image.new("RGB",(W,H),BG); draw=ImageDraw.Draw(im)
    draw.rectangle((0,0,W,77),fill="#0b1724")
    fittext(draw,BRAND,34,14,780,52,23,WHITE,True)
    fittext(draw,str(title)+" | "+str(qid),34,47,1180,76,18,BLUE)
    draw.rounded_rectangle((25,92,795,630),radius=14,fill=PANEL)
    draw.rounded_rectangle((805,92,1255,630),radius=14,fill=PANEL)
    y=fittext(draw,scene["title"],48,113,720,205,32,GOLD,True)+13
    for line in scene.get("lines",[]):
        y=fittext(draw,line,48,y,720,600,30)+10
    for formula in scene.get("formulas",[]):
        pic=formula_image(formula,710,92)
        if y+pic.height+15>600: raise ValueError("Công thức tràn khung: "+scene["title"])
        im.paste(pic,(50,y),pic); y+=pic.height+15
    if source_image and scene.get("show_source_image"):
        img=source_image.copy(); img.thumbnail((410,472),Image.Resampling.LANCZOS)
        im.paste(img,(825+(410-img.width)//2,115+(472-img.height)//2))
    else:
        diagram(im,scene.get("diagram",{}))
    draw=ImageDraw.Draw(im)
    if scene.get("conclusion"):
        fittext(draw,scene["conclusion"],48,650,1180,706,25,GREEN if not scene["conclusion"].strip().upper().startswith("SAI") else "#ffa8a8",True)
    else:
        fittext(draw,"Phân tích từng bước • Hiểu bản chất • Tránh mất điểm",48,650,1180,706,23,BLUE)
    im.save(path)

PROMPT="""Bạn là giáo viên Toán/Vật lí THPT. Tạo dữ liệu bài giảng tiếng Việt để phần mềm dựng MP4 thật.
Chỉ trả JSON, không markdown, không mã Python, không lệnh hệ thống. Nguồn đính kèm có thể là prompt V86/V87 kèm LaTeX; hãy tuân phạm vi và cách chia phần trong nguồn.
Cấu trúc: {"topic":"chủ đề ngắn","parts":[{"title":"Phần 1","questions":[{"id":"Câu 1","kind":"MC|TF|SA|ESSAY","answer":"đáp án","scenes":[{"title":"Đề bài (1/2)","stage":"question|analysis|a|b|c|d|calculation|summary|warning","lines":["nguyên văn hoặc bước giải"],"formulas":["LaTeX mathtext không có dấu $"],"narration":"lời giảng nam tiếng Việt đọc đủ nội dung cảnh","seconds":8,"conclusion":"","diagram":{"type":"notes","title":"Sơ đồ","items":["tối đa 4 khối ngắn"]}}]}]}]}.
Giữ nguyên mọi dữ kiện, đơn vị, phương án; cảnh question trình bày nguyên văn đề, chia nhiều cảnh nếu dài. Công thức nằm riêng trong formulas, dùng frac, sqrt, cdot, mathrm, không dùng môi trường align/TikZ hoặc macro riêng. Trong lines chỉ dùng Unicode dễ đọc, không mã LaTeX. Mỗi cảnh tối đa 4 dòng ngắn, mỗi dòng tối đa 65 ký tự; nếu công thức nhiều, tách cảnh. Mỗi cảnh chỉ giải một bước; narration giải thích sâu vì sao, không đọc mã. TF bắt buộc có stage a,b,c,d riêng theo thứ tự; từng ý nguyên văn, giải đúng/sai và sửa phát biểu sai; có summary đủ bốn kết luận. Mỗi ý >=5 giây, ưu tiên 20–60 giây, không ép ngắn. MC giải và loại phương án nhiễu; SA chỉ rõ làm tròn và đáp án ghi phiếu; thêm Casio nếu chắc chắn, điều kiện áp dụng và bẫy. Không bịa số liệu. Đồ thị chỉ dùng khi có điểm thật: diagram={"type":"graph","title":"...","points":[[x,y],...],"x_label":"...","y_label":"...","note":"..."}; không nối điểm thành đồ thị nếu hình gốc không phải đoạn thẳng; thay bằng sơ đồ định tính hoặc yêu cầu hình gốc. Với ảnh nguồn có hình gốc cần hiển thị, đặt show_source_image=true nếu nguồn là một ảnh của câu duy nhất. Với PDF nhiều câu, không giả định ảnh đã được trích; cảnh báo cần giáo viên kiểm tra đồ thị. Không thêm lời quảng cáo trong câu; bộ dựng tự thêm outro mỗi phần. Trả JSON hợp lệ."""
def gemini(source,attachment,key,model):
    if not re.fullmatch(r"[A-Za-z0-9._-]+",model): raise ValueError("Tên model không hợp lệ.")
    parts=[{"text":PROMPT+"\n\nNGUỒN BÀI GIẢNG:\n"+source}]
    if attachment:
        p=Path(attachment); raw=p.read_bytes()
        if len(raw)>15*1024*1024: raise ValueError("Tệp đính kèm tối đa 15 MB trong bản này.")
        mime={".pdf":"application/pdf",".png":"image/png",".jpg":"image/jpeg",".jpeg":"image/jpeg"}[p.suffix.lower()]
        parts.append({"inline_data":{"mime_type":mime,"data":base64.b64encode(raw).decode("ascii")}})
    body={"contents":[{"parts":parts}],"generationConfig":{"responseMimeType":"application/json","temperature":0.2}}
    url="https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent"
    req=urllib.request.Request(url,data=json.dumps(body).encode(),headers={"Content-Type":"application/json","x-goog-api-key":key},method="POST")
    try:
        with urllib.request.urlopen(req,timeout=240) as res: obj=json.load(res)
    except urllib.error.HTTPError as e:
        msg=e.read().decode(errors="replace")
        raise RuntimeError("Gemini HTTP "+str(e.code)+": "+msg[:900]) from None
    c=obj.get("candidates",[])
    if not c: raise RuntimeError("Gemini không trả nội dung.")
    if c[0].get("finishReason") not in (None,"STOP"): raise RuntimeError("Gemini chưa hoàn tất: "+str(c[0].get("finishReason"))+". Hãy chia ít câu hơn.")
    raw="".join(x.get("text","") for x in c[0].get("content",{}).get("parts",[]))
    return json.loads(raw)

def validate(data):
    if not isinstance(data,dict) or not isinstance(data.get("parts"),list) or not data["parts"]: raise ValueError("Thiếu parts.")
    for p in data["parts"]:
        if not p.get("questions"): raise ValueError("Phần không có câu hỏi.")
        for q in p["questions"]:
            if q.get("kind") not in ("MC","TF","SA","ESSAY") or not q.get("id") or not q.get("answer") or not q.get("scenes"): raise ValueError("Thiếu loại, mã, đáp án hoặc cảnh của câu.")
            ss=q["scenes"]; stages=[s.get("stage") for s in ss]
            if "question" not in stages or "summary" not in stages or "warning" not in stages: raise ValueError(q["id"]+": thiếu đề, tổng kết hoặc lưu ý.")
            if q["kind"]=="TF":
                pos=[]
                for k in "abcd":
                    if k not in stages: raise ValueError(q["id"]+": thiếu ý "+k)
                    pos.append(stages.index(k))
                if pos!=sorted(pos): raise ValueError(q["id"]+": thứ tự ý Đ/S sai.")
            for s in ss:
                if not s.get("title") or not s.get("narration"): raise ValueError("Cảnh thiếu tiêu đề hoặc lời đọc.")
                if not isinstance(s.get("lines",[]),list) or not isinstance(s.get("formulas",[]),list): raise ValueError("lines/formulas phải là danh sách.")
                sec=float(s.get("seconds",5))
                if not math.isfinite(sec) or sec<0 or sec>600: raise ValueError("Thời lượng cảnh không hợp lệ.")
    return data

def make_video(data,folder,voice,source_image,log):
    validate(data)
    folder=Path(folder); folder.mkdir(parents=True,exist_ok=True)
    session=folder/("LHM_"+time.strftime("%Y%m%d_%H%M%S")+"_"+uuid.uuid4().hex[:5]); session.mkdir()
    (session/"lesson.json").write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding="utf-8")
    # Preflight ALL frames before spending time generating audio.
    jobs=[]
    for pi,p in enumerate(data["parts"],1):
        work=session/f"part_{pi:02d}"; work.mkdir()
        scenes=[]
        for q in p["questions"]:
            for s in q["scenes"]: scenes.append((q["id"],s))
        # Summary in short pages avoids overflow on a long exam.
        for start in range(0,len(p["questions"]),5):
            chunk=p["questions"][start:start+5]
            scenes.append(("Tổng kết",{"title":"Bảng đáp án","lines":[q["id"]+": "+q["answer"] for q in chunk],"narration":"Tổng kết đáp án. "+". ".join(q["id"]+": "+q["answer"] for q in chunk),"seconds":8,"diagram":{"title":"Ghi nhớ","items":["Kiểm tra lại đáp án","Ôn công thức trọng tâm"]}}))
        scenes.append(("Lớp học thầy Minh",{"title":"HỌC HIỂU BẢN CHẤT","lines":["Luyện tập thành thạo – Tự tin thi tốt","Bồi dưỡng Toán và Vật lí THPT","Ôn thi học kỳ và tốt nghiệp THPT","Zalo: 0946 1111 07"],"narration":"Các em hãy luyện tập thường xuyên cùng lớp học thầy Minh. Học sinh và phụ huynh có thể liên hệ Zalo không chín bốn sáu, một một một một, không bảy.","seconds":12,"diagram":{"title":"Lớp học thầy Minh","items":["Học hiểu","Luyện tập","Thi tốt"]}}))
        for i,(qid,s) in enumerate(scenes,1):
            frame(s,work/f"{i:04d}.png",data.get("topic","Bài giảng"),qid,source_image=source_image)
        jobs.append((pi,work,scenes))
    outputs=[]
    for pi,work,scenes in jobs:
        clips=[]
        for i,(qid,s) in enumerate(scenes,1):
            log(f"Phần {pi} — cảnh {i}/{len(scenes)}: {qid} / {s['title']}")
            stem=f"{i:04d}"; audio=work/(stem+".mp3"); clip=work/(stem+".mp4")
            async def speak():
                await edge_tts.Communicate(s["narration"],voice,rate="-8%").save(str(audio))
            asyncio.run(speak())
            meta=run([FF,"-hide_banner","-i",audio,"-f","null","-"])
            m=re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)",meta)
            if not m: raise RuntimeError("Không đo được thời lượng âm thanh.")
            a,b,c=map(float,m.groups()); duration=max(5,float(s.get("seconds",5)),3600*a+60*b+c+0.8)
            duration=math.ceil(duration*30)/30
            run([FF,"-y","-hide_banner","-loglevel","error","-loop","1","-framerate","30","-i",work/(stem+".png"),"-i",audio,"-map","0:v:0","-map","1:a:0","-af","apad","-t",str(duration),"-c:v","libx264","-preset","fast","-crf","20","-pix_fmt","yuv420p","-r","30","-c:a","aac","-ar","48000","-ac","2","-b:a","128k",clip])
            clips.append(clip.name)
        concat=work/"concat.txt"; concat.write_text("".join("file '"+name+"'\n" for name in clips),encoding="ascii")
        out=session/f"LHM_Phan_{pi:02d}.mp4"
        run([FF,"-y","-hide_banner","-loglevel","error","-f","concat","-safe","1","-i",concat,"-c","copy","-movflags","+faststart",out])
        if not out.is_file() or out.stat().st_size<1000: raise RuntimeError("MP4 chưa được tạo.")
        # Decode the produced file to check both streams.
        run([FF,"-v","error","-xerror","-i",out,"-map","0:v:0","-map","0:a:0","-f","null","-"])
        outputs.append(out)
    return outputs

class App:
    def __init__(self,root):
        self.r=root; root.title("LHM Video Studio V87 — Xuất MP4 thật"); root.geometry("1050x820"); root.minsize(820,660)
        self.attachment=None; self.busy=False
        top=ttk.Frame(root,padding=12); top.pack(fill="x")
        ttk.Label(top,text="LHM VIDEO STUDIO V87",font=("Segoe UI",20,"bold")).pack(anchor="w")
        ttk.Label(top,text=BRAND+" | HD 720p30 • H.264/AAC").pack(anchor="w")
        settings=ttk.Frame(root,padding=(12,0)); settings.pack(fill="x")
        self.key=tk.StringVar(value=os.environ.get("GEMINI_API_KEY","")); self.model=tk.StringVar(value="gemini-2.5-flash"); self.voice=tk.StringVar(value="vi-VN-NamMinhNeural")
        for label,var,mask in [("Gemini key",self.key,"*"),("Model",self.model,""),("Giọng TTS",self.voice,"")]:
            row=ttk.Frame(settings); row.pack(fill="x",pady=2); ttk.Label(row,text=label,width=15).pack(side="left"); ttk.Entry(row,textvariable=var,show=mask).pack(side="left",fill="x",expand=True)
        controls=ttk.Frame(root,padding=12); controls.pack(fill="x")
        self.filelabel=tk.StringVar(value="Chưa đính kèm")
        ttk.Button(controls,text="Mở TXT / TEX / PDF / ảnh",command=self.open_source).pack(side="left")
        ttk.Button(controls,text="Bỏ đính kèm",command=self.clear_source).pack(side="left",padx=4)
        ttk.Label(controls,textvariable=self.filelabel).pack(side="left")
        tabs=ttk.Notebook(root); tabs.pack(fill="both",expand=True,padx=12)
        f1=ttk.Frame(tabs); f2=ttk.Frame(tabs); tabs.add(f1,text="1. Đề / lệnh V86–V87"); tabs.add(f2,text="2. Duyệt dữ liệu JSON")
        self.source=scrolledtext.ScrolledText(f1,wrap="word",font=("Segoe UI",11)); self.source.pack(fill="both",expand=True)
        self.editor=scrolledtext.ScrolledText(f2,wrap="word",font=("Consolas",10)); self.editor.pack(fill="both",expand=True)
        self.tabs=tabs; self.edit_tab=f2
        self.status=tk.StringVar(value="Dán lệnh và đề từ website. Chọn phân tích hoặc dựng ngay.")
        ttk.Label(root,textvariable=self.status,wraplength=990,padding=12).pack(fill="x")
        bar=ttk.Frame(root,padding=12); bar.pack(fill="x")
        self.buttons=[]
        for text,fn in [("Phân tích bằng Gemini",lambda:self.start(False,True)),("Duyệt xong • Xuất MP4",lambda:self.start(True,False)),("Tạo MP4 ngay",lambda:self.start(True,True)),("Mở JSON",self.open_json),("Lưu JSON",self.save_json),("Mở thư mục video",self.open_output)]:
            b=ttk.Button(bar,text=text,command=fn); b.pack(side="left",padx=3); self.buttons.append(b)
        self.lastfolder=HOME
    def open_source(self):
        p=filedialog.askopenfilename(filetypes=[("Nguồn bài giảng","*.txt *.tex *.pdf *.png *.jpg *.jpeg"),("Tất cả","*.*")])
        if not p:return
        if Path(p).suffix.lower() in (".txt",".tex"):
            self.source.delete("1.0","end"); self.source.insert("1.0",Path(p).read_text(encoding="utf-8-sig")); self.clear_source()
        else: self.attachment=p; self.filelabel.set(Path(p).name)
    def clear_source(self): self.attachment=None; self.filelabel.set("Chưa đính kèm")
    def open_json(self):
        p=filedialog.askopenfilename(filetypes=[("JSON","*.json")])
        if p: self.editor.delete("1.0","end"); self.editor.insert("1.0",Path(p).read_text(encoding="utf-8-sig")); self.tabs.select(self.edit_tab)
    def save_json(self):
        p=filedialog.asksaveasfilename(defaultextension=".json",filetypes=[("JSON","*.json")])
        if p: Path(p).write_text(self.editor.get("1.0","end"),encoding="utf-8")
    def open_output(self):
        if os.name=="nt": os.startfile(self.lastfolder)
        else: subprocess.Popen(["xdg-open",str(self.lastfolder)])
    def log(self,s): self.r.after(0,lambda:self.status.set(s))
    def finish(self,error=None,outputs=None):
        self.busy=False
        for b in self.buttons: b.configure(state="normal")
        if error: self.status.set("Lỗi: "+str(error)); messagebox.showerror("Không hoàn tất",str(error))
        elif outputs:
            self.lastfolder=outputs[0].parent; self.status.set("Đã kiểm tra và xuất "+str(len(outputs))+" video MP4: "+str(self.lastfolder)); messagebox.showinfo("Hoàn tất","\n".join(map(str,outputs)))
        else: self.status.set("Đã tạo dữ liệu. Kiểm tra đề, đáp án, đồ thị trước khi xuất MP4.")
    def start(self,render,analyze):
        if self.busy:return
        source=self.source.get("1.0","end").strip(); raw=self.editor.get("1.0","end").strip()
        key=self.key.get().strip(); model=self.model.get().strip(); voice=self.voice.get().strip(); attachment=self.attachment
        if analyze and (not key or not (source or attachment)): messagebox.showwarning("Thiếu dữ liệu","Nhập Gemini key và đề bài/đính kèm."); return
        if not analyze and not raw: messagebox.showwarning("Thiếu dữ liệu","Phân tích hoặc mở JSON trước."); return
        if render and analyze and not messagebox.askyesno("Dựng ngay","AI có thể sai kiến thức/đồ thị. Tiếp tục dựng tự động mà chưa duyệt JSON?"): return
        self.busy=True
        for b in self.buttons: b.configure(state="disabled")
        self.status.set("Đang xử lý…")
        def worker():
            try:
                if analyze:
                    self.log("Gemini đang phân tích đề và phân cảnh…")
                    data=validate(gemini(source,attachment,key,model))
                    def put():
                        self.editor.delete("1.0","end"); self.editor.insert("1.0",json.dumps(data,ensure_ascii=False,indent=2)); self.tabs.select(self.edit_tab)
                    self.r.after(0,put)
                else: data=validate(json.loads(raw))
                outs=None
                if render:
                    img=None
                    if attachment and Path(attachment).suffix.lower() in (".png",".jpg",".jpeg"):
                        img=Image.open(attachment).convert("RGB")
                    self.log("Kiểm tra khung hình và dựng âm thanh…")
                    outs=make_video(data,HOME,voice,img,self.log)
                self.r.after(0,lambda:self.finish(outputs=outs))
            except Exception as e:
                msg=str(e); self.r.after(0,lambda:self.finish(error=msg))
        threading.Thread(target=worker,daemon=True).start()

if __name__=="__main__":
    root=tk.Tk(); App(root); root.mainloop()
