"""Serve only verified static export, never repository files or student accounts."""
import argparse
import ipaddress
import json
import os
from pathlib import Path
import queue
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from datetime import datetime

ROOT = Path(__file__).resolve().parent
HOME = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "LopHocThayMinh" / "Classroom"
SITE_NAMES = {"index.html","classroom.js","classroom.css",".nojekyll","catalog.json","build-report.json","lessons","assets"}
def lan_ip():
    try:
        with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1",80))
            return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"

def verify(site):
    site = Path(site).resolve()
    if {p.name for p in site.iterdir()} != SITE_NAMES:
        raise ValueError("Unexpected export contents")
    if any(p.is_symlink() for p in site.rglob("*")):
        raise ValueError("Symlink not allowed")
    catalog=json.loads((site/"catalog.json").read_text(encoding="utf-8"))
    total=0
    expected=set()
    for c in catalog:
        if not re.fullmatch("[a-f0-9]{24}",c["id"]):
            raise ValueError("Invalid lesson ID")
        name=c["id"]+".json"
        expected.add(name)
        rows=json.loads((site/"lessons"/name).read_text(encoding="utf-8"))
        if len(rows)!=c["count"]:
            raise ValueError("Question count mismatch")
        for q in rows:
            if set(q)!={"id","kind","level","dang","text","solution","options","answer","gradable"}:
                raise ValueError("Unexpected question fields")
            if q["gradable"] and q["kind"]=="TN" and (len(q["options"])!=4 or sum(o["correct"] for o in q["options"])!=1):
                raise ValueError("Invalid TN")
            if q["gradable"] and q["kind"]=="DS" and len(q["options"])!=4:
                raise ValueError("Invalid DS")
        total+=len(rows)
    if not total or expected!={p.name for p in (site/"lessons").iterdir()}:
        raise ValueError("Missing or unexpected lesson files")
    for p in (site/"assets").iterdir():
        if not p.is_file() or not re.fullmatch(r"[a-f0-9]{24}\.(svg|png|jpg|jpeg|webp|gif)",p.name):
            raise ValueError("Unexpected asset")
    return total

def make_app(site):
    from flask import Flask, abort, send_from_directory
    site=Path(site).resolve()
    verify(site)
    app=Flask(__name__,static_folder=None)
    @app.get("/")
    def index():
        return send_from_directory(site,"index.html")
    @app.get("/<path:name>")
    def assets(name):
        if name in {"index.html","classroom.js","classroom.css","catalog.json"} or re.fullmatch(r"lessons/[a-f0-9]{24}\.json",name) or re.fullmatch(r"assets/[a-f0-9]{24}\.(svg|png|jpg|jpeg|webp|gif)",name):
            return send_from_directory(site,name)
        abort(404)
    @app.after_request
    def headers(response):
        response.headers["X-Content-Type-Options"]="nosniff"
        response.headers["Referrer-Policy"]="no-referrer"
        return response
    return app

