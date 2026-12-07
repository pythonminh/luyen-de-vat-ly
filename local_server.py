"""Local Windows classroom controller; no hosting or public data writes."""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import sys
import urllib.request
import webbrowser
import zipfile
from datetime import datetime

ROOT = Path(__file__).resolve().parent
HOME = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "LopHocThayMinh"
DATA = HOME / "runtime"
CONFIG = HOME / "config.json"

def lan_ip():
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("192.0.2.1", 80))
            return s.getsockname()[0]
    except OSError:
        try:
            return socket.gethostbyname(socket.gethostname())
        except OSError:
            return "127.0.0.1"

def setup_env(config, data=DATA):
    data = Path(data).resolve()
    if data == ROOT or ROOT in data.parents:
        raise ValueError("Runtime must be outside Git checkout")
    for name in ("members.json", "lesson_access.json"):
        if not (data / name).is_file():
            raise ValueError("Missing runtime file: " + name)
    os.environ.update({
        "LOCAL_LAN": "1", "APP_DATA_DIR": str(data),
        "REQUIRE_PRIVATE_DATA": "1", "REQUIRE_SECURE_SESSION_KEY": "1",
        "SECRET_KEY": config["secret"], "ADMIN_PASSWORD": config["password"],
        "ADMIN_USERNAME": config.get("username", "ADMIN"),
        "SESSION_COOKIE_SECURE": "0", "PUBLIC_HOST": "",
        "GITHUB_BRANCH": "local-server-windows", "FORCE_GITHUB_TEX": "0",
        "GITHUB_TOKEN": "", "GH_TOKEN": "", "DATABASE_URL": "",
        "PRACTICE_RACE_DB": str(data / "practice-race.sqlite3"),
        "PRACTICE_RACE_ARCHIVE_KEY": "",
        "MEMBERS_PASSWORD_KEY": config.get("old_password_key", ""),
        "GEMINI_API_KEY": config.get("gemini", ""),
    })
    for name in ("RENDER", "RAILWAY_ENVIRONMENT_ID", "RAILWAY_PUBLIC_DOMAIN"):
        os.environ.pop(name, None)

def initialize(data, source=None):
    data = Path(data)
    if data.exists() and any(data.iterdir()):
        raise ValueError("Runtime already contains files; refusing overwrite")
    if source:
        source = Path(source)
        for name in ("members.json", "lesson_access.json"):
            obj = json.loads((source / name).read_text(encoding="utf-8"))
            if not isinstance(obj, dict) or (name == "members.json" and not isinstance(obj.get("members"), list)):
                raise ValueError("Invalid backup: " + name)
    data.mkdir(parents=True, exist_ok=True)
    if source:
        for p in source.iterdir():
            if p.is_file() and p.suffix in (".json", ".sqlite3", ".db"):
                shutil.copy2(p, data / p.name)
    else:
        (data / "members.json").write_text('{"members":[]}', encoding="utf-8")
        (data / "lesson_access.json").write_text('{}', encoding="utf-8")

def backup(data, out, root=ROOT):
    """Call only after server stops; include local bank edits and runtime."""
    data, out, root = Path(data), Path(out), Path(root)
    out.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out, "x", compression=zipfile.ZIP_DEFLATED) as z:
        for prefix, folder in (("runtime", data), ("ngan-hang", root / "ngan-hang"), ("legacy-data", root / "data")):
            if folder.is_dir():
                for p in folder.rglob("*"):
                    if p.is_file() and not p.is_symlink():
                        z.write(p, prefix + "/" + p.relative_to(folder).as_posix())
        for name in ("bank_index.json", "companion_status.json", "attempts_runtime.json"):
            if (root / name).is_file():
                z.write(root / name, name)
    with zipfile.ZipFile(out) as z:
        if z.testzip() is not None:
            raise RuntimeError("Backup integrity check failed")
    return out

def serve(port):
    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    setup_env(config)
    from app import app
    from waitress import serve as waitress_serve
    waitress_serve(app, host="0.0.0.0", port=port, threads=12, channel_timeout=120)

