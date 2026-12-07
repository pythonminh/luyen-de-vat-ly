import os
from pathlib import Path
import socket
import threading
import tkinter as tk
from tkinter import ttk,messagebox,filedialog
import webbrowser
import urllib.request
import segno
from waitress import create_server
from classroom.server import create_app

HOME=Path(os.environ.get("LOCALAPPDATA") or Path.home())/"LopHocThayMinh"/"V2"
def ip():
    try:
        with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1",80));return s.getsockname()[0]
    except OSError:return "127.0.0.1"
def main():
    HOME.mkdir(parents=True,exist_ok=True)
    root=tk.Tk();root.title("Lớp Học Thầy Minh 2.0");root.geometry("650x620")
    app=create_app(HOME);server=None;thread=None
    addr=tk.StringVar(value=ip());port=tk.StringVar(value="5000");status=tk.StringVar(value="Chưa chạy")
    tk.Label(root,text="LỚP HỌC THẦY MINH 2.0",bg="#143354",fg="white",font=("Segoe UI",22,"bold"),pady=20).pack(fill="x")
    panel=ttk.Frame(root,padding=20);panel.pack(fill="both",expand=True)
    ttk.Label(panel,textvariable=status,font=("Segoe UI",13,"bold")).pack()
    row=ttk.Frame(panel);row.pack(pady=10)
    ttk.Label(row,text="IP Wi-Fi").pack(side="left");ttk.Entry(row,textvariable=addr,width=18).pack(side="left",padx=4)
    ttk.Label(row,text="Cổng").pack(side="left");ttk.Entry(row,textvariable=port,width=7).pack(side="left")
    qr=ttk.Label(panel);qr.pack(pady=10)
    def refresh():
        url="http://"+addr.get()+":"+port.get()+"/"
        f=HOME/"qr.png";segno.make(url).save(str(f),scale=6)
        qr.image=tk.PhotoImage(file=str(f));qr.configure(image=qr.image)
    def start():
        nonlocal server,thread
        if server:return
        try:
            p=int(port.get())
            if not 1024<=p<=65535:raise ValueError("Cổng 1024–65535")
            server=create_server(app,host="0.0.0.0",port=p,threads=12)
            thread=threading.Thread(target=server.run,daemon=True);thread.start()
            status.set("Đang chạy LAN");refresh()
            webbrowser.open(f"http://127.0.0.1:{p}/teacher#"+app.config["ADMIN_KEY"])
        except Exception as e:server=None;messagebox.showerror("LAN",str(e))
    def teacher():
        if not server:return
        webbrowser.open("http://127.0.0.1:"+port.get()+"/teacher#"+app.config["ADMIN_KEY"])
    def download():
        webbrowser.open("https://github.com/pythonminh/luyen-de-vat-ly/archive/refs/heads/main.zip")
        messagebox.showinfo("Ngân hàng","Tải ZIP gốc, KHÔNG giải nén. Chọn file ZIP trong trang giáo viên.")
    for label,fn in [("Khởi động LAN",start),("Mở trang giáo viên",teacher),("Tải ZIP ngân hàng gốc",download),("Làm mới QR",refresh),("Mở trang học sinh",lambda:webbrowser.open("http://"+addr.get()+":"+port.get()+"/"))]:
        ttk.Button(panel,text=label,command=fn).pack(fill="x",pady=3)
    ttk.Label(panel,text="Cùng Wi-Fi • Chỉ cho phép firewall mạng Private").pack(pady=8)
    def close():
        if server and not messagebox.askyesno("Dừng","Học sinh đã nộp bài? Dừng máy chủ?"):return
        if server:server.close()
        root.destroy()
    root.protocol("WM_DELETE_WINDOW",close);refresh();root.mainloop()
if __name__=="__main__":main()
