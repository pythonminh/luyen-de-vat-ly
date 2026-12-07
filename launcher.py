import os
from pathlib import Path
import socket
import threading
import queue
import tkinter as tk
from tkinter import ttk,messagebox
import webbrowser
import segno
from waitress import create_server
from classroom.server import create_app
from classroom.tunnel import Tunnel

HOME=Path(os.environ.get("LOCALAPPDATA") or Path.home())/"LopHocThayMinh"/"V2"
def ip():
    try:
        with socket.socket(socket.AF_INET,socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1",80));return s.getsockname()[0]
    except OSError:return "127.0.0.1"

def main():
    HOME.mkdir(parents=True,exist_ok=True)
    root=tk.Tk();root.title("Lớp Học Thầy Minh 2.0");root.geometry("760x760")
    admin_app=create_app(HOME)
    student_app=create_app(HOME,student_only=True)
    state={"admin":None,"student":None,"online":None,"tunnel":None,"lan_url":"","public_url":""}
    events=queue.Queue()
    addr=tk.StringVar(value=ip());port=tk.StringVar(value="5000");status=tk.StringVar(value="Chưa chạy")
    link=tk.StringVar()
    tk.Label(root,text="LỚP HỌC THẦY MINH 2.0",bg="#143354",fg="white",font=("Segoe UI",22,"bold"),pady=20).pack(fill="x")
    panel=ttk.Frame(root,padding=16);panel.pack(fill="both",expand=True)
    ttk.Label(panel,textvariable=status,font=("Segoe UI",12,"bold"),wraplength=680).pack()
    row=ttk.Frame(panel);row.pack(pady=8)
    ttk.Label(row,text="IP Wi-Fi").pack(side="left");ttk.Entry(row,textvariable=addr,width=18).pack(side="left",padx=4)
    ttk.Label(row,text="Cổng LAN").pack(side="left");port_input=ttk.Entry(row,textvariable=port,width=7);port_input.pack(side="left")
    ttk.Entry(panel,textvariable=link,state="readonly",width=85).pack(fill="x",pady=5)
    qr=ttk.Label(panel);qr.pack(pady=5)
    log=tk.Text(panel,height=6,wrap="word");log.pack(fill="both",expand=True)
    def show_link(url):
        link.set(url)
        if not url:qr.configure(image="");return
        f=HOME/"qr.png";segno.make(url).save(str(f),scale=4)
        qr.image=tk.PhotoImage(file=str(f));qr.configure(image=qr.image)
    def serve(app,host,p):
        s=create_server(app,host=host,port=p,threads=12,clear_untrusted_proxy_headers=True)
        threading.Thread(target=s.run,daemon=True).start()
        return s
    def close_server(k):
        s=state[k]
        if s:s.close()
        state[k]=None
    def teacher():
        if state["admin"]:
            webbrowser.open(f"http://127.0.0.1:{state['admin'].effective_port}/teacher#"+admin_app.config["ADMIN_KEY"])
    def ensure_admin():
        if not state["admin"]:state["admin"]=serve(admin_app,"127.0.0.1",0)
    def start_lan():
        if state["student"]:return
        try:
            p=int(port.get())
            if not 1024<=p<=65535:raise ValueError("Cổng 1024–65535")
            ensure_admin()
            state["student"]=serve(student_app,"0.0.0.0",p)
            state["lan_url"]=f"http://{addr.get()}:{p}/"
            port_input.configure(state="disabled")
            show_link(state["public_url"] or state["lan_url"])
            status.set("LAN đang chạy");teacher()
        except Exception as e:messagebox.showerror("LAN",str(e))
    def stop_online():
        t=state["tunnel"];state["tunnel"]=None
        if t:t.stop()
        close_server("online")
        state["public_url"]=""
        show_link(state["lan_url"])
        status.set("Đã dừng trực tuyến")
    def online():
        if state["tunnel"]:return
        if not messagebox.askyesno("Mở Internet","Link tạm thời có thể được bất kỳ ai truy cập. Học sinh cần mã đề; dùng cho luyện tập, không dùng dữ liệu nhạy cảm. Mở ngay?"):return
        try:
            ensure_admin()
            state["online"]=serve(student_app,"127.0.0.1",0)
            t=Tunnel(events);state["tunnel"]=t
            t.start(state["online"].effective_port)
            status.set("Đang tạo và kiểm tra link HTTPS...");teacher()
        except Exception as e:stop_online();messagebox.showerror("Cloudflare",str(e))
    def copy():
        if not link.get():return
        root.clipboard_clear();root.clipboard_append(link.get());root.update()
        status.set("Đã sao chép link — dán vào Zalo")
    def download():
        webbrowser.open("https://github.com/pythonminh/luyen-de-vat-ly/archive/refs/heads/main.zip")
        messagebox.showinfo("Ngân hàng","Tải ZIP gốc, KHÔNG giải nén. Chọn đường dẫn ZIP trong trang giáo viên.")
    def stop_lan():
        close_server("student");state["lan_url"]="";port_input.configure(state="normal");show_link(state["public_url"]);status.set("Đã dừng LAN")
    def poll():
        while not events.empty():
            t,kind,value=events.get()
            if t is not state["tunnel"]:continue
            if kind=="log":
                log.insert("end",value+"\n");log.see("end")
            elif kind=="ready":
                state["public_url"]=value+"/";show_link(state["public_url"]);status.set("Trực tuyến — HTTPS đã kiểm tra")
            elif kind=="exit":
                stop_online();status.set("Cloudflare đã dừng; xem nhật ký")
            elif kind=="error":
                status.set(value)
        root.after(250,poll)
    buttons=ttk.Frame(panel);buttons.pack(fill="x",pady=5)
    actions=[("Khởi động LAN",start_lan),("Chạy trực tuyến",online),("Mở giáo viên",teacher),("Dừng LAN",stop_lan),("Dừng trực tuyến",stop_online),("Sao chép link Zalo",copy),("Tải ZIP ngân hàng",download),("Cài Cloudflare",lambda:webbrowser.open("https://developers.cloudflare.com/tunnel/downloads/")),("Mở link học sinh",lambda:webbrowser.open(link.get()) if link.get() else None),("QR LAN",lambda:show_link(state["lan_url"])),("QR trực tuyến",lambda:show_link(state["public_url"]))]
    for i,(label,fn) in enumerate(actions):ttk.Button(buttons,text=label,command=fn).grid(row=i//3,column=i%3,sticky="ew",padx=3,pady=3)
    for i in range(3):buttons.columnconfigure(i,weight=1)
    ttk.Label(panel,text="LAN: cùng Wi-Fi · Trực tuyến: giữ máy bật, Internet ổn định").pack()
    def close():
        if any(state[k] for k in ("admin","student","online")) and not messagebox.askyesno("Dừng","Học sinh đã nộp bài? Dừng máy chủ?"):return
        stop_online();stop_lan();close_server("admin");root.destroy()
    root.protocol("WM_DELETE_WINDOW",close);root.after(250,poll);root.mainloop()
if __name__=="__main__":main()