def gui():
    import tkinter as tk
    from tkinter import ttk, messagebox, simpledialog, filedialog
    import segno
    HOME.mkdir(parents=True, exist_ok=True)
    root = tk.Tk()
    root.title("Lop Hoc Thay Minh - Local Server")
    root.geometry("660x590")
    proc = None
    if CONFIG.exists():
        config = json.loads(CONFIG.read_text(encoding="utf-8"))
    else:
        password = simpledialog.askstring("ADMIN", "Tạo mật khẩu ADMIN (ít nhất 12 ký tự):", show="*", parent=root)
        if not password or len(password) < 12:
            messagebox.showerror("ADMIN", "Cần mật khẩu ít nhất 12 ký tự.")
            root.destroy()
            return
        config = {"password": password, "secret": secrets.token_hex(32)}
        CONFIG.write_text(json.dumps(config), encoding="utf-8")
    if not (DATA / "members.json").exists():
        choice = messagebox.askyesnocancel("Dữ liệu", "Có bản sao dữ liệu cũ? Yes: chọn thư mục backup. No: lớp mới trống. Cancel: thoát.")
        if choice is None:
            root.destroy()
            return
        source = filedialog.askdirectory() if choice else None
        if choice and not source:
            root.destroy()
            return
        initialize(DATA, source)
    port = tk.StringVar(value="5000")
    ip = tk.StringVar(value=lan_ip())
    status = tk.StringVar(value="Chưa chạy")
    address = tk.StringVar()
    tk.Label(root, text="LỚP HỌC THẦY MINH", bg="#17365d", fg="white", font=("Segoe UI", 21, "bold"), pady=16).pack(fill="x")
    panel = ttk.Frame(root, padding=14)
    panel.pack(fill="both", expand=True)
    ttk.Label(panel, textvariable=status, font=("Segoe UI", 13, "bold")).pack()
    line = ttk.Frame(panel)
    line.pack(pady=8)
    ttk.Label(line, text="IP LAN:").pack(side="left")
    ttk.Entry(line, textvariable=ip, width=19).pack(side="left", padx=4)
    ttk.Label(line, text="Cổng:").pack(side="left")
    port_entry = ttk.Entry(line, textvariable=port, width=7)
    port_entry.pack(side="left")
    ttk.Entry(panel, textvariable=address, width=62, state="readonly").pack(pady=6)
    qr = ttk.Label(panel)
    qr.pack(pady=5)
    def refresh_qr():
        url = "http://" + ip.get().strip() + ":" + port.get().strip() + "/member"
        address.set(url)
        png = HOME / "student-qr.png"
        segno.make(url).save(str(png), scale=5)
        qr.image = tk.PhotoImage(file=str(png))
        qr.configure(image=qr.image)
    def start():
        nonlocal proc
        if proc and proc.poll() is None:
            return
        try:
            p = int(port.get())
            if not 1024 <= p <= 65535:
                raise ValueError("Cổng phải từ 1024 đến 65535")
            with socket.socket() as s:
                s.bind(("0.0.0.0", p))
            refresh_qr()
            with (HOME / "server.log").open("a", encoding="utf-8") as log:
                proc = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), "--serve", str(p)], cwd=ROOT, stdout=log, stderr=subprocess.STDOUT)
            port_entry.configure(state="disabled")
            status.set("Đang khởi động...")
        except Exception as e:
            messagebox.showerror("Khởi động", str(e))
    def poll():
        if proc:
            if proc.poll() is not None:
                status.set("Máy chủ đã dừng — xem server.log nếu lỗi")
                port_entry.configure(state="normal")
            else:
                try:
                    with urllib.request.urlopen("http://127.0.0.1:" + port.get() + "/health", timeout=.4) as r:
                        status.set("Đang chạy LAN" if r.status == 200 else "Đang khởi động")
                except Exception:
                    pass
        root.after(1500, poll)
    def stop():
        nonlocal proc
        if proc and proc.poll() is None:
            if not messagebox.askyesno("Dừng", "Chỉ dừng sau khi học sinh đã nộp bài. Tiếp tục?"):
                return False
            proc.terminate()
            proc.wait(timeout=15)
        proc = None
        port_entry.configure(state="normal")
        status.set("Đã dừng")
        return True
    def save_backup():
        if proc and proc.poll() is None:
            messagebox.showwarning("Backup", "Dừng máy chủ sau khi học sinh nộp bài trước khi sao lưu.")
            return
        try:
            target = HOME / "backups" / (datetime.now().strftime("%Y%m%d-%H%M%S-%f") + ".zip")
            backup(DATA, target)
            messagebox.showinfo("Backup", str(target))
        except Exception as e:
            messagebox.showerror("Backup", str(e))
    def settings():
        if proc and proc.poll() is None:
            messagebox.showwarning("Cấu hình", "Dừng máy chủ trước khi đổi cấu hình.")
            return
        for key, label in (("gemini", "Gemini API key (để trống nếu không dùng)"), ("old_password_key", "MEMBERS_PASSWORD_KEY cũ (nếu nhập dữ liệu cũ)")):
            val = simpledialog.askstring("Cấu hình", label, initialvalue=config.get(key, ""), show="*", parent=root)
            if val is not None:
                config[key] = val
        CONFIG.write_text(json.dumps(config), encoding="utf-8")
    buttons = ttk.Frame(panel)
    buttons.pack(fill="x", pady=8)
    actions = [
        ("Khởi động", start), ("Dừng", stop),
        ("Quản trị", lambda: webbrowser.open("http://127.0.0.1:" + port.get() + "/admin")),
        ("Học sinh", lambda: webbrowser.open(address.get())),
        ("Làm mới QR", refresh_qr), ("Sao lưu", save_backup),
        ("Gemini / khóa cũ", settings),
        ("Thư mục dữ liệu", lambda: os.startfile(str(HOME)) if os.name == "nt" else None),
    ]
    for i, (label, fn) in enumerate(actions):
        ttk.Button(buttons, text=label, command=fn).grid(row=i//4, column=i%4, padx=3, pady=3, sticky="ew")
    for i in range(4):
        buttons.columnconfigure(i, weight=1)
    ttk.Label(panel, text="Cùng Wi-Fi • Chỉ mở firewall mạng Private • Không mở port Internet").pack(pady=8)
    ttk.Label(panel, text="TeX Live: " + ("PATH OK" if shutil.which("pdflatex") else "kiểm tra tại /health sau khởi động")).pack()
    refresh_qr()
    def close():
        if stop():
            root.destroy()
    root.protocol("WM_DELETE_WINDOW", close)
    root.after(1000, poll)
    root.mainloop()

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--serve", type=int)
    args = parser.parse_args()
    if args.serve:
        serve(args.serve)
    else:
        gui()