def gui():
    import tkinter as tk
    from tkinter import ttk,messagebox
    import segno
    HOME.mkdir(parents=True,exist_ok=True)
    root=tk.Tk()
    root.title("LỚP HỌC THẦY MINH — LAN")
    root.geometry("720x650")
    status=tk.StringVar(value="Chưa khởi động")
    ip=tk.StringVar(value=lan_ip())
    port=tk.StringVar(value="5000")
    address=tk.StringVar()
    state={"server":None,"build":None,"site":None}
    events=queue.Queue()
    tk.Label(root,text="LỚP HỌC THẦY MINH · LOCAL SERVER",font=("Segoe UI",19,"bold"),bg="#17365d",fg="white",pady=14).pack(fill="x")
    frame=ttk.Frame(root,padding=12);frame.pack(fill="both",expand=True)
    ttk.Label(frame,textvariable=status,font=("Segoe UI",12,"bold")).pack()
    line=ttk.Frame(frame);line.pack(pady=8)
    ttk.Label(line,text="IP Wi-Fi").pack(side="left")
    ttk.Entry(line,textvariable=ip,width=18).pack(side="left",padx=5)
    ttk.Label(line,text="Cổng").pack(side="left")
    ttk.Entry(line,textvariable=port,width=6).pack(side="left",padx=5)
    ttk.Entry(frame,textvariable=address,width=65,state="readonly").pack()
    qr=ttk.Label(frame);qr.pack(pady=4)
    log=tk.Text(frame,height=10,wrap="word");log.pack(fill="both",expand=True)
    def refresh():
        try:
            addr=str(ipaddress.IPv4Address(ip.get().strip()))
            p=int(port.get())
            if not 1024<=p<=65535: raise ValueError("Cổng 1024–65535")
            url=f"http://{addr}:{p}/"
            address.set(url)
            target=HOME/"qr.png"
            segno.make(url).save(str(target),scale=5)
            qr.image=tk.PhotoImage(file=str(target));qr.configure(image=qr.image)
            return p
        except Exception as e:
            messagebox.showerror("IP",str(e));return None
    def newest():
        for d in sorted(HOME.glob("site-*"),reverse=True):
            try:
                if (d/".verified").exists(): continue
                verify(d)
                return d
            except Exception: pass
        return None
    def build():
        if state["build"] and state["build"].is_alive(): return
        out=HOME/("site-"+datetime.now().strftime("%Y%m%d-%H%M%S-%f"))
        status.set("Đang chuyển LaTeX và TikZ...")
        def task():
            try:
                p=subprocess.Popen([sys.executable,"-u",str(ROOT/"scripts/build_classroom.py"),"--out",str(out)],cwd=ROOT,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding="utf-8",errors="replace",env={**os.environ,"PYTHONUTF8":"1"})
                for line in p.stdout: events.put(("log",line))
                if p.wait()!=0: raise RuntimeError("Chuyển đổi thất bại; xem nhật ký")
                n=verify(out)
                events.put(("done",(out,n)))
            except Exception as e: events.put(("error",str(e)))
        state["build"]=threading.Thread(target=task,daemon=True);state["build"].start()
    def start():
        if state["server"] and state["server"].poll() is None: return
        p=refresh()
        if not p:return
        site=state["site"] or newest()
        if not site:
            messagebox.showinfo("Ngân hàng","Bấm Chuyển LaTeX trước.");return
        try:
            verify(site)
            with socket.socket() as s:s.bind(("0.0.0.0",p))
            with (HOME/"server.log").open("a",encoding="utf-8") as f:
                state["server"]=subprocess.Popen([sys.executable,str(Path(__file__).resolve()),"--serve",str(site),"--port",str(p)],cwd=ROOT,stdout=f,stderr=subprocess.STDOUT)
            state["port"]=p
            status.set("Đang khởi động LAN...")
        except Exception as e:messagebox.showerror("LAN",str(e))
    def stop():
        p=state["server"]
        if p and p.poll() is None:
            p.terminate();p.wait(timeout=10)
        state["server"]=None;status.set("Đã dừng LAN")
    def poll():
        while not events.empty():
            kind,value=events.get()
            if kind=="log":
                log.insert("end",value);log.see("end")
            elif kind=="done":
                state["site"],n=value
                status.set(f"Đã kiểm tra cấu trúc {n} câu; có thể khởi động LAN")
            else:
                status.set(value);log.insert("end",value+"\n")
        p=state["server"]
        if p:
            if p.poll() is not None: status.set("Máy chủ lỗi; xem server.log");state["server"]=None
            else:
                try:
                    with urllib.request.urlopen(f"http://127.0.0.1:{state['port']}/",timeout=.25) as r:
                        if r.status==200: status.set("Đang chạy LAN — "+address.get())
                except Exception:pass
        root.after(1000,poll)
    buttons=ttk.Frame(frame);buttons.pack(pady=6)
    for i,(label,fn) in enumerate([("Chuyển LaTeX",build),("Khởi động LAN",start),("Dừng",stop),("Mở học sinh",lambda:webbrowser.open(address.get())),("Làm mới QR",refresh),("Thư mục HTML",lambda:os.startfile(str(state["site"] or newest() or HOME)))]):
        ttk.Button(buttons,text=label,command=fn).grid(row=i//3,column=i%3,padx=3,pady=3)
    ttk.Label(frame,text="Học sinh cùng Wi-Fi · Firewall chỉ cho mạng Private").pack()
    def close():
        if state["build"] and state["build"].is_alive():
            messagebox.showwarning("Chuyển đổi","Đang chuyển đổi; không đóng cửa sổ.");return
        stop();root.destroy()
    root.protocol("WM_DELETE_WINDOW",close)
    refresh();root.after(1000,poll);root.mainloop()

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--serve")
    p.add_argument("--port",type=int,default=5000)
    p.add_argument("--verify")
    a=p.parse_args()
    if a.verify: print("Verified",verify(a.verify),"questions")
    elif a.serve:
        from waitress import serve
        serve(make_app(a.serve),host="0.0.0.0",port=a.port,threads=12)
    else:gui()
