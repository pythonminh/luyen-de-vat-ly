"""Explicitly started temporary Cloudflare Quick Tunnel. No account/token required."""
import os
from pathlib import Path
import re
import shutil
import subprocess
import threading
import urllib.request
import json
import time

URL_RE = re.compile(r"https://[a-z0-9][a-z0-9-]*\.trycloudflare\.com\b",re.I)

def executable():
    found=shutil.which("cloudflared")
    if found:return found
    for base in (os.environ.get("ProgramFiles"),os.environ.get("ProgramFiles(x86)"),os.environ.get("LOCALAPPDATA")):
        if not base:continue
        for suffix in ("cloudflared/cloudflared.exe","Microsoft/WinGet/Links/cloudflared.exe"):
            p=Path(base)/suffix
            if p.is_file():return str(p)
    return None

class Tunnel:
    def __init__(self,events):
        self.events=events
        self.proc=None
        self.stopped=threading.Event()
    def start(self,port):
        exe=executable()
        if not exe:raise RuntimeError("Chưa cài cloudflared. Bấm Cài Cloudflare để xem hướng dẫn.")
        self.proc=subprocess.Popen([exe,"tunnel","--url",f"http://127.0.0.1:{port}","--no-autoupdate"],stdout=subprocess.PIPE,stderr=subprocess.STDOUT,text=True,encoding="utf-8",errors="replace",creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        threading.Thread(target=self.read,daemon=True).start()
    def read(self):
        url=None
        try:
            for line in self.proc.stdout:
                if self.stopped.is_set():break
                self.events.put((self,"log",line.rstrip()))
                match=URL_RE.search(line)
                if match and url is None:
                    url=match.group()
                    threading.Thread(target=self.probe,args=(url,),daemon=True).start()
        finally:
            self.proc.wait()
            self.events.put((self,"exit",self.proc.returncode))
    def probe(self,url):
        for _ in range(20):
            if self.stopped.is_set() or self.proc.poll() is not None:return
            try:
                with urllib.request.urlopen(url+"/health",timeout=5) as r:
                    if r.status==200 and json.load(r).get("ok") is True:
                        self.events.put((self,"ready",url));return
            except Exception:pass
            self.stopped.wait(2)
        if not self.stopped.is_set():self.events.put((self,"error","Không xác nhận được kết nối HTTPS. Dừng rồi thử lại."))
    def stop(self):
        self.stopped.set()
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            try:self.proc.wait(timeout=5)
            except subprocess.TimeoutExpired:self.proc.kill();self.proc.wait()
