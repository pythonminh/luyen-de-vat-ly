# -*- coding: utf-8 -*-
"""Clean GitHub-only practice portal for Render.
Source of questions: bank_index.json + ngan-hang/**/*.tex
No Google Sheet is used for the question flow.
"""
from __future__ import annotations

import base64
import contextvars
import hashlib
import html
import json
import mimetypes
import os
import random
import re
import secrets
import shutil
import time
import subprocess
import tempfile
import threading
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta
from pathlib import Path

from flask import Flask, Response, abort, jsonify, redirect, request, send_file, session
import storage

app = Flask(__name__)
# Opt-in production guard until existing session/password keys are inventoried.
_session_key = os.getenv("SECRET_KEY") or os.getenv("APP_SECRET")
if os.getenv("REQUIRE_SECURE_SESSION_KEY") == "1":
    if not _session_key or len(_session_key) < 32 or _session_key in {"dev-change-me", "ldvl"}:
        raise RuntimeError("Configure a strong SECRET_KEY before enabling strict mode")
app.secret_key = _session_key or "dev-change-me"
app.config.update(
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=(os.getenv("SESSION_COOKIE_SECURE") == "1" or os.getenv("RENDER") in ("true", "1") or bool(os.getenv("RAILWAY_ENVIRONMENT_ID"))),
    PERMANENT_SESSION_LIFETIME=timedelta(days=30),
)

PUBLIC_HOST = (os.getenv("PUBLIC_HOST") or os.getenv("RAILWAY_PUBLIC_DOMAIN") or ("" if os.getenv("RAILWAY_ENVIRONMENT_ID") else "lophocthayminh.onrender.com")).strip().lower()
LEGACY_HOSTS = {"luyen-de-vat-ly.onrender.com"}


def public_origin():
    """Link Chiếu / QR luôn trỏ domain đang dùng cho lớp."""
    want = PUBLIC_HOST
    host = (request.host or "").split(":")[0].lower()
    if want and (host == want or host in LEGACY_HOSTS):
        return "https://" + want
    return request.host_url.rstrip("/")


@app.before_request
def _canonical_public_host():
    want = PUBLIC_HOST
    if not want:
        return None
    if request.path in {"/health", "/sw.js"}:
        return None
    host = (request.host or "").split(":")[0].lower()
    if host not in LEGACY_HOSTS:
        return None
    dest = "https://" + want + request.full_path
    if dest.endswith("?"):
        dest = dest[:-1]
    return redirect(dest, code=307)

_DEVICE_LOCK = threading.Lock()
_DEVICE_SID = {}
ZALO_LOCK = "0946111107"


def bind_member_device(username):
    """Mỗi tài khoản học viên chỉ một máy. Đăng nhập máy mới đá máy cũ."""
    u = str(username or "").strip().casefold()
    if not u:
        return ""
    sid = secrets.token_hex(16)
    with _DEVICE_LOCK:
        _DEVICE_SID[u] = sid
    session["device_sid"] = sid
    return sid


def release_member_device():
    if session.get("role") != "member":
        return
    u = str(session.get("username") or "").strip().casefold()
    sid = str(session.get("device_sid") or "")
    if not u or not sid:
        return
    with _DEVICE_LOCK:
        if _DEVICE_SID.get(u) == sid:
            _DEVICE_SID.pop(u, None)


def _skip_device_check(path):
    p = str(path or "")
    if p in {"/member/kicked", "/member/login", "/member/register", "/member/logout", "/sw.js", "/manifest.webmanifest"}:
        return True
    for pre in ("/static/", "/tikz/", "/favicon"):
        if p.startswith(pre):
            return True
    return False


@app.before_request
def _one_device_per_member():
    if session.get("role") != "member":
        return None
    if _skip_device_check(request.path):
        return None
    u = str(session.get("username") or "").strip().casefold()
    if not u:
        return None
    sid = str(session.get("device_sid") or "")
    with _DEVICE_LOCK:
        live = _DEVICE_SID.get(u)
        if live is None:
            if sid:
                _DEVICE_SID[u] = sid
            else:
                session["device_sid"] = secrets.token_hex(16)
                _DEVICE_SID[u] = session["device_sid"]
            return None
        if sid and sid == live:
            return None
    session.clear()
    return redirect("/member/kicked")

REPO = (os.getenv("GITHUB_REPO") or "pythonminh/luyen-de-vat-ly").strip()
BRANCH = (os.getenv("GITHUB_BRANCH") or "main").strip() or "main"
TOKEN = (os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN") or "").strip()
ADMIN_USER = (os.getenv("ADMIN_USERNAME") or "ADMIN").strip() or "ADMIN"
ADMIN_PASS = (os.getenv("ADMIN_PASSWORD") or "").strip()
GEMINI_KEY = (os.getenv("GEMINI_API_KEY") or "").strip()
GEMINI_MODEL = (os.getenv("GEMINI_REVIEW_MODEL") or "gemini-2.5-flash").strip()

def github_token():
    """Đọc token lúc ghi/đọc GitHub — không chỉ lúc import."""
    return (os.getenv("GITHUB_TOKEN") or os.getenv("GH_TOKEN") or TOKEN or "").strip()

def github_folder_url(path='ngan-hang'):
    p = str(path or 'ngan-hang').replace('\\', '/').strip('/')
    return f"https://github.com/{REPO}/tree/{urllib.parse.quote(BRANCH, safe='')}/{urllib.parse.quote(p, safe='/')}"

def github_blob_url(path):
    p = str(path or '').replace('\\', '/').strip('/')
    return f"https://github.com/{REPO}/blob/{urllib.parse.quote(BRANCH, safe='')}/{urllib.parse.quote(p, safe='/')}"

def github_web_edit_url(path):
    p = str(path or '').replace('\\', '/').strip('/')
    return f"https://github.com/{REPO}/edit/{urllib.parse.quote(BRANCH, safe='')}/{urllib.parse.quote(p, safe='/')}"

ROOT = Path(__file__).resolve().parent
INDEX_FILE = ROOT / "bank_index.json"
MEMBERS_FILE = storage.runtime_path("members.json", ROOT / "members.json")
ACCESS_FILE = storage.runtime_path("lesson_access.json", ROOT / "lesson_access.json")
storage.validate_private_storage()

EX_RE = re.compile(r"\\begin\s*\{\s*(?:ex|bt)\s*\}([\s\S]*?)\\end\s*\{\s*(?:ex|bt)\s*\}", re.I)
DANG_RE = re.compile(r"\\dang(?:bt)?\s*\{([^{}]*)\}", re.I)
LEVEL_RE = re.compile(r"%\s*(?:Mức|Muc|Muc do)\s*:\s*([^\r\n%]+)", re.I)
SHORT_RE = re.compile(r"\\shortans\b", re.I)
ID_RE = re.compile(r"%\s*ID\s*:\s*(\S+)", re.I)
CAU_HEAD_RE = re.compile(r"%+\s*[=-]*\s*Câu\s+(\d+)", re.I)

CSS = r"""
:root{--blue:#176bd3;--blue2:#0f57b4;--line:#d7e2ee;--bg:#f3f7fc;--green:#159447;--red:#cf2d38;--gold:#c98600;--figh:320px;--header-h:48px}
*{box-sizing:border-box}html{height:100%;scroll-padding-top:var(--header-h)}body{margin:0;min-height:100dvh;background:var(--bg);color:#19324d;font:14px/1.45 Segoe UI,Arial,sans-serif;overflow-x:hidden;padding-bottom:env(safe-area-inset-bottom,0px)}img,svg,video{max-width:100%;height:auto}
a{text-decoration:none;color:#145bb0}.top{position:sticky;top:0;z-index:2147483000;background:var(--blue);color:#fff;box-shadow:0 2px 12px #0004}.topin{max-width:none;width:100%;margin:0;padding:calc(8px + env(safe-area-inset-top,0px)) calc(14px + env(safe-area-inset-right,0px)) 8px calc(14px + env(safe-area-inset-left,0px));display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}.brand{font-weight:900;font-size:20px}.brandbai{display:inline-block;margin-left:6px;padding:1px 7px;border:1px solid #ffffff66;border-radius:6px;font-size:13px;font-weight:800;vertical-align:middle}.brandbox{appearance:none;-webkit-appearance:none;background:none;border:0;color:inherit;text-align:left;padding:0;cursor:pointer;font:inherit;min-width:0;max-width:100%}.sub{font-size:11px;opacity:.9}.clock{margin-left:auto;font:700 12px/1.25 ui-monospace,Consolas,monospace;white-space:nowrap;background:#ffffff22;border:1px solid #ffffff55;border-radius:8px;padding:6px 9px;min-width:0;text-align:center;flex:0 0 auto}.clock .clockday,.clock .clocktime{display:inline}.clock .clockday::after{content:' · '}.nav{display:none;gap:6px;flex-wrap:wrap;align-items:center;min-width:0;flex-basis:100%;width:100%}.top.nav-open .nav{display:flex}.nav a,.nav button,.who{color:#fff;border:1px solid #ffffff55;background:#ffffff15;padding:7px 10px;border-radius:8px;font-weight:800;cursor:pointer;font:inherit;font-weight:800}.who{background:#ffffff28;font-size:14px;white-space:nowrap;max-width:min(22rem,40vw);overflow:hidden;text-overflow:ellipsis}.nav .who{display:none}.whobar{display:inline-flex;align-items:center;min-width:0;max-width:min(22rem,36vw)}.whobar .who{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.fsbtn{white-space:nowrap}.adminjump{display:inline-flex;align-items:center;flex:0 0 auto;color:#fff;border:1px solid #ffffffaa;background:#ffffff28;border-radius:8px;padding:6px 10px;font:800 13px/1.2 inherit;white-space:nowrap}.adminjump:hover{background:#ffffff44}.top:not(.nav-open) .regline{display:none}.navtoggle{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;color:#fff;border:1px solid #ffffff55;background:#ffffff15;border-radius:8px;padding:6px 10px;font:800 18px/1 sans-serif;cursor:pointer}.baimenu{display:inline-flex;align-items:center;color:#fff;border:1px solid #ffffff55;background:#ffffff15;border-radius:8px;padding:6px 10px;font:800 13px/1.2 inherit;cursor:pointer;white-space:nowrap}.drawer{position:fixed;inset:0;z-index:2147483602;pointer-events:none;visibility:hidden}.drawer.open{pointer-events:auto;visibility:visible}.drawer-back{position:absolute;inset:0;background:#08142888;opacity:0;transition:opacity .2s}.drawer.open .drawer-back{opacity:1}.drawer-panel{position:absolute;left:0;top:0;bottom:0;width:min(92vw,400px);background:#fff;color:#19324d;box-shadow:8px 0 28px #0004;transform:translateX(-105%);transition:transform .22s ease;display:flex;flex-direction:column;padding-top:env(safe-area-inset-top,0px)}.drawer.open .drawer-panel{transform:none}.drawer-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 12px 8px;border-bottom:1px solid #e5edf5}.drawer-head b{font-weight:400;font-size:14px}.drawer-hint{margin:0;padding:8px 12px;font-size:12px;color:#6c7d90}.drawer-tree{overflow:auto;padding:0 8px 16px;-webkit-overflow-scrolling:touch;flex:1}.drawer-tree details{border-bottom:1px solid #edf2f7}.drawer-tree summary{cursor:pointer;padding:7px 8px;font-weight:400;font-size:12px;list-style:none}.drawer-tree summary::-webkit-details-marker{display:none}.drawer-tree summary::before{content:'▸ ';color:#145bb0}.drawer-tree details[open]>summary::before{content:'▾ '}.drawnest{padding:0 0 6px 10px}.drawbais{display:flex;flex-direction:column;gap:4px;padding:0 0 8px}.drawbai{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border:1px solid #d7e2ee;border-radius:8px;background:#f8fbff;color:#173a5e;font-weight:400;font-size:12px;line-height:1.35;text-align:left}.drawname{flex:1;min-width:0;text-align:left}.drawn{flex:0 0 auto;margin-left:auto;text-align:right}.drawbai.on{background:#145bb0;color:#fff;border-color:#145bb0}.drawbaiwrap{border-bottom:0}.drawbaiwrap>summary.drawbai{display:flex;justify-content:space-between;align-items:center;gap:8px;list-style:none}.drawer-tree .drawbaiwrap>summary::before{content:none!important}.drawdangs{display:flex;flex-direction:column;gap:4px;padding:4px 0 10px}.drawdang{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:6px 8px;border:1px solid #fdba74;border-radius:8px;background:#fff7ed;color:#9a3412;font-weight:400;font-size:11px;line-height:1.35}.drawdang.on{background:#c2410c;border-color:#c2410c;color:#fff}.drawer-lock{overflow:hidden}.pwatip{position:fixed;z-index:2147483600;left:12px;right:12px;bottom:12px;max-width:440px;margin:auto;background:#fff;color:#19324d;border:1px solid #b8d5f6;border-radius:12px;padding:12px 14px;box-shadow:0 10px 32px #0005;font-weight:400}.pwatip b{color:#145bb0}.pwatip p{margin:6px 0;line-height:1.45}.pwatip .btn{margin-top:6px}@media(display-mode:standalone){#ldvlInstall{display:none!important}}@media(max-width:1024px){html{scroll-padding-top:var(--header-h)}.brand{font-size:15px;line-height:1.2}.brandbox{flex:1 1 8rem;min-width:0;order:1}.sub{display:none}.topin{padding:calc(4px + env(safe-area-inset-top,0px)) 8px 4px;gap:5px 6px;flex-wrap:wrap;align-items:center}.clock{display:none}.whobar{display:inline-flex;order:2;flex:0 1 11rem;max-width:42%;margin:0;min-width:0}.whobar .who{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:700;padding:4px 8px}.regline{font-size:10px;padding:0 8px 4px}.adminjump{order:3;font-size:12px;padding:5px 8px}.navtoggle{display:inline-flex;align-items:center;justify-content:center;margin-left:0;order:4}.nav{display:none;flex-basis:100%;width:100%;padding:4px 0 6px;gap:5px;order:5;min-width:0}.top.nav-open .nav{display:flex}.nav .who{display:none}.nav a,.nav button,.who{padding:5px 8px;font-size:12px}.wrap{padding:8px}.head{padding:7px 8px}.body{padding:8px}.head.quiztop{display:flex;flex-wrap:wrap;gap:4px 8px;align-items:center;font-size:12px;font-weight:600;line-height:1.35}.quizdang{display:none}.qid{padding:1px 6px;font-size:11px}.qzoombar{margin-left:0;gap:3px}.qzoombar .btn,#pStart{padding:4px 7px;font-size:12px}.qzoombar b{min-width:2.6em;font-size:11px}.palette{margin-bottom:6px;padding:6px 8px;gap:4px}.pitems{flex-wrap:wrap;overflow:visible}.pdang{font-size:11px;font-weight:600;min-width:0}.pitem{padding:3px 6px;font-size:10px;flex-shrink:0}.quizstat{font-size:11px;font-weight:600}.subnav{top:var(--header-h);margin-bottom:8px}.dangtabs{padding:6px 8px}.dtab{padding:5px 8px;font-size:11px;max-width:min(14rem,62vw)}.kindtabs{padding:5px 6px;gap:3px;flex-wrap:wrap}.kindtabs .ktab{padding:4px 6px;font-size:10px;flex:1 1 auto}}@media(orientation:landscape) and (max-height:500px){.brand{font-size:16px}.sub{display:none}.topin{padding-top:calc(4px + env(safe-area-inset-top,0px));padding-bottom:4px}.quizacts{padding:6px 8px calc(6px + env(safe-area-inset-bottom,0px))}.quizacts .btn{min-height:40px;font-size:14px}.body:has(.quizacts){padding-bottom:calc(64px + env(safe-area-inset-bottom,0px))}}@media(min-width:1025px){.navtoggle{display:none!important}.nav,.top .nav,.top.nav-open .nav,.top:not(.nav-open) .nav{display:flex;flex-basis:auto;flex:1 1 auto;width:auto;min-width:0;order:unset;padding:0}}
.wrap{max-width:none;width:100%;margin:0;padding:12px 16px}.panel{background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden;max-width:100%}.subnav{position:sticky;z-index:40;top:var(--header-h);margin:0 0 8px;border:1px solid var(--line);border-radius:12px;overflow:hidden;background:#fff;box-shadow:0 2px 10px #1b4d8a10}.lttabs{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px;background:#f5f3ff;border-bottom:1px solid #ddd6fe}
.lttabs .dtab{border-color:#c4b5fd;color:#5b21b6;background:#fff}
.lttabs .dtab.pp{border-color:#67e8f9;color:#0e7490}
.lttabs .dk.wait{background:#fff7ed;border-color:#fdba74;color:#9a3412}
.lttabs .dk.ok{background:#eaf9ef;border-color:#86efac;color:#166534}
.ltbox.example,.ltbox.vd{background:#f3fdf6!important;border:1px solid #86efac!important;border-left:5px solid #16a34a!important}
.ltbox.example .k,.ltbox.vd .k{background:#dcfce7!important;color:#166534!important}
.lt-num{display:inline-flex;align-items:center;justify-content:center;min-width:1.55em;height:1.55em;padding:0 5px;border-radius:999px;background:#16a34a;color:#fff;font:800 12px/1.55em Segoe UI,Arial,sans-serif;letter-spacing:0}
.ltbox.hd .lt-num{background:#ea580c}
.ltbox.know .lt-num{background:#2563eb}
.lt-math{margin:14px 0;overflow-x:auto;padding:8px 6px;text-align:center;color:#c1121f}
.ltpage .lt-math mjx-container,.ltsec .lt-math mjx-container,.ltpage mjx-container[display="true"],.ltsec mjx-container[display="true"]{display:block!important;margin:.35em auto!important;text-align:center!important;color:#c1121f!important}
.lttabs .ltform{display:inline;margin:0}
.dangtabs{display:flex;flex-wrap:nowrap;gap:6px;align-items:center;padding:8px;overflow-x:auto;-webkit-overflow-scrolling:touch;background:#fff7ed;border-bottom:1px solid #fed7aa}.dtab{flex:0 0 auto;max-width:min(18rem,70vw);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:1px solid #fdba74;background:#fff;color:#9a3412;border-radius:8px;padding:6px 10px;font-weight:700;font-size:12px}.dtab.on{background:#c2410c;border-color:#c2410c;color:#fff}.kindtabs{display:flex;flex-wrap:wrap;gap:4px;align-items:stretch;padding:6px 8px;background:#eef6ff;border-bottom:1px solid var(--line)}.subnav .kindtabs{position:static;top:auto;border-bottom:0;z-index:auto}.kindtabs .ktab{display:inline-flex;flex:1 1 auto;min-width:0;align-items:center;justify-content:center;border:1px solid #b8d5f6;background:#fff;color:#145bb0;border-radius:7px;padding:5px 4px;font-weight:800;font-size:11px;cursor:pointer;white-space:nowrap}.kindtabs .ktab.on{background:var(--blue);border-color:var(--blue);color:#fff}.kindtabs .ktab.off{opacity:.4;cursor:not-allowed;pointer-events:none}.head{padding:11px 13px;background:#f8fbff;border-bottom:1px solid var(--line);font-weight:900}.body{padding:12px}.btn{display:inline-block;border:1px solid #b8d5f6;background:#fff;color:#145bb0;border-radius:8px;padding:8px 11px;font-weight:800;cursor:pointer}.btn.primary{background:var(--blue);border-color:var(--blue);color:#fff}.btn.green{background:#179b55;border-color:#179b55;color:#fff}.btn.red{background:#fff1f1;border-color:#efb1b1;color:#b5222b}.btn:disabled{opacity:.45;cursor:not-allowed;filter:grayscale(.3)}.muted{color:#6c7d90}
.layout{display:grid;grid-template-columns:300px 1fr;gap:10px}.tree{max-height:78vh;overflow:auto}.tree details{border-bottom:1px solid #e8eef5}.tree summary{cursor:pointer;padding:8px 5px;font-weight:900}.tree a{display:block;padding:6px 8px;border-radius:6px}.tree a:hover{background:#eef6ff}.filters{display:grid;gap:8px}.field label{display:block;font-size:11px;color:#66778a;font-weight:800;margin-bottom:3px}.field input,.field select{width:100%;padding:9px;border:1px solid #cbd8e6;border-radius:7px;background:#fff}
.catsearch{display:flex;flex-wrap:wrap;gap:8px;align-items:stretch;margin-top:10px}.catsearch input[name=q]{flex:1 1 100%;min-width:0;padding:10px 12px;border:1px solid #cbd8e6;border-radius:8px;font:inherit}.catsearch select{flex:1 1 180px;min-width:140px;padding:10px 12px;border:1px solid #cbd8e6;border-radius:8px;background:#fff;font:inherit}.catsearch .btn{flex:0 0 auto;align-self:stretch}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr));gap:9px}.card{border:1px solid #d8e3ee;border-radius:10px;padding:11px;background:#fff}.titlebar{padding:10px 12px;border-radius:10px;background:linear-gradient(90deg,#1c61ce,#5798e7);color:#fff;font-weight:900}.meta{font-size:11px;color:#6a7d90}.tag{display:inline-block;border:1px solid #cbd9e7;border-radius:999px;padding:3px 8px;font-size:11px;margin:2px}.free{background:#eefbf2;border-color:#83d39e;color:#14743a}.vip{background:#fff0f7;border-color:#eaa3c9;color:#a2175f}.tag.had{background:#eefbf2;border-color:#83d39e;color:#14743a}.tag.miss{background:#fff8df;border-color:#efca73;color:#855a00}.dang{margin-top:8px;border:1px solid #d9e5f0;background:#fbfdff;border-radius:8px;padding:7px}.dangrow{display:flex;flex-direction:column;align-items:stretch;gap:4px;padding:7px 0;border-bottom:1px solid #edf2f7}.dangrow:last-child{border-bottom:0}.danglink{color:#1a6bb8}.dangname{font-weight:400;line-height:1.45;color:#1a6bb8}.dangno{font-weight:400;color:#1a6bb8;margin-right:.35em}.dangkinds{display:flex;flex-wrap:wrap;gap:4px}.kind{display:inline-block;border:1px solid #d3dfeb;border-radius:999px;padding:2px 7px;font-size:11px;font-weight:800;background:#fff}.ktotal{background:#e9f2ff;border-color:#b8d5f6;color:#145bb0}
.selectwrap{overflow:auto;max-width:100%;-webkit-overflow-scrolling:touch}.selectgrid{width:100%;border-collapse:collapse;font-size:12px}.selectgrid th,.selectgrid td{border:1px solid #dfe7ef;padding:7px}.selectgrid thead th{position:sticky;top:0;z-index:4;background:#e9f2ff;box-shadow:0 1px 0 #c5d4e6}.selectgrid th{background:#e9f2ff;text-align:center}.n{width:52px;padding:6px;border:1px solid #cbd8e6;border-radius:6px;text-align:center}
.bankwrap{max-height:62vh;overflow:auto;border:1px solid var(--line);border-radius:8px}.bankwrap .selectgrid{border-collapse:separate;border-spacing:0}.addbank{display:grid;grid-template-columns:1.1fr 90px 1.3fr 1.3fr auto;gap:7px;align-items:end;margin:10px 0;padding:10px;border:1px dashed #b8d5f6;border-radius:9px;background:#f8fbff}.addbank .field{margin:0}
.qzoombar{display:inline-flex;align-items:center;gap:6px;margin-left:8px;flex-wrap:wrap}.qzoombar .btn{padding:6px 10px;font-size:13px}.qzoombar b{min-width:3.4em;text-align:center}.qid{display:inline-block;border:1px solid #efca73;border-radius:999px;padding:3px 8px;font-size:12px;font-weight:800;background:#fff7dc;color:#7a5300;font-family:Consolas,monospace}.nguonrow{margin:0 0 8px}.nguon{display:inline-block;border:1px solid #7dd3fc;border-radius:999px;padding:3px 8px;font-size:11px;font-weight:800;background:#f0f9ff;color:#0369a1}.palette{display:flex;flex-direction:column;align-items:stretch;gap:6px;padding:8px;background:#f8fbff;border:1px solid var(--line);border-radius:9px;margin-bottom:10px}.pitems{display:flex;flex-wrap:wrap;gap:5px;width:100%}.pdang{order:-1;font-weight:600;font-size:12px;line-height:1.35;color:#173a5e}.pitem{padding:5px 8px;border:1px solid #cad7e6;border-radius:7px;background:#fff;font-size:11px}.pcur{border:2px solid var(--blue);font-weight:900}.pdone{background:#eaf9ef;border-color:#82c99b}.pwrong{background:#fff0f1;border-color:#eca0a7}.qbox{border:1px solid #d4c4f0;border-radius:11px;padding:16px;font-size:calc(19px * var(--qzoom,1));--qzoom:1;font-family:'Times New Roman',Times,serif;overflow-x:auto;max-width:100%}.qtext,.tf-text,.opt,.solution{line-height:1.75}mjx-container[jax="CHTML"]:not([display="true"]){display:inline!important;vertical-align:baseline!important;margin:0 .12em 0 0!important;padding:0!important;text-indent:0}mjx-container[jax="CHTML"][display="true"]{display:block;margin:.55em 0;max-width:100%;overflow-x:auto}.qtext{font-size:1em;line-height:1.75;margin-bottom:10px;overflow-x:auto;max-width:100%}.tikzfig,.tikz-live{display:flex;align-items:center;justify-content:center;overflow:hidden;height:var(--figh);margin:12px 0;padding:8px;border:1px solid #e2e8f0;border-radius:8px;background:#fff}.qbox .tikzfig,.qbox .tikz-live{height:calc(var(--figh) * var(--qzoom,1))}.tikz-row{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,170px),1fr));gap:10px;margin:12px 0;align-items:start}.tikz-row .tikzfig,.tikz-row .tikz-live{margin:0;height:calc(var(--figh) * .7)}.tikzfig svg,.tikz-live svg,.tikzfig img,.tikz-img{max-width:100%;max-height:100%;width:auto;height:auto;display:block;margin:0 auto;object-fit:contain}@media(max-width:700px){.tikzfig,.tikz-live{height:calc(var(--figh) * .68)}}.tikzfig:has(img[hidden]){height:auto!important;min-height:94px;max-height:170px}
.tikzfig .tikz-wait{display:block;color:#8a4900;font:700 13px/1.45 Segoe UI,Arial,sans-serif;text-align:center;padding:12px}
.tikzfig:has(img:not([hidden])){height:auto;min-height:70px;max-height:var(--figh)}
.tikz-live:has(svg) .tikz-wait{display:none}.ytbox{margin:12px 0;max-width:min(100%,620px)}.ytplay{display:flex;align-items:center;justify-content:center;gap:12px;width:100%;aspect-ratio:16/9;padding:0;border:1px solid #cfddeb;border-radius:11px;background:#0b1220 center/cover no-repeat;color:#fff;font-weight:900;font-size:15px;cursor:pointer;text-shadow:0 1px 4px #000c;box-shadow:inset 0 0 0 300px #0b122059}.ytplay:hover .ytplay-ico{background:#f00}.ytplay-ico{display:inline-flex;align-items:center;justify-content:center;width:56px;height:39px;border-radius:9px;background:#e60000cc;font-size:18px;text-shadow:none}.ytframe{display:block;width:100%;aspect-ratio:16/9;border:0;border-radius:11px}.ytlink{display:inline-block;margin-top:5px;font-size:12px;font-weight:800}.exlink{display:inline-block;margin:6px 0;font-weight:800}.tex-table{border-collapse:collapse;margin:10px auto;font-size:15px;background:#fff;max-width:100%}.tex-table td,.tex-table th{border:1px solid #334155;padding:6px 10px;text-align:center}.tex-list{margin:8px 0;padding:0;line-height:1.75}ul.tex-list{padding-left:1.35em}ol.tex-list{list-style:none;counter-reset:ltn;padding:0}ol.tex-list>li{position:relative;margin:8px 0;padding:2px 0 2px 2.45em}ol.tex-list>li::before{content:counter(ltn);counter-increment:ltn;position:absolute;left:0;top:.12em;width:1.65em;height:1.65em;border:1.5px solid #145bb0;border-radius:50%;background:#fff;color:#145bb0;font:800 12px/1.65em Segoe UI,Arial,sans-serif;text-align:center;box-sizing:border-box}.immini{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;align-items:center;margin:10px 0}.immini-txt{min-width:0}.immini-fig{flex:0 0 auto}.tex-img{max-width:min(100%,280px);height:auto;border:1px solid #d7e2ee;border-radius:10px;background:#fff;display:block}.tex-img-miss{display:block;margin:8px 0;padding:8px 10px;border:1px dashed #fdba74;background:#fff7ed;border-radius:8px;color:#9a3412}.qbox .tex-img{max-width:min(100%,calc(220px * var(--qzoom,1)))}@media(max-width:700px){.immini{grid-template-columns:1fr}.tex-img{max-width:100%}}.qsplit{display:flex;align-items:flex-start;gap:12px;margin:4px 0 8px}.qsplit>.figgrid{flex:0 0 30%;width:30%;max-width:30%;display:grid;grid-template-columns:1fr 1fr;gap:6px;align-content:stretch;align-self:flex-start;overflow:hidden}.qsplit>.figgrid.one{grid-template-columns:1fr}.qsplit>.figgrid.fit{height:var(--fig-h);max-height:var(--fig-h)}.qsplit>.figgrid.fit.one{grid-template-rows:minmax(0,1fr)}.qsplit>.figgrid.fit.rows2{grid-template-rows:minmax(0,1fr) minmax(0,1fr)}.qsplit>.qside{flex:1 1 0;min-width:0;width:70%}.qsplit .figcell{min-height:0;height:100%;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:4px;border:1px solid #d7e2ee;border-radius:8px;background:#fff}.qsplit .figcell .tex-img,.qbox .qsplit .figcell .tex-img{width:100%;height:100%;max-width:none;max-height:100%;object-fit:contain;border:0;border-radius:0;margin:0;background:transparent}@media(max-width:700px){.qsplit{gap:8px}.qsplit>.figgrid,.qsplit>.figgrid.fit{flex:0 0 38%;width:38%;max-width:42%}.qsplit>.qside{width:auto}.qheadline,.qstem{max-width:100%}}.opt{display:block;border:2px solid #d8e4f0;border-radius:9px;padding:.55em .7em;margin:.45em 0;cursor:pointer;font-size:1em}.opt:hover{background:#f8fbff}.opt:has(input:checked){border-color:var(--blue);background:#f1f7ff;box-shadow:0 0 0 3px #176bd322}.quizacts{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:12px}.hintline{margin-top:8px;font-size:13px;color:#6c7d90;font-weight:700}.adminhint{margin:10px 0;padding:10px 12px;border:1px dashed #c4b5fd;border-radius:10px;background:#f5f3ff;color:#5b21b6;font-weight:700;line-height:1.45}.practice-split.is-ai{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(280px,.9fr);gap:12px;align-items:start}.practice-q{min-width:0}.practice-ai{position:sticky;top:calc(var(--header-h) + 8px);max-height:calc(100dvh - var(--header-h) - 16px);overflow-y:auto;-webkit-overflow-scrolling:touch;border:1px solid #cab9f0;background:#faf8ff;border-radius:12px;padding:12px;box-shadow:0 4px 18px #1b4d8a14}.practice-ai .review{margin-top:0}.modebar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:10px 0}.modebar .btn.primary{min-width:160px}@media(max-width:900px){.practice-split.is-ai{grid-template-columns:1fr}.practice-ai{position:relative;top:auto;max-height:min(52dvh,520px)}}.tfgrid{margin:8px 0 4px;display:flex;flex-direction:column;gap:0}.qheadline{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}.qbadge{display:inline-block;background:#5b21b6;color:#fff;border-radius:8px;padding:.28em .8em;font:400 1em 'Times New Roman',Times,serif;flex-shrink:0;line-height:1.3}.qstem{flex:1 1 100%;min-width:0;width:100%;max-width:100%;overflow-wrap:anywhere}.qbody.ds.hassplit{display:grid;grid-template-columns:minmax(210px,.9fr) minmax(250px,1.2fr);gap:18px;align-items:start}.qfig .tikzfig,.qfig .tikz-live{height:auto;max-height:min(68vh,540px);margin:0;width:100%}.qfig .tex-table{margin:0 auto}.tflab{display:inline-flex;align-items:center;justify-content:center;min-width:1.75em;height:1.55em;padding:0 .3em;border:1px solid #c4b5fd;border-radius:6px;background:#f5f3ff;color:#5b21b6;margin:0;font:400 .95em 'Times New Roman',Times,serif;flex-shrink:0}.tf-colhead,.tfgrid .tf{display:grid;grid-template-columns:2.2em minmax(0,1fr) 3.1em 3.1em;column-gap:4px;align-items:center}.tf-colhead{padding:0 2px 2px}.tf-h{text-align:center;font-weight:400;font-size:.95em;line-height:1.15}.tf-h.yes{color:#5b21b6}.tf-h.no{color:#e11d48}.tfgrid .tf{border:0;border-radius:0;padding:7px 2px;margin:0;background:transparent}.tf-text{min-width:0;font-size:1em;line-height:1.7}.tf-box{width:1.2em;height:1.2em;border:2px solid #475569;border-radius:3px;background:#fff;justify-self:center;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0;cursor:pointer;position:relative}.tf-box input{appearance:none;-webkit-appearance:none;position:absolute;inset:0;margin:0;opacity:0;cursor:pointer}.tf-box:has(input:checked),.tf-box.on,.tf-box.pick{background:#fff;border-color:#475569}.tf-box:has(input:checked)::after,.tf-box.on::after,.tf-box.pick::after{content:"";width:.48em;height:.48em;border-radius:1px;background:#1d4ed8}.tfgrid .tf.correct,.tfgrid .tf.ok{background:#f7fbf8!important;border:0!important;box-shadow:none;border-radius:6px}.tfgrid .tf.wrong,.tfgrid .tf.noans{background:#fdf8f8!important;border:0!important;box-shadow:none;border-radius:6px}.tfgrid .tf.correct .tf-text,.tfgrid .tf.ok .tf-text{color:#2f4a38;font-weight:400}.tfgrid .tf.wrong .tf-text,.tfgrid .tf.noans .tf-text{color:#6a3a3a;font-weight:400}.tfgrid .tf.correct .tf-box:has(input:checked)::after,.tfgrid .tf.ok .tf-box.on::after,.tfgrid .tf.correct .tf-box.on::after,.tfgrid .tf.noans .tf-box.on::after{background:#15803d}.tfgrid .tf.wrong .tf-box:has(input:checked)::after,.tfgrid .tf.wrong .tf-box.pick::after{background:#b91c1c}@media(max-width:700px){.tf-colhead,.tfgrid .tf{grid-template-columns:1.9em minmax(0,1fr) 44px 44px}.tf-h{font-size:.82em}.qbody.ds.hassplit{grid-template-columns:1fr}.tf-box{width:44px;height:44px;min-width:44px;min-height:44px}.opt{padding:12px 12px;min-height:44px;display:flex;align-items:flex-start;gap:8px}.palette .pitems{flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch}.pitem{min-width:44px;min-height:36px;display:inline-flex;align-items:center;justify-content:center}.field input,.field select,.catsearch input,.catsearch select,.answerbox{font-size:16px}.body:has(.quizacts){padding-bottom:calc(84px + env(safe-area-inset-bottom,0px))}.quizacts{position:fixed;left:0;right:0;bottom:0;z-index:90;margin:0;display:flex;flex-wrap:nowrap;gap:8px;align-items:stretch;padding:8px 10px calc(8px + env(safe-area-inset-bottom,0px));background:#fff;border-top:1px solid var(--line);box-shadow:0 -6px 20px #0f172a18}.quizacts .btn{flex:1 1 0;min-height:44px;font-size:15px;display:inline-flex;align-items:center;justify-content:center}.pwatip{bottom:calc(76px + env(safe-area-inset-bottom,0px))}}.correct{background:#f7fbf8!important;border-color:#c5ddd0!important}.wrong{background:#fdf8f8!important;border-color:#e6d0d0!important}.solution{margin-top:11px;padding:12px;border:1px solid #bad5f2;border-radius:9px;background:#f7fbff}.result{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;padding:8px 10px;border-radius:9px;margin-top:10px;font-weight:400;font-family:'Times New Roman',Times,serif}.result .keyline,.result .vres{margin:0;font-size:.95em;font-weight:400;line-height:1.5}.result .keygrid{display:inline-flex;flex-wrap:wrap;align-items:center;gap:4px 14px;margin:0 0 0 8px;vertical-align:middle}.result .keyrow{display:inline-flex;align-items:center;gap:6px}.result .keylab{font-weight:400;opacity:.9;margin-right:2px}.result .keycell{display:inline-flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;font-weight:400;white-space:nowrap}.result .klet{font-size:.78em;color:#64748b;line-height:1}.result .kcirc{display:inline-flex;width:2.15em;height:2.15em;border:0;border-radius:50%;align-items:center;justify-content:center;font-weight:400;font-size:1.05em;font-family:'Times New Roman',Times,serif;flex-shrink:0}.result .kcirc.d{background:#f8f1c8;color:#1e4b8c}.result .kcirc.s{background:#d8eedd;color:#b42318}.result .kcirc.tn{background:#e8f0f8;color:#1e4b8c}.result .keycell.ok{color:inherit}.result .keycell.bad .kcirc{box-shadow:0 0 0 1px #c98a8a}.good{background:#f7fbf8;color:#2f4a38;border:1px solid #d5e6db}.bad{background:#fdf8f8;color:#6a3a3a;border:1px solid #ead4d4}.praise{margin:10px 0;padding:11px;border-radius:9px;background:#fff8df;border:1px solid #efca73;color:#855a00;font-size:16px;font-weight:900}.review{margin-top:12px;padding:12px;border:1px solid #cab9f0;background:#faf8ff;border-radius:9px}.reviewout{margin-top:10px;white-space:pre-wrap;line-height:1.7}.reviewout .ai-y{display:block;white-space:pre-wrap;margin:8px 0;padding:9px 11px;border-radius:8px;border-left:5px solid #cbd8e6;background:#fff}.reviewout .ai-y.ok{color:#116a32;background:#eaf8ef;border-color:#42ae6b}.reviewout .ai-y.bad{color:#a41f28;background:#fff0f1;border-color:#e04d56}.reviewout .ai-y .ai-tag{font-weight:900}.gkeyrow{display:flex;gap:8px;flex-wrap:wrap;margin:8px 0;align-items:center}.gkeygrid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:8px 0}.gkeycell label{display:block;font-size:11px;font-weight:800;color:#66778a;margin-bottom:4px}.gkey-input{width:100%;min-width:0;padding:11px 12px;border:1px solid #cbd8e6;border-radius:8px;font-size:15px}.gkeylink{display:inline-flex;align-items:center;gap:6px;font-weight:900;font-size:16px}.gkeylink:hover{text-decoration:underline}.gkeyhead{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:4px}.gkeyhead b{margin:0}.gkeyfold{padding:5px 10px;font-size:12px;white-space:nowrap}.review.gkey-collapsed .gkeybody{display:none}@media(max-width:800px){.gkeygrid{grid-template-columns:1fr}}.adminbox{display:grid;grid-template-columns:1fr 1fr;gap:10px}.code{width:100%;height:70vh;font:12px/1.5 Consolas,monospace;padding:10px;border:1px solid #cbd8e6;border-radius:8px}.notice{padding:10px;border:1px solid #b6d3ef;background:#f4f9ff;border-radius:8px}.err{color:#b42318;font-weight:800}.success{color:#0d7b35;font-weight:800}
@media(max-width:900px){.layout{grid-template-columns:1fr}.adminbox{grid-template-columns:1fr}.tree{max-height:38vh}.addbank{grid-template-columns:1fr}}
.dtab{display:inline-flex;flex-direction:row;align-items:center;gap:4px;max-width:min(16rem,72vw);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:1.25}
.dtab .dname{font-weight:800;overflow:hidden;text-overflow:ellipsis}
.dkinds{display:inline-flex;flex-wrap:nowrap;gap:2px;flex:0 0 auto}
.dk{display:inline-block;border:1px solid #fdba74;border-radius:999px;padding:0 5px;font-size:9px;font-weight:800;background:#fff;color:#9a3412}
.dk.z{opacity:.42;font-weight:700}
.dtab.on .dk{border-color:#ffffff99;background:#ffffff22;color:#fff}
.drawdang{flex-wrap:wrap}
.drawdang .dkinds{flex:1 1 100%}
.drawdang.on .dk{border-color:#ffffff99;background:#ffffff22;color:#fff}
@media(max-width:1024px){.dtab{max-width:min(14rem,62vw)}.dtab .dkinds{display:none}.dtab.on .dkinds{display:inline-flex}}
.present-host{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:4px 8px;background:#eef6ff;border:1px solid var(--line);border-radius:10px;margin:0 0 8px;position:sticky;top:var(--header-h);z-index:45;box-shadow:0 2px 10px #1b4d8a10}
.present-host .btn,.present-host #pStart,.present-host #navFold{flex:0 0 auto;padding:6px 10px;font-size:13px;white-space:nowrap}
.present-host #navFold{margin-left:auto}
.lvltabs{display:flex;flex-wrap:wrap;gap:4px;align-items:center;padding:6px 8px;background:#f0fdf4;border-bottom:1px solid #bbf7d0}.lvltabs b{font-size:12px;color:#166534;margin-right:4px}.lvltabs .ltab{display:inline-flex;align-items:center;justify-content:center;border:1px solid #86efac;background:#fff;color:#166534;border-radius:7px;padding:5px 8px;font-weight:800;font-size:12px;text-decoration:none}.lvltabs .ltab.on{background:#15803d;border-color:#15803d;color:#fff}.lvltabs .ltab.off{opacity:.45;pointer-events:none}.lvltabs #aiMuc{margin-left:auto}.plab{flex:1 1 100%;font-weight:900;font-size:12px;padding:4px 2px 0}span.level.muc-N,a.pitem.muc-N,.plab.muc-N{background:#dcfce7;border-color:#86efac;color:#166534}span.level.muc-H,a.pitem.muc-H,.plab.muc-H{background:#dbeafe;border-color:#93c5fd;color:#1d4ed8}span.level.muc-V,a.pitem.muc-V,.plab.muc-V{background:#ffedd5;border-color:#fdba74;color:#c2410c}span.level.muc-C,a.pitem.muc-C,.plab.muc-C{background:#fee2e2;border-color:#fca5a5;color:#b91c1c}
html.ldvlAdminCompact details.admindang-fold:not([open]),body.ldvlAdminCompact details.admindang-fold:not([open]){border-top:0}
.present-host #presentBar{flex:1 1 100%;margin:0;padding:8px;max-height:28vh;overflow:auto}
.present-host.is-folded #presentBar,.present-host #presentBar[hidden]{display:none!important}
.wrap > .subnav,.subnav{position:relative!important;top:auto!important;z-index:1;overflow:visible!important}
details.admin-chrome{display:block;margin:0 0 8px;border:1px solid var(--line);border-radius:12px;background:#fff;overflow:hidden}
details.admin-chrome>summary.admin-chrome-sum{list-style:none;cursor:pointer;padding:8px 10px;font:800 13px/1.25 Segoe UI,Arial,sans-serif;background:#eef6ff;color:#145bb0}
details.admin-chrome>summary.admin-chrome-sum::-webkit-details-marker{display:none}
details.admin-chrome[open]>summary.admin-chrome-sum{border-bottom:1px solid var(--line)}
details.admin-chrome:not([open])>.admin-chrome-body{display:none!important}
.admin-chrome-body .subnav{margin:0;border:0;border-radius:0;box-shadow:none}
.admindang{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:8px 10px;background:#f8fbff;border-top:1px solid #d7e2ee}
details.admindang-fold{display:block;border-top:1px solid #d7e2ee;background:#f8fbff}
details.admindang-fold>summary.admindang-sum{list-style:none;cursor:pointer;padding:8px 10px;font:800 13px/1.25 Segoe UI,Arial,sans-serif;color:#145bb0;background:#eef6ff}
details.admindang-fold>summary.admindang-sum::-webkit-details-marker{display:none}
details.rwfold{display:block;margin:8px 0 0;border:1px dashed #7dd3fc;border-radius:9px;background:#f0f9ff}
details.rwfold>summary{cursor:pointer;padding:7px 10px;font:800 12px/1.3 Segoe UI,Arial,sans-serif;color:#0369a1;list-style:none}
details.rwfold>summary::-webkit-details-marker{display:none}
details.rwfold .rwbar{margin:0;border:0;border-radius:0;border-top:1px dashed #7dd3fc}details.phat{display:block;margin:10px 0;border:1px solid #86efac;border-radius:10px;background:#f0fdf4}details.phat>summary{cursor:pointer;padding:8px 10px;font:800 13px/1.3 Segoe UI,Arial,sans-serif;color:#166534;list-style:none}details.phat>summary::-webkit-details-marker{display:none}details.phat .phatitem{padding:8px 10px;border-top:1px solid #bbf7d0}details.phat .solution{margin-top:8px}

/* Lesson workspace: keep question content visible and tuck secondary admin work away. */
.subnav{position:relative;box-shadow:none!important;border:1px solid #d7e2ee;border-radius:10px;overflow:visible;margin-bottom:6px}
.subnav .dangtabs{padding:5px 8px;gap:5px}
.subnav .dtab{padding:5px 9px;max-width:18rem}
.subnav .kindtabs{padding:5px 8px;gap:5px}
.subnav .kindtabs .ktab{flex:0 1 auto;min-width:75px;padding:6px 10px}
.subnav .lvltabs{padding:5px 8px;gap:5px}
.subnav .lvltabs .ltab{padding:5px 9px}
details.admindang-fold{margin:6px 0 10px;border:1px solid #d4e1ec;border-radius:10px;background:#fff;overflow:hidden}
details.admindang-fold>summary.admindang-sum{background:#f5f8fc;color:#294a6a;padding:9px 13px;font-size:13px}
details.admindang-fold:not([open])>.admindang{display:none!important}
details.admindang-fold[open]>summary.admindang-sum{border-bottom:1px solid #d7e2ee}
details.admindang-fold .admindang{align-items:center;gap:8px;padding:12px}
details.ai-intake-fold{flex:1 1 100%;min-width:0;border:1px solid #d2e2f0;background:#fff;border-radius:9px}
details.ai-intake-fold>summary{cursor:pointer;padding:10px 12px;font-weight:800;color:#145bb0;list-style:none}
details.ai-intake-fold>summary::-webkit-details-marker{display:none}
details.ai-intake-fold:not([open])>.ai-intake{display:none!important}
details.ai-intake-fold .ai-intake{border-radius:0;border:0;border-top:1px solid #d2e2f0}
@media(min-width:1050px){
 .subnav .kindtabs,.subnav .lvltabs{min-height:40px}
 .subnav .dangtabs{min-height:42px}
}
@media(max-width:760px){
 .subnav .kindtabs .ktab{flex:1 1 auto;min-width:65px}
 details.admindang-fold .admindang{padding:9px}
}


/* Lesson navigator v2: filters collapse instead of consuming three full rows. */
.lesson-workspace-controls{margin:4px 0 10px;display:flex;flex-direction:column;gap:7px}
.lesson-filter-fold{display:block;border:1px solid #c7d9ec;border-radius:11px;overflow:hidden;background:#fff}
.lesson-filter-fold>summary{list-style:none;cursor:pointer;padding:11px 14px;background:#f3f8ff;color:#104b8a;display:flex;align-items:center;gap:10px;flex-wrap:wrap;font:700 14px/1.4 Segoe UI,Arial,sans-serif}
.lesson-filter-fold>summary::-webkit-details-marker{display:none}
.lesson-filter-fold>summary:after{content:'▾';margin-left:auto;font-size:16px}
.lesson-filter-fold[open]>summary:after{content:'▴'}
.lesson-filter-icon{background:#dbeafe;padding:2px 7px;border-radius:6px}
.lesson-filter-state{font-size:12px;font-weight:600;color:#476581;overflow-wrap:anywhere}
.lesson-filter-fold>.subnav{position:static!important;top:auto!important;margin:0!important;border:0!important;border-radius:0!important;box-shadow:none!important}
.lesson-filter-fold:not([open])>.subnav{display:none!important}
.lesson-filter-fold .dangtabs{display:flex;flex-wrap:wrap;gap:6px;background:#fff}
.lesson-filter-fold .kindtabs,.lesson-filter-fold .lvltabs{display:flex;flex-wrap:wrap;gap:6px}
.lesson-filter-fold .kindtabs .ktab{flex:0 1 auto;min-width:85px}
.lesson-workspace-controls>details.admindang-fold{margin:0;border:1px solid #d7e2ee}
.lesson-workspace-controls>details.admindang-fold>summary{background:#f8fafc;padding:10px 14px;color:#385b79}
.lesson-workspace-controls>details.admindang-fold:not([open]) .ai-intake{display:none!important}
@media(max-width:600px){.lesson-filter-fold>summary{padding:10px}.lesson-filter-state{flex-basis:100%}}
.admindang .muted{display:none}
.admindang .btn,.admindang a.btn{padding:6px 8px;font-size:12px}
.admindang input,#aiSrcUrl{flex:1 1 12rem;min-width:10rem;padding:6px 8px;border:1px solid #cbd8e6;border-radius:7px}
.admindang .gapnote{font-size:12px;font-weight:700;color:#9a3412}
.admindang #aiGapOut:empty{display:none}
.admindang #aiGapOut:not(:empty){flex:1 1 100%;font-size:13px;line-height:1.4;max-height:70vh;overflow:auto}
.ai-tikz{margin:0 0 8px;padding:8px;border:1px solid #d7e2ee;border-radius:10px;background:#fff}
.ai-tikz:empty{display:none}
.ai-tikz-k{font:700 12px/1.3 Segoe UI,Arial,sans-serif;color:#145bb0;margin:0 0 6px}
.ai-tikz .tikzfig{display:inline-block;margin:4px 8px 4px 0;vertical-align:top}
.ai-tikz .tikz-img{max-width:min(100%,640px);height:auto;max-height:360px;background:#fff;display:block}
.ai-intake{flex:1 1 100%;display:flex;flex-direction:column;gap:6px;padding:8px;border:1px dashed #7dd3fc;border-radius:10px;background:#fff}
.ai-intake.over{border-color:#145bb0;background:#eef6ff}
.ai-intake-bar{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.ai-intake-bar strong{font-size:12px;color:#145bb0}
.ai-intake-bar .ai-hint{font-size:12px;color:#64748b;font-weight:600;margin-right:auto}
.ai-shots{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
.ai-shots:empty{display:none}
.ai-shot{position:relative;width:48px;height:48px;border-radius:8px;overflow:hidden;border:1px solid #d7e2ee;background:#f8fafc}
.ai-shot img{width:100%;height:100%;object-fit:cover;display:block}
.ai-shot button,.ai-chip button{position:absolute;top:2px;right:2px;width:16px;height:16px;border:0;border-radius:99px;background:#0f172acc;color:#fff;font:700 11px/16px Arial,sans-serif;cursor:pointer;padding:0}
.ai-chip{position:relative;display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:4px 22px 4px 8px;border-radius:99px;background:#eef6ff;border:1px solid #bfdbfe;color:#1e3a8a;font:700 12px/1.2 Segoe UI,Arial,sans-serif}
.ai-chip button{top:50%;right:4px;transform:translateY(-50%)}
#aiPaste{width:100%;min-height:64px;max-height:132px;resize:vertical;border:1px solid #d7e2ee;border-radius:8px;padding:7px 8px;font:13px/1.4 Segoe UI,Arial,sans-serif;background:#fff}
.ai-intake #aiSrcUrl{width:100%;flex:1 1 auto;min-width:0}
.ai-intake input[type=file]{display:none!important}
.ai-status{font:700 13px/1.35 Segoe UI,Arial,sans-serif;padding:6px 8px;border-radius:8px}
.ai-status[hidden]{display:none!important}
.ai-status.is-wait{background:#fff7ed;color:#9a3412;border:1px solid #fdba74}
.ai-cap{font-weight:800;margin:0 0 6px}
.ai-meter{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.ai-col{background:#fff;border:1px solid #fed7aa;border-radius:8px;padding:6px 8px;min-width:0}
.ai-col b{display:block;font-size:11px;font-weight:800;color:#9a3412}
.ai-col strong{display:block;font-size:16px;line-height:1.2;color:#111;font-variant-numeric:tabular-nums}
.ai-col em{display:block;margin-top:2px;font-style:normal;font-size:11px;font-weight:700;color:#9a3412}
.ai-bar{height:8px;border-radius:99px;background:#ffedd5;overflow:hidden;margin-top:6px}
.ai-bar i{display:block;height:100%;background:#ea580c;width:0;transition:width .35s linear}
.ai-status.is-ok .ai-col{border-color:#86efac}
.ai-status.is-ok .ai-col b,.ai-status.is-ok .ai-col em{color:#166534}
.ai-status.is-ok .ai-bar{background:#dcfce7}
.ai-status.is-ok .ai-bar i{background:#16a34a}
@media(max-width:700px){.ai-meter{grid-template-columns:1fr 1fr}}
.ai-status.is-ok{background:#ecfdf5;color:#166534;border:1px solid #86efac}
.ai-status.is-err{background:#fef2f2;color:#991b1b;border:1px solid #fca5a5}
.admindang .simrev{flex:1 1 100%;margin-top:6px;padding:10px;border:1px solid #fdba74;border-radius:9px;background:#fff7ed}
.admindang .simrev h4{margin:10px 0 4px;font-size:13px}
.admindang .simbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0;padding:8px;border:1px solid #fdba74;border-radius:8px;background:#fff}
.admindang .simx{display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-weight:800;color:#fff;background:#9f1239;border-radius:999px;padding:4px 12px 4px 8px}
.admindang .simx input[type=checkbox]{-webkit-appearance:checkbox;appearance:checkbox;width:22px;height:22px;min-width:22px;min-height:22px;margin:0;accent-color:#fff;flex:0 0 auto}
html:has(body.cinema){scroll-padding-top:0;color-scheme:only light}
body.cinema{color-scheme:only light}
body.cinema .cinemagate{position:fixed;inset:0;z-index:50;border:0;background:#145bb0ee;color:#fff;font-size:22px;font-weight:800;cursor:pointer}
body.cinema .cinemagate[hidden]{display:none!important}
body.cinema .cinemahud{display:none}
body.cinema .cinema-q{padding:0 0 calc(10px + env(safe-area-inset-bottom,0px));padding-top:env(safe-area-inset-top,0px);display:flex;flex-direction:column}
body.cinema .cinema-stage{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:auto;position:relative}
body.cinema .qbox{position:relative;z-index:6;background:var(--bg)}
body.cinema .cinema-inkpad{flex:0 0 auto;width:calc(100% - 24px);max-width:960px;margin:8px auto 16px;align-self:center;position:relative;z-index:1}
body.cinema .cinema-inktools{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 6px;font-size:12px;font-weight:800;color:#9a6b3a}
body.cinema .cinema-inktools .inkpaper{border:1px solid #f0c7a0;background:#fff;color:#9a3412;border-radius:8px;padding:4px 8px;cursor:pointer;font:inherit;font-weight:800}
body.cinema .cinema-inktools .inkpaper.on{background:#9a3412;color:#fff;border-color:#9a3412}
body.cinema .cinema-inkframe{position:relative;width:100%;height:var(--ink-h,220px);min-height:140px;max-height:90vh;padding-bottom:0;background:#fffdf6;border:2px solid #e8c39a;border-radius:12px;overflow:hidden;color-scheme:only light;forced-color-adjust:none;touch-action:none}
body.cinema .cinema-inkframe[data-paper="lines"]{background-color:#fffdf6;background-image:linear-gradient(to right,transparent 0 40px,#e11d48 40px,#e11d48 42px,transparent 42px),repeating-linear-gradient(#fffdf6 0 32px,#b45309 32px,#b45309 34px)}
body.cinema .cinema-inkframe[data-paper="grid"]{background-color:#fffdf6;background-image:repeating-linear-gradient(to right,transparent 0 26px,#b45309 26px,#b45309 28px),repeating-linear-gradient(to bottom,transparent 0 26px,#b45309 26px,#b45309 28px)}
body.cinema .cinema-inkframe[data-paper="plain"]{background:#fffdf6;background-image:none}
body.cinema .cinema-ink{position:absolute!important;left:0;top:0;right:0;bottom:0;inset:0;width:100%!important;height:100%!important;max-width:100%;max-height:100%;z-index:0;touch-action:none;pointer-events:none;display:block;background-color:#fffdf6!important;color-scheme:only light;forced-color-adjust:none}
body.cinema.is-host.ink-on .cinema-ink{pointer-events:auto;cursor:crosshair}
body.cinema .cinema-inkresize{height:22px;margin-top:2px;border:1px dashed #f0c7a0;border-radius:8px;background:#fff7ed;color:#c2410c;font-size:11px;font-weight:800;display:flex;align-items:center;justify-content:center;cursor:ns-resize;user-select:none;touch-action:none}
@media(max-width:700px){
body.cinema .cinema-inkpad{width:calc(100% - 16px);margin:6px 8px calc(64px + env(safe-area-inset-bottom,0px))}
body.cinema .cinema-inkframe{height:var(--ink-h,180px)}
}
body.cinema .cinema-exit{display:none!important}
body.cinema.is-host .cinema-exit{display:none!important}
body.cinema.is-host .cinemahost{padding-right:8px}
.topin{flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;gap:6px;padding:calc(4px + env(safe-area-inset-top,0px)) 8px 4px}
.brand{font-size:15px}
.sub,.regline,.adminjump{display:none!important}
.navtoggle{display:none!important}
.nav,.top .nav,.top.nav-open .nav,.top:not(.nav-open) .nav{display:flex!important;flex-wrap:nowrap;flex-basis:auto!important;width:auto!important;flex:1 1 auto;overflow-x:auto;order:unset!important;padding:0!important;gap:4px}
.nav a,.nav button,.who,.fsbtn{padding:4px 7px!important;font-size:12px!important;border-radius:6px;line-height:1.2}
.clock{padding:4px 6px;font-size:11px}
.whobar{max-width:9rem}
@media(max-width:700px){
.topin{flex-wrap:wrap!important;overflow:visible;align-items:stretch;gap:5px}
.brandbox{order:-1!important;flex:1 1 100%!important;max-width:none!important;display:flex;align-items:center;justify-content:space-between;min-height:32px;height:32px;padding:0 8px;border:1px solid #ffffff55;background:#ffffff18;border-radius:8px;box-sizing:border-box}
.brand{font-size:13px!important;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brandbai{font-size:11px;padding:1px 6px;margin-left:6px}
.whobar{order:0;flex:1 1 100%!important;max-width:none!important}
.whobar .who{width:100%;height:32px;padding:0 8px!important;display:flex!important;align-items:center;box-sizing:border-box;font-size:11px!important}
.nav,.top .nav,.top.nav-open .nav,.top:not(.nav-open) .nav{flex:1 1 100%!important;width:100%!important;flex-wrap:nowrap!important;overflow:visible!important;gap:5px!important}
.nav a,.nav button,.fsbtn,.nav .navback{flex:1 1 0!important;min-width:0!important;width:auto!important;height:34px!important;padding:0 3px!important;margin:0!important;font-size:11px!important;font-weight:800!important;line-height:1.15!important;border-radius:8px!important;display:inline-flex!important;align-items:center;justify-content:center;text-align:center;white-space:normal;box-sizing:border-box}
.nav .fsbtn{display:none!important}
}
body.cinema .cinema-qr{position:fixed;right:10px;bottom:calc(10px + env(safe-area-inset-bottom,0px));left:auto;top:auto;z-index:34;display:flex;flex-direction:column;align-items:center;gap:3px;padding:6px 6px 5px;background:#145bb0;border:0;border-radius:10px;box-shadow:0 2px 10px #0f172a28}
body.cinema .cinema-qr .qr-tools{display:flex;gap:4px;width:100%;justify-content:center}
body.cinema .cinema-qr .qr-tools button{flex:1;min-width:32px;min-height:28px;padding:0;border:0;border-radius:6px;background:#fff;color:#145bb0;font-size:18px;font-weight:900;line-height:1;cursor:pointer}
body.cinema .cinema-qr img{width:56px;height:56px;display:block;background:#fff;padding:3px;border-radius:6px;box-sizing:border-box}
body.cinema .cinema-qr.is-min img{width:36px;height:36px}
body.cinema .cinema-qr.is-mid img{width:72px;height:72px}
body.cinema .cinema-qr.is-max{left:50%;right:auto;bottom:auto;top:50%;transform:translate(-50%,-50%);padding:12px;z-index:45}
body.cinema .cinema-qr.is-max img{width:min(72vw,280px);height:min(72vw,280px)}
body.cinema .cinema-qr.is-hide{padding:4px}
body.cinema .cinema-qr.is-hide img,body.cinema .cinema-qr.is-hide span,body.cinema .cinema-qr.is-hide #qrShrink,body.cinema .cinema-qr.is-hide #qrGrow{display:none}
body.cinema .cinema-qr.is-hide .qr-tools{width:auto}
body.cinema .cinema-qr.is-hide #qrHide{min-width:44px;min-height:36px;font-size:13px;font-weight:900}
body.cinema.qr-hidden .qbox,body.cinema.qr-hidden .cinema-ai{padding-bottom:calc(16px + env(safe-area-inset-bottom,0px))}
body.cinema .qbox,body.cinema .cinema-ai{padding-bottom:calc(96px + env(safe-area-inset-bottom,0px))}
.present-qr{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 8px 0 0;padding:6px;background:#fff;border:1px solid #c5d6ea;border-radius:10px}
.present-qr img{width:88px;height:88px;display:block}
body.cinema .spkhost{cursor:pointer;position:relative}
body.cinema .spkhost.on{outline:2px solid #93c5fd;outline-offset:2px}
.solution.spkhost,.ai-y.spkhost,.ai-sec.spkhost,.reviewout.spkhost{cursor:pointer;position:relative}
.spkhost>.spkchunk{position:absolute;right:6px;top:6px;z-index:2}
.aispeak{position:sticky;top:0;z-index:8;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px 0;margin:0 0 8px;background:#fff;border-bottom:1px solid #d7e2ee}
.aispeak .btn{padding:6px 10px;font-size:13px;font-weight:800}
.aispeak .btn.on{background:#145bb0;color:#fff;border-color:#145bb0}
.ai-sec,.ai-y{position:relative;padding:8px 32px 8px 10px;margin:8px 0;border:1px solid #d7e2ee;border-radius:8px;cursor:pointer;background:#fff}
.ai-opt{margin-left:12px;margin-top:6px;margin-bottom:6px}
.qdang{font-size:.92em;font-weight:800;color:#145bb0;margin:4px 0 8px;padding-right:28px;line-height:1.35}
body.cinema .qdang{font-size:calc(15px * var(--qzoom,1));margin:2px 0 10px}
body.cinema .cinemaspeak{position:sticky;top:0;z-index:30;display:flex;flex-wrap:nowrap;gap:4px;align-items:center;margin:0;padding:6px 8px;border:0;border-bottom:1px solid #c5d6ea;border-radius:0;background:#fff;box-shadow:0 2px 8px #0f172a14;max-width:none;overflow-x:auto}
body.cinema .cinemaspeak button,body.cinema .cinemaspeak a{flex:0 0 auto;width:auto;min-width:0;height:36px;border-radius:8px;padding:0 8px;font-size:13px;font-weight:800;line-height:36px;border:1px solid #c5d6ea;background:#fff;color:#145bb0;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;box-shadow:none}
body.cinema .cinemaspeak button.on,.present-host .presentspeak button.on{background:#145bb0;color:#fff;border-color:#145bb0}
body.cinema .cinemaspeak .spkmsg{flex:1 1 auto;min-width:4rem;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
body.cinema .qbox{border:0;border-radius:0;padding:8px 12px 20px;font-size:calc(18px * var(--qzoom,1));max-width:none;width:100%;margin:0;overflow:visible;max-height:none}
body.cinema .spkchunk,body.cinema .spkhost>.spkchunk,body.cinema button.spkchunk{display:none!important;width:0!important;height:0!important;overflow:hidden!important;margin:0!important;padding:0!important;border:0!important}
body.cinema .tf-box.ok{border-color:#15803d!important;background:#ecfdf3!important}
body.cinema .tf-box.ok::after{content:"";width:.5em;height:.5em;border-radius:1px;background:#15803d!important}
body.cinema .tf-box.bad{border-color:#b91c1c!important;background:#fef2f2!important}
body.cinema .tf-box.bad::after{content:"";width:.5em;height:.5em;border-radius:1px;background:#b91c1c!important}
body.cinema .opt.correct{background:#ecfdf3!important;border:2px solid #15803d!important}
body.cinema .opt.wrong{background:#fef2f2!important;border:2px solid #b91c1c!important}
.spkmsg{font-size:12px;color:#64748b;font-weight:600}
.present-host .presentspeak{flex:1 1 100%;display:flex;flex-wrap:nowrap;gap:4px;align-items:center;overflow-x:auto}
.present-host .presentspeak button{padding:6px 8px;font-size:13px;font-weight:800;border-radius:8px;white-space:nowrap}
body.cinema .ltsec{border:0;padding:4px 0;margin:0;background:transparent;box-shadow:none;scroll-margin-top:0}
body.cinema .ltsec-tools,body.cinema .ltSecOut,body.cinema .ltSecAdd{display:none!important}
body.cinema .ltbox{margin:12px 0;border:1px solid #d7e2ee;border-radius:12px;overflow:hidden;background:#fff}
body.cinema .ltbox .k{padding:8px 12px;font-size:12px;font-weight:800;background:#eef6ff}
body.cinema .ltbox.example,body.cinema .ltbox.vd{background:#f3fdf6!important;border-color:#86efac!important;border-left:5px solid #16a34a!important}
body.cinema .ltbox.example .k,body.cinema .ltbox.vd .k{background:#dcfce7!important;color:#166534!important}
body.cinema .ltbox-body{padding:10px 14px;line-height:1.65}
body.cinema .lt-math,body.cinema .ltpage mjx-container[display="true"],body.cinema .ltsec mjx-container[display="true"]{display:block!important;margin:.4em auto!important;text-align:center!important;color:#c1121f!important}
body.cinema .qid,.cinema-wait .qid{display:none}
body.cinema .nguonrow{display:none}
body.cinema .opt{cursor:default;display:flex;align-items:center;gap:10px}
body.cinema .opt.picked{border-color:var(--blue);background:#eef6ff;box-shadow:0 0 0 3px #176bd322}
body.cinema.is-host:not(.sol-on) .opt,body.cinema.is-host:not(.sol-on) .tf-box{cursor:pointer}
body.cinema.voter-on:not(.sol-on) .opt,body.cinema.voter-on:not(.sol-on) .tf-box{cursor:pointer}
body.cinema .opt.mine{outline:2px solid #0ea5e9;background:#f0f9ff}
body.cinema .tf-box.mine{box-shadow:inset 0 0 0 2px #0ea5e9}
body.cinema .mypick{color:#0369a1;font-weight:800;font-size:12px;margin-left:6px}
body.cinema .votetip{margin:6px 0 10px;padding:8px 10px;border:1px dashed #7dd3fc;border-radius:8px;background:#f0f9ff;color:#0369a1;font-size:13px;font-weight:700}
body.cinema .votetip.locked{border-color:#fbbf24;background:#fffbeb;color:#92400e}
body.cinema .cinema-votes{margin:8px 12px;padding:10px 12px;border:1px solid #93c5fd;border-radius:10px;background:#eff6ff;font-size:13px;line-height:1.4}
body.cinema .cinema-votes b{margin-right:6px}
body.cinema .cinema-votes .vrow{display:grid;grid-template-columns:1.6em 1fr 5.5em;gap:8px;align-items:center;margin:6px 0}
body.cinema .cinema-votes .vrow.ds{grid-template-columns:1.6em 1fr}
body.cinema .cinema-votes .vlab{font-weight:900;color:#1e3a8a}
body.cinema .cinema-votes .vbar{height:12px;background:#dbeafe;border-radius:999px;overflow:hidden}
body.cinema .cinema-votes .vbar i{display:block;height:100%;background:#2563eb;border-radius:999px}
body.cinema .cinema-votes .vnum{font-weight:800;font-size:12px;color:#1e40af;text-align:right}
body.cinema .cinema-votes .vpair{display:flex;gap:12px;flex-wrap:wrap;font-weight:800}
body.cinema .cinema-votes .vy{color:#15803d}
body.cinema .cinema-votes .vn{color:#b91c1c}
body.cinema .cinema-votes .vleave{margin-top:8px;padding-top:8px;border-top:1px dashed #93c5fd;color:#9a3412;font-weight:700}
body.cinema .cinema-votes .vroster{margin-top:10px;padding-top:8px;border-top:1px dashed #93c5fd;max-height:32vh;overflow:auto}
body.cinema .cinema-votes .vroster b.head{display:block;margin-bottom:6px;color:#1e3a8a}
body.cinema .cinema-votes .vwho{display:grid;grid-template-columns:3.4em minmax(0,1fr) 2.6em minmax(5.5em,.9fr) minmax(0,.8fr);gap:6px;align-items:center;padding:4px 0;font-size:12px;border-bottom:1px solid #dbeafe}
body.cinema .cinema-votes .vwho.hit{background:#ecfdf3}
body.cinema .cinema-votes .vwho.miss{background:#fef2f2}
body.cinema .cinema-votes .vsc{font-weight:800;white-space:nowrap}
body.cinema .cinema-votes .vwho.bad{background:#fff7ed}
body.cinema .cinema-votes .vwho .vto{font-weight:800;color:#1e3a8a;white-space:nowrap}
body.cinema .cinema-votes .vwho .vnm{font-weight:800;color:#0f172a;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
body.cinema .cinema-votes .vgroups{margin-top:4px}
body.cinema .cinema-votes .vgrp{display:grid;grid-template-columns:6.4em minmax(0,1fr);gap:6px;align-items:start;padding:2px 0;font-size:12px}
body.cinema .cinema-votes .vgrp b{color:#1e3a8a;white-space:nowrap}
body.cinema .cinema-votes .vgrp span{color:#0f172a}
body.cinema .cinema-votes .vwho .vpk{font-weight:900;color:#145bb0;text-align:center}
body.cinema .cinema-votes .vwho .vlc{font-weight:700;color:#9a3412;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
body.cinema .cinema-votes .vjoined{margin-top:6px;font-size:12px;color:#334155}
body.cinema .cinema-namegate{display:none;position:fixed;inset:0;z-index:70;align-items:center;justify-content:center;padding:16px;background:#0f172acc;box-sizing:border-box}
body.cinema .cinema-namegate.is-on{display:flex}
body.cinema .cinema-namegate .namegate-card{width:min(400px,100%);padding:18px 16px;border-radius:14px;background:#fff;border:1px solid #c5d6ea;box-shadow:0 12px 40px #0005}
body.cinema .cinema-namegate h2{margin:0 0 6px;font-size:18px;color:#0f172a}
body.cinema .cinema-namegate p{margin:0 0 12px;font-size:13px;color:#475569;line-height:1.4}
body.cinema .cinema-namegate .namegate-row{display:grid;grid-template-columns:minmax(0,1fr) 5.6em;gap:8px}
body.cinema .cinema-namegate input{width:100%;box-sizing:border-box;padding:12px;font-size:16px;border:1px solid #cbd8e6;border-radius:8px;margin-bottom:10px}
body.cinema .cinema-namegate .btn{width:100%;min-height:44px;font-weight:900}
body.cinema.cinema-watch .cinema-namegate,body.cinema.cinema-watch .cinema-namebadge,body.cinema.cinema-watch .cinema-violate,body.cinema.cinema-watch .qviolate,body.cinema.cinema-watch .cinema-away{display:none!important}
body.cinema .cinema-namegate .btn#nameGateWatch{margin-top:8px;background:#fff;color:#145bb0}
body.cinema .cinema-namebadge{margin:6px 12px 0;padding:6px 10px;border-radius:8px;background:#ecfdf3;border:1px solid #86efac;color:#166534;font-size:12px;font-weight:800}
body.cinema .cinema-violate{margin:6px 12px 0;padding:10px 12px;border-radius:10px;border:2px solid #f59e0b;background:#fffbeb;color:#9a3412;font-size:13px;line-height:1.45;font-weight:700}
body.cinema .cinema-violate.has-bad{border-color:#dc2626;background:#fef2f2;color:#991b1b}
body.cinema .cinema-violate.is-ok{border-color:#86efac;background:#ecfdf3;color:#166534}
body.cinema .cinema-violate .vt{font-size:14px;font-weight:900;margin:0 0 6px}
body.cinema .cinema-violate .vr{margin:3px 0}
body.cinema .cinema-violate .vr b{color:#7f1d1d}
body.cinema .cinema-violate.is-ok .vr b{color:#166534}
body.cinema .cinema-violate.is-seal{border-color:#7f1d1d;background:#450a0a;color:#fecaca}
body.cinema .cinema-violate.is-seal .vr b,body.cinema .cinema-violate .seal{color:#fecaca}
body.cinema .cinema-violate .seal{margin-top:6px;font-weight:900;letter-spacing:.02em}
body.cinema .votetip.seal{border-color:#b91c1c;background:#fef2f2;color:#991b1b}
body.cinema .cinema-violate-seal{margin:8px 12px;padding:14px 12px;border:3px solid #b91c1c;border-radius:12px;background:#7f1d1dee;color:#fff;text-align:center;font-weight:800;z-index:25;position:relative}
body.cinema .cinema-violate-seal .seal-stamp{display:inline-block;margin:0 0 6px;padding:6px 12px;border:3px solid #fecaca;border-radius:8px;transform:rotate(-6deg);font-size:16px;font-weight:900;letter-spacing:.04em;color:#fecaca;background:#450a0a}
body.cinema.violate-lock:not(.is-host) .opt,body.cinema.violate-lock:not(.is-host) .tf-box{pointer-events:none!important;opacity:.55;cursor:not-allowed!important}
body.cinema.is-host .cinema-violate-seal{display:none!important}
body.cinema.is-host .cinema-namegate,body.cinema.is-host .cinema-namebadge,body.cinema.is-host .cinema-violate,body.cinema.is-host .qviolate{display:none!important}
body.cinema .cinema-violate .cheer{margin-top:8px;padding-top:8px;border-top:1px dashed #86efac;color:#145bb0;font-weight:800}
body.cinema .cinema-zoombar{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 12px 0;padding:6px 8px;border:1px solid #c5d6ea;border-radius:10px;background:#f8fbff}
body.cinema .cinema-zoombar b{min-width:3.2em;text-align:center;font-size:13px;color:#145bb0}
body.cinema .cinema-zoombar .cinema-tool{min-height:36px;padding:0 10px;font-weight:900}
body.cinema.proj-lean .cinema-inkpad{display:none!important}
body.cinema.proj-lean .cinema-namebadge,body.cinema.proj-lean .cinema-violate{max-height:22vh;overflow:auto}
body.cinema.proj-lean .qbox{padding-bottom:24px!important;font-size:calc(20px * var(--qzoom,1))}
/* Ngang / máy chiếu: zoom sát góc phải dưới, nhỏ như QR — không che chữ */
body.cinema.proj-lean .cinema-zoombar,
body.cinema.cinema-zoom-corner .cinema-zoombar{
position:fixed;top:auto;right:calc(8px + env(safe-area-inset-right,0px));left:auto;bottom:calc(10px + env(safe-area-inset-bottom,0px));z-index:36;
margin:0;padding:4px 5px;gap:3px;flex-wrap:nowrap;width:auto;max-width:none;
border:0;border-radius:10px;background:#145bb0e8;box-shadow:0 2px 10px #0f172a28;
opacity:.7;transition:opacity .15s ease
}
body.cinema.proj-lean .cinema-zoombar:hover,body.cinema.proj-lean .cinema-zoombar:focus-within,
body.cinema.cinema-zoom-corner .cinema-zoombar:hover,body.cinema.cinema-zoom-corner .cinema-zoombar:focus-within{opacity:1}
body.cinema.proj-lean .cinema-zoombar .cinema-navlab,
body.cinema.cinema-zoom-corner .cinema-zoombar .cinema-navlab{display:none}
body.cinema.proj-lean .cinema-zoombar b,
body.cinema.cinema-zoom-corner .cinema-zoombar b{min-width:2.4em;font-size:11px;color:#fff;font-weight:800;letter-spacing:-.02em}
body.cinema.proj-lean .cinema-zoombar .cinema-tool,
body.cinema.cinema-zoom-corner .cinema-zoombar .cinema-tool{
min-height:28px;min-width:30px;padding:0 6px;font-size:12px;font-weight:900;line-height:1;
border:0;border-radius:6px;background:#fff;color:#145bb0;box-shadow:none
}
/* QR nằm trên thanh zoom để không đè nhau */
body.cinema.proj-lean .cinema-qr,
body.cinema.cinema-zoom-corner .cinema-qr{
bottom:calc(52px + env(safe-area-inset-bottom,0px));right:calc(8px + env(safe-area-inset-right,0px));transform:scale(.85);transform-origin:bottom right
}
body.cinema.proj-lean .qbox,body.cinema.cinema-zoom-corner .qbox{padding-bottom:56px!important}
@media(orientation:landscape) and (max-height:520px){
body.cinema .cinema-stage{min-height:0}
body.cinema .qbox{padding:6px 10px 18px!important}
body.cinema .cinema-votes{max-height:18vh;overflow:auto;margin:4px 8px}
body.cinema .cinema-away.is-on{padding:8px}
}
body.cinema .cinema-away{display:none}
body.cinema .cinema-away.is-on{display:flex;position:fixed;inset:0;z-index:60;align-items:center;justify-content:center;padding:16px;background:#7f1d1dcc;box-sizing:border-box}
body.cinema .cinema-away .away-card{width:min(440px,100%);padding:16px 18px;border:3px solid #fecaca;border-radius:14px;background:#fff7ed;color:#7f1d1d;font-size:15px;line-height:1.45;box-shadow:0 12px 40px #0006}
body.cinema .cinema-away .away-card h3{margin:0 0 8px;font-size:18px;color:#991b1b}
body.cinema .cinema-away .away-card b{color:#9a3412}
body.cinema .cinema-away .away-card .btn{margin-top:12px;width:100%;min-height:44px;font-weight:900;background:#b91c1c;border-color:#b91c1c;color:#fff}
body.cinema.is-host .cinema-away{display:none!important}
body.cinema:not(.is-host) .cinema-votes{display:none!important}
body.cinema .cinema-ans{width:min(100%,28em);max-width:100%;padding:10px 12px;font-size:16px;border:1px solid #cbd8e6;border-radius:8px;margin:0 8px 0 0}
body.cinema .opt.correct,body.cinema .tf.correct{background:#f3faf5!important;border:2px solid #86c99a!important;box-shadow:none}
body.cinema .opt.correct .okmark,body.cinema .okmark{display:inline-block;margin-left:.4em;padding:.12em .55em;border-radius:999px;background:#15803d;color:#fff;font-size:.78em;font-weight:900;vertical-align:middle;white-space:nowrap}
body.cinema .opt.wrong,body.cinema .tf.wrong{background:#fecaca!important;border:3px solid #b91c1c!important}
body.cinema .tfgrid .tf.correct{background:#f7fbf8!important;border:0!important}
body.cinema .tfgrid .tf.wrong{background:#fdf8f8!important;border:0!important}
body.cinema .tfgrid .tf.correct .tf-text,body.cinema .tfgrid .tf.ok .tf-text{color:#2f4a38!important}
body.cinema .tfgrid .tf.wrong .tf-text,body.cinema .tfgrid .tf.noans .tf-text{color:#6a3a3a!important}
body.cinema .tfgrid .tf{display:grid;align-items:center}
body.cinema .tf-text{min-width:0;padding-right:8px}
body.cinema .tf-flags{display:none}
body.cinema .tf-flags .okmark{margin-left:0;min-width:4.6em;text-align:center}
body.cinema .tf-flags .pickmark{margin-left:0;font-size:.7em}
body.cinema .pickmark{display:inline-block;margin-left:.4em;font-size:.78em;font-weight:900;color:#145bb0}
body.cinema .err{padding:18px 12px;max-width:36rem;margin:12px auto 0;text-align:center}
body.cinema #perr:empty{display:none;margin:0;padding:0}
body.cinema .cinemahost{position:sticky;top:0;z-index:32;display:flex;gap:4px;align-items:center;flex-wrap:nowrap;overflow-x:auto;overflow-y:hidden;-webkit-overflow-scrolling:touch;padding:calc(4px + env(safe-area-inset-top,0px)) 38px 4px 6px;background:#fff;border-bottom:1px solid #c5d6ea;scrollbar-width:thin}
body.cinema .cinemahost[hidden]{display:none!important}
body.cinema .cinema-navrow{display:flex;gap:3px;align-items:center;flex:1 1 8.5rem;min-width:7.5rem;max-width:22rem}
body.cinema .cinema-navrow[hidden]{display:none!important}
body.cinema .cinema-navlab{flex:0 0 auto;font-size:10px;font-weight:800;color:#5b21b6;line-height:1}
body.cinema .cinemahost select{flex:1;min-width:0;max-width:100%;font-size:11px;font-weight:700;padding:2px 4px;min-height:28px;height:28px;border:1px solid #c4b5fd;border-radius:6px;background:#f5f3ff;color:#5b21b6}
body.cinema .cinemahost button{flex:0 0 auto;min-width:28px;min-height:28px;height:28px;border:1px solid #c5d6ea;border-radius:6px;background:#fff;color:#145bb0;font-size:12px;font-weight:800;cursor:pointer}
body.cinema .cinemahost .cinema-tool{min-width:0;padding:0 5px;font-size:11px;white-space:nowrap;height:26px;min-height:26px}
body.cinema .cinemahost button{min-height:26px;height:26px;min-width:26px}
body.cinema .cinemahost button:disabled{opacity:.45;cursor:not-allowed}
body.cinema .cinemahost .spkmsg{display:none}
body.cinema .cinemahost .cinema-tool.on{background:#ede9fe;border-color:#c4b5fd;color:#5b21b6}
body.cinema .cinemahost .cinema-leave{color:#b91c1c;border-color:#fecaca;font-weight:900;margin-left:2px}
@media(max-width:700px){
body.cinema .cinemahost{gap:3px;padding-right:36px}
body.cinema .cinema-navrow{flex:1 1 6.5rem;min-width:6.2rem}
body.cinema .cinemahost .cinema-tool{padding:0 5px;font-size:10px}
}
body.cinema .cinema-peek{margin:0;padding:8px 12px 10px;border-bottom:1px dashed #c4b5fd;background:#f5f3ff;color:#5b21b6;font-size:14px;font-weight:800;max-height:28vh;overflow:auto}
body.cinema .cinema-peek[hidden]{display:none!important}
body.cinema:not(.is-host) .cinema-peek{display:none!important}
body.cinema .cinema-peek-sol{margin-top:6px;font-weight:400;color:#1e293b;font-size:15px;line-height:1.55}
body.cinema .cinema-ai{padding:8px 12px 16px;border-top:1px solid #c5d6ea;background:#f8fbff}
body.cinema .cinema-ai[hidden]{display:none!important}
body.cinema .cinema-ai .reviewout{max-height:42vh;overflow:auto}
body.cinema:has(#cinemaHost:not([hidden])) .cinema-q{padding-top:0;padding-right:0}
body.cinema .qbox{padding-right:12px}
@media(min-width:701px){
body.cinema .qbox{padding-right:12px}
}
.present-host #pCode{display:none;font:800 18px/1.2 ui-monospace,Consolas,monospace;letter-spacing:.1em;padding:4px 8px}
.present-host.has-code #pCode{display:inline-flex;align-items:center}
.present-host #pPrevQuick,.present-host #pNextQuick{display:none;min-width:44px;min-height:40px}
.present-host.has-code #pPrevQuick,.present-host.has-code #pNextQuick{display:inline-flex;align-items:center;justify-content:center;margin-left:0}
.present-host .presentspeak{flex:1 1 100%}
@media(max-width:700px){
.present-host{gap:4px;padding:4px 6px}
.present-host #pStart{flex:1 1 auto;min-height:44px}
.present-host #pCode{font-size:20px}
.present-host #pPrevQuick,.present-host #pNextQuick{min-width:44px;min-height:44px;font-size:16px;padding:6px 10px}
.present-host #navFold{flex:0 0 auto}
.present-host .presentspeak,.present-host #presentBar{flex:1 1 100%;max-height:22vh}
}
@media(orientation:landscape) and (max-height:500px){
.quizacts{position:fixed;left:0;right:0;bottom:0;z-index:90;margin:0;display:flex;flex-wrap:nowrap;gap:8px;padding:6px 8px calc(6px + env(safe-area-inset-bottom,0px));background:#fff;border-top:1px solid var(--line);box-shadow:0 -6px 20px #0f172a18}
.quizacts .btn{flex:1 1 0;min-height:40px;font-size:14px;display:inline-flex;align-items:center;justify-content:center}button.aiPhotoBtn,.nav button.aiPhotoBtn{background:#f59e0b!important;color:#1c1917!important;border:1px solid #b45309!important;font-weight:900!important}.aiphotobox{margin:10px 16px;padding:10px;border:1px solid #7dd3fc;border-radius:10px;background:#fff;color:#19324d}.aiphotobox .rwta{width:100%;min-height:120px;font:13px/1.45 Consolas,ui-monospace,monospace;padding:8px;border:1px solid #7dd3fc;border-radius:8px;box-sizing:border-box}.aiphotobox .success{color:#0d7b35;font-weight:800}.aiphotobox .err{color:#b42318;font-weight:800}#ldvlPhotoFab{position:fixed;right:16px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:2147483001;display:flex;align-items:flex-start}#ldvlPhotoFab[hidden],body.cinema #ldvlPhotoFab{display:none}#ldvlPhotoFab .fabmain{width:58px;height:58px;padding:0;border-radius:50%!important;font-size:26px;box-shadow:0 6px 18px #0005;cursor:pointer}#ldvlPhotoFab .fabhide{margin-left:-16px;width:22px;height:22px;padding:0;border:0;border-radius:50%;background:#334155;color:#fff;font-weight:900;line-height:22px;cursor:pointer}
.body:has(.quizacts){padding-bottom:calc(64px + env(safe-area-inset-bottom,0px))}
}
@media(max-width:1024px){
.field input,.field select,.catsearch input,.catsearch select,.answerbox,input[name=code],.gkey-input{font-size:16px}
}
#ldvlPhotoDock.aiphotobox{position:sticky;top:calc(var(--header-h,56px) + 6px);z-index:40;max-height:calc(100vh - var(--header-h,56px) - 12px);overflow:auto;margin:8px 12px;padding:10px;border:1px solid #93c5fd;border-radius:12px;background:#fff;color:#19324d;box-shadow:0 10px 28px #0f172a22}
.aiphoto-bar{position:sticky;top:0;z-index:2;display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:0 0 8px;background:#fff;border-bottom:1px solid #e2e8f0;margin-bottom:8px}
.aiphoto-bar .btn{font-size:12px;padding:5px 8px}
.aiphoto-dest{display:flex;flex-wrap:wrap;gap:6px;align-items:center;width:100%;font-size:12px;font-weight:700;color:#334155}
.aiphoto-path,.aiphoto-dang{font:12px/1.3 Consolas,ui-monospace,monospace;padding:4px 6px;border:1px solid #cbd5e1;border-radius:6px;color:#0f172a;background:#f8fafc}
.aiphoto-path{flex:1 1 220px;min-width:140px}
.aiphoto-dang{flex:0 1 180px}
.aiphoto-look{border:1px solid #e2e8f0;border-radius:10px;background:#f8fbff;padding:8px}
.aiphoto-look .qcard{margin:8px 0}
.aiphoto-look .rwbar{display:none}
.aiphotobox details{margin-top:8px;border:1px solid #e2e8f0;border-radius:8px;padding:6px 8px;background:#f8fafc}
.aiphotobox summary{cursor:pointer;font-weight:800;color:#0f3d7a}
.aiphotobox .rwta{width:100%;min-height:88px;font:12px/1.4 Consolas,ui-monospace,monospace;padding:8px;border:1px solid #cbd5e1;border-radius:8px;box-sizing:border-box}
.aiphotobox .success{color:#0d7b35;font-weight:800}
.aiphotobox .err{color:#b42318;font-weight:800}

/* Chọn bài: visual hierarchy and compact neutral mobile presentation */
.drawer-panel{width:min(94vw,410px);background:#f7f9fc}
.drawer-head{background:#fff;padding:14px 15px;border-bottom:1px solid #e0e8f0}
.drawer-head b{font-size:16px;font-weight:800;color:#173b60}
.drawer-hint{background:#fff;padding:9px 14px;font-size:11px;line-height:1.45;color:#63778b;margin:0}
.drawer-tree{padding:10px 10px 24px}
.drawer-tree details{border-bottom:0}
.drawer-tree>details{background:#fff;border:1px solid #e1e8f0;border-radius:10px;margin:0 0 9px;overflow:hidden}
.drawer-tree summary{font-size:13px;color:#284763;padding:11px 10px;font-weight:650;line-height:1.4}
.drawer-tree summary::before{color:#2d6db5}
.drawer-tree .drawnest{padding:0 7px 8px}
.drawer-tree .drawchuong{border:1px solid #e0e8f0;border-radius:9px;margin:7px 0;background:#fff;overflow:hidden}
.drawer-tree .drawchuong>summary{background:#eef5fc;font-weight:800;color:#194d82;padding:11px 9px}
.drawer-tree .drawchlink{text-decoration:none!important}
.drawer-tree .drawbais{gap:6px;padding:6px 0}
.drawer-tree .drawbaiwrap{border:1px solid #dbe6f1;border-radius:9px;overflow:hidden;background:#fff;margin:0}
.drawer-tree .drawbaiwrap>summary.drawbai{padding:11px 10px;min-height:45px;line-height:1.35;font-weight:750;background:#fff;color:#26496b;border:0;border-radius:0;font-size:12px}
.drawer-tree .drawbaiwrap[open]>summary.drawbai{background:#eaf3fe;color:#164f91}
.drawer-tree .drawbaiwrap>summary.drawbai.on{background:#176bd3;color:#fff}
.drawer-tree .drawdangs{padding:6px;gap:5px;background:#fafcff}
.drawer-tree .drawdang{background:#fff;border:1px solid #dce6ef;color:#3d5368;border-radius:8px;min-height:40px;padding:8px 9px;font-size:12px;line-height:1.35}
.drawer-tree .drawdang.on{background:#e6f1ff;color:#135ba9;border-color:#7eb5ec;font-weight:800}
.drawer-tree .drawdang .drawn{color:#627990;font-size:11px;white-space:nowrap}
.drawer-tree .drawdang.on .drawn{color:#135ba9}
.drawer-tree .drawdang .drawname{white-space:normal;overflow-wrap:anywhere}
.drawer-tree .drawdang .kindcounts,.drawer-tree .drawdang .kindchips{font-size:10px}
.drawer-search-wrap{background:#fff;padding:10px 12px 5px}
.drawer-search-wrap input{width:100%;min-height:44px;border:1px solid #cbdbe9;border-radius:9px;padding:9px 12px;font:16px/1.35 inherit;color:#163b61;background:#f8fbff}
.drawer-tree .drawer-filter-hidden{display:none!important}
@media(max-width:600px){.drawer-panel{width:min(100vw,410px)}.drawer-tree{padding:8px}.drawer-tree .drawdang{min-height:44px}.drawer-hint{padding:7px 12px}}

/* Simplified main header; secondary actions in an accessible dropdown. */
.topin .clock{display:none!important}
.topin .brand{font-size:16px!important}
.topin .top-tools{position:relative;display:inline-block;flex:0 0 auto}
.topin .top-tools>summary{display:inline-flex;align-items:center;list-style:none;cursor:pointer;color:#fff;background:#ffffff19;border:1px solid #ffffff66;border-radius:8px;padding:8px 12px;font-size:13px;font-weight:700;min-height:38px}
.topin .top-tools>summary::-webkit-details-marker{display:none}
/* Compact anchored actions menu. Explicit text colors override inherited top-bar rules. */
.topin details.top-tools:not([open])>.top-tools-list{display:none!important}
.topin details.top-tools[open]>.top-tools-list{position:absolute!important;top:calc(100% + 10px)!important;right:0!important;left:auto!important;z-index:2147483650!important;display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:7px!important;width:min(490px,calc(100vw - 24px))!important;max-width:calc(100vw - 24px)!important;max-height:min(560px,calc(100dvh - 90px))!important;overflow-y:auto!important;overscroll-behavior:contain;background:#fff!important;color:#153457!important;padding:12px!important;border:1px solid #cfdbeb!important;border-radius:16px!important;box-shadow:0 18px 44px #071f3840!important;box-sizing:border-box!important}
.topin details.top-tools .top-tools-list>a,.topin details.top-tools .top-tools-list>button{display:flex!important;align-items:center!important;justify-content:flex-start!important;white-space:normal!important;overflow-wrap:anywhere!important;text-align:left!important;min-width:0!important;min-height:48px!important;width:100%!important;margin:0!important;border:1px solid #e2eaf4!important;border-radius:10px!important;background:#f5f8fd!important;color:#163c66!important;-webkit-text-fill-color:#163c66!important;text-decoration:none!important;padding:11px 13px!important;font:700 14px/1.45 Arial,sans-serif!important;letter-spacing:normal!important;opacity:1!important;visibility:visible!important}
.topin details.top-tools .top-tools-list>a:hover,.topin details.top-tools .top-tools-list>button:hover{background:#e8f2ff!important;border-color:#97bce6!important;color:#0b5198!important}
.topin details.top-tools .top-tools-list>a:focus-visible,.topin details.top-tools .top-tools-list>button:focus-visible{outline:3px solid #f5b932!important;outline-offset:1px}
.topin details.top-tools[open]>summary{background:#ffffff36;border-color:#bedcff}
.mobile-nav-only{display:none!important}
@media(max-width:760px){
 .top{position:sticky!important;top:0!important}
 .topin{display:flex!important;flex-wrap:wrap!important;align-items:center!important;gap:6px!important;padding:6px 10px!important;min-height:50px!important;box-sizing:border-box!important}
 .topin .brandbox{flex:1 1 0!important;min-width:0!important;max-width:none!important;text-align:left!important}
 .topin .brand{font-size:clamp(12px,3.6vw,16px)!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}
 .topin .brandbai{font-size:12px!important;padding:4px 6px!important;margin-left:4px!important}
 .topin .sub,.topin .clock,.topin .whobar,.topin .adminjump,
 .topin .examWarehouseQuickLink,.topin #htmlWarehouseQuickLink{display:none!important}
 .topin #ldvlNavToggle{margin-left:auto!important;flex:0 0 auto!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;min-width:46px!important;min-height:42px!important;padding:7px 10px!important;font-size:0!important}
 .topin #ldvlNavToggle::after{content:'☰ Menu';font-size:14px;font-weight:800;color:white}
 .top:not(.nav-open) #ldvlNav{display:none!important}
 .top.nav-open #ldvlNav{display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;align-items:stretch!important;gap:7px!important;width:100%!important;flex:0 0 100%!important;max-height:calc(100dvh - 76px)!important;overflow:auto!important;padding:10px 0 6px!important;box-sizing:border-box!important}
 .top.nav-open #ldvlNav>a,.top.nav-open #ldvlNav>button,
 .top.nav-open #ldvlNav>details{display:flex!important;align-items:center!important;justify-content:center!important;min-width:0!important;min-height:45px!important;width:100%!important;box-sizing:border-box!important;margin:0!important;padding:9px 10px!important;font-size:13px!important;text-align:center!important;white-space:normal!important;line-height:1.35!important;text-decoration:none!important}
 .top.nav-open #ldvlNav>details>summary{width:100%!important;justify-content:center!important;box-sizing:border-box!important}
 .top.nav-open #ldvlNav .mobile-nav-only{display:flex!important}
 .topin details.top-tools[open]>.top-tools-list{position:fixed!important;top:calc(62px + env(safe-area-inset-top,0px))!important;right:8px!important;left:8px!important;width:auto!important;max-width:none!important;grid-template-columns:1fr!important;max-height:calc(100dvh - 80px)!important}
 .topin .regline{display:none!important}
}
@media(max-width:370px){.topin .brand{font-size:12px!important}.topin .brandbai{font-size:11px!important}}


/* Question-first responsive navigation: align with JS mobile cutoff at 1024px. */
@media(max-width:1024px){
 .top{position:sticky!important;top:0!important}
 .topin{display:flex!important;flex-wrap:nowrap!important;overflow:visible!important;align-items:center!important;gap:6px!important;padding:4px 8px!important;min-height:44px!important;box-sizing:border-box!important}
 .topin .brandbox{display:block!important;order:1!important;flex:1 1 0!important;min-width:0!important;max-width:none!important;height:auto!important;min-height:36px!important;padding:4px!important;border:0!important;background:transparent!important;text-align:left!important}
 .topin .brand{font-size:clamp(12px,3vw,16px)!important;line-height:1.15!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}
 .topin .brandbai{font-size:11px!important;margin-left:3px!important;padding:3px 5px!important}
 .topin .sub,.topin .clock,.topin .whobar,.topin .adminjump,.topin .examWarehouseQuickLink,.topin #htmlWarehouseQuickLink,.topin .regline{display:none!important}
 .topin #ldvlNavToggle{display:inline-flex!important;order:2!important;flex:0 0 auto!important;align-items:center!important;justify-content:center!important;min-width:66px!important;min-height:38px!important;margin-left:auto!important;padding:6px 9px!important;font-size:0!important}
 .topin #ldvlNavToggle::after{content:'☰ Menu';font-size:13px!important;color:#fff!important;font-weight:800}
 .topin .nav,.topin .top.nav-open .nav,.topin .top:not(.nav-open) .nav{flex-basis:auto!important}
 .top:not(.nav-open) #ldvlNav{display:none!important}
 .top.nav-open #ldvlNav{position:fixed!important;display:grid!important;grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:8px!important;top:calc(46px + env(safe-area-inset-top,0px))!important;left:8px!important;right:8px!important;width:auto!important;max-height:calc(100dvh - 58px)!important;overflow-y:auto!important;overscroll-behavior:contain!important;padding:12px!important;background:#153b6a!important;border:1px solid #6986b1!important;border-radius:13px!important;box-shadow:0 14px 35px #031a3455!important;z-index:2147483650!important;box-sizing:border-box!important}
 .top.nav-open #ldvlNav>a,.top.nav-open #ldvlNav>button,.top.nav-open #ldvlNav>details{display:flex!important;width:100%!important;min-width:0!important;min-height:44px!important;height:auto!important;align-items:center!important;justify-content:center!important;margin:0!important;padding:9px!important;white-space:normal!important;font-size:13px!important;text-align:center!important;box-sizing:border-box!important}
 .top.nav-open #ldvlNav .mobile-nav-only{display:flex!important}
 .topin details.top-tools[open]>.top-tools-list{position:fixed!important;top:calc(48px + env(safe-area-inset-top,0px))!important;left:8px!important;right:8px!important;max-height:calc(100dvh - 62px)!important;overflow-y:auto!important}
 .wrap{padding-top:6px!important}
}
@media(max-width:420px){.topin .brand{font-size:12px!important}.topin .brandbai{font-size:10px!important}}

.view-switch-form{display:inline-flex;flex:0 0 auto;margin:0}
.view-switch-button{min-height:38px;border:1px solid #f0d69a;background:#f8d67a;color:#17314d;border-radius:9px;padding:7px 11px;font:800 13px/1.2 Arial;white-space:nowrap;cursor:pointer}
@media(max-width:1024px){.topin>.view-switch-form{order:3;flex:0 0 auto}.view-switch-button{font-size:11px;min-height:35px;padding:6px 8px}.topin:has(.view-switch-form){flex-wrap:wrap!important}.topin>.view-switch-form{margin-left:auto}}

/* VIP question workspace: progressive disclosure, readable measure */
.vip-practice-wrap{max-width:none!important;width:100%!important;margin:0!important;padding:8px 12px 16px!important}
.vip-practice-wrap>.panel{border:1px solid #d8e3f0!important;border-radius:13px!important;overflow:visible!important;box-shadow:0 3px 16px #153c6810;background:#fff}
.vip-practice-wrap .practice-filters{border:1px solid #d5e3f0;border-radius:10px;margin-bottom:10px;background:#fff}
.vip-practice-wrap .practice-filters>summary,.vip-practice-wrap .practice-questions>summary{list-style:none;cursor:pointer;padding:10px 14px;font:750 13px/1.45 Segoe UI,Arial,sans-serif;color:#1c5a99;min-height:43px}
.vip-practice-wrap summary::-webkit-details-marker{display:none}
.vip-practice-wrap .practice-filters>summary:before,.vip-practice-wrap .practice-questions>summary:before{content:'▸ ';font-weight:900}
.vip-practice-wrap .practice-filters[open]>summary:before,.vip-practice-wrap .practice-questions[open]>summary:before{content:'▾ '}
.vip-practice-wrap .practice-filters .subnav,.vip-practice-wrap .practice-filters .dangtabs,.vip-practice-wrap .practice-filters .kindtabs{position:static!important;margin:0 8px 7px!important;border-radius:8px}
.vip-practice-wrap .practice-questions{border:1px solid #dbe7f2;background:#f8fbff;border-radius:9px;margin:0 0 12px}
.vip-practice-wrap .practice-questions .palette{margin:0 7px 8px!important}
.vip-practice-wrap .quiztop{display:flex!important;align-items:center;flex-wrap:wrap;gap:6px 14px;padding:10px 14px!important;border-radius:12px 12px 0 0;background:#f3f8fe!important;color:#204a72!important}
.vip-practice-wrap .quiztop .quizstat{margin-left:auto;font-weight:700}
.vip-practice-wrap .quiztop .qzoombar{margin-left:0}
.vip-practice-wrap .body{padding:12px 14px!important}
.vip-practice-wrap .qbox{padding:18px 20px!important;border:1px solid #dce6f0!important;border-radius:11px!important;background:#fff;line-height:1.55}
.vip-practice-wrap .qtext{line-height:1.6!important}
.vip-practice-wrap .opt{border:1px solid #d6e2ee!important;border-radius:9px!important;padding:.65em .9em!important;margin:.5em 0!important;line-height:1.5!important}
.vip-practice-wrap .opt:has(input:checked){border-color:#166acc!important;background:#eef6ff!important}
.vip-practice-wrap .quizacts{padding:12px 0 3px!important;gap:9px!important}
.vip-practice-wrap .quizacts .btn{min-height:42px;padding:9px 16px!important}
.vip-practice-wrap mjx-container[jax="CHTML"][display="true"]{max-width:100%;overflow-x:auto}
@media(max-width:700px){
 .wrap,.panel,.body,.questions,.qcard,.qheadline,.qstem,.opts,.opt{max-width:100%;min-width:0}
 .qstem,.opt{overflow-wrap:anywhere;word-break:break-word;white-space:normal}
 .qcard .solution,.solution{overflow-x:auto;word-break:normal;overflow-wrap:break-word}
 mjx-container{word-break:normal!important;overflow-wrap:normal!important;white-space:nowrap!important}
 mjx-container[display="true"]{display:block!important;max-width:100%;overflow-x:auto;overflow-y:hidden}
 .opt{display:block!important}
 .qhead{flex-wrap:wrap!important}
 .qhead>*{min-width:0;max-width:100%}
}
@media(max-width:700px){
 .vip-practice-wrap{padding:6px!important}
 .vip-practice-wrap .quiztop{padding:8px 9px!important;gap:5px 8px!important}
 .vip-practice-wrap .quiztop .quizstat{margin-left:0}
 .vip-practice-wrap .body{padding:8px!important}
 .vip-practice-wrap .qbox{padding:11px!important}
 .vip-practice-wrap .qtext{line-height:1.55!important}
 .vip-practice-wrap .opt{min-height:48px;margin:6px 0!important}
 .vip-practice-wrap .quizacts .btn{min-height:46px}
}

.vip-practice-wrap .quiztop{display:flex!important;flex-wrap:nowrap!important;gap:8px!important;min-height:54px;align-items:center;padding:7px 12px!important}
.vip-practice-wrap .quiztop>span:first-child{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px}
.vip-practice-wrap .quiztop>span:first-child .quizdang{display:none!important}
.vip-practice-wrap .quiztop .qzoombar{display:inline-flex;flex:0 0 auto;gap:3px;align-items:center}
.vip-practice-wrap .quiztop .qzoombar .btn{padding:5px 8px!important}
.vip-practice-wrap .quiztop .qzoombar #qZmFit{font-size:11px}
.vip-practice-wrap .quiztop .quizstat{margin-left:0!important;flex:0 0 auto;white-space:nowrap;font-size:12px}
.vip-practice-wrap .body>.practice-filters,.vip-practice-wrap .body>.practice-questions{display:inline-block;vertical-align:top;width:calc(50% - 4px);margin:0 4px 9px 0!important}
.vip-practice-wrap .body>.practice-filters>summary,.vip-practice-wrap .body>.practice-questions>summary{font-size:12px;padding:8px 10px;min-height:40px}
.vip-practice-wrap .body>.practice-filters[open],.vip-practice-wrap .body>.practice-questions[open]{display:block;width:100%}
@media(max-width:700px){
.vip-practice-wrap .quiztop{gap:4px!important;padding:6px!important}
.vip-practice-wrap .quiztop>span:first-child{font-size:12px;max-width:100%}
.vip-practice-wrap .quiztop .qid{display:none}
.vip-practice-wrap .quiztop .qzoombar #qZmFit,.vip-practice-wrap .quiztop .qzoombar #qzoomlab{display:none}
.vip-practice-wrap .quiztop .qzoombar .btn{min-width:32px;padding:5px!important}
.vip-practice-wrap .quiztop .quizstat{font-size:11px}
.vip-practice-wrap .body>.practice-filters,.vip-practice-wrap .body>.practice-questions{width:calc(50% - 4px)}
}

.vip-practice-wrap .quiztop{flex-wrap:wrap!important;position:relative;gap:6px 10px!important}
.vip-practice-wrap .vip-inline-nav{display:flex;gap:5px;align-items:center;flex:0 0 auto;margin-left:auto}
.vip-practice-wrap .vip-inline-nav details{display:block!important;width:auto!important;margin:0!important;position:relative;background:transparent!important;border:0!important}
.vip-practice-wrap .vip-inline-nav summary{display:block;white-space:nowrap;list-style:none;padding:7px 9px!important;min-height:35px!important;border:1px solid #bfd3e7;border-radius:8px;background:#fff;font-size:12px!important;cursor:pointer;color:#155b9f}
.vip-practice-wrap .vip-inline-nav summary::-webkit-details-marker{display:none}
.vip-practice-wrap .vip-inline-nav .subnav,.vip-practice-wrap .vip-inline-nav .dangtabs,.vip-practice-wrap .vip-inline-nav .kindtabs,.vip-practice-wrap .vip-inline-nav .palette{position:relative!important;top:auto!important;margin:5px 0!important}
.vip-practice-wrap .vip-inline-nav details[open]{z-index:90}
.vip-practice-wrap .vip-inline-nav details[open]>.subnav,.vip-practice-wrap .vip-inline-nav details[open]>.palette{background:#fff}
.vip-practice-wrap .vip-inline-nav details[open]{background:#fff!important}
.vip-practice-wrap .vip-inline-nav .practice-filters[open],.vip-practice-wrap .vip-inline-nav .practice-questions[open]{position:static}
 .vip-practice-wrap .vip-inline-nav .practice-filters[open]>.vip-filter-panel,.vip-practice-wrap .vip-inline-nav .practice-questions[open]>.palette{position:absolute;z-index:100;left:10px;right:10px;top:100%;background:white;border:1px solid #d6e3f0;border-radius:9px;box-shadow:0 12px 24px #102b4c25;padding:8px;max-height:55vh;overflow:auto}
@media(max-width:700px){.vip-practice-wrap .quiztop{gap:4px!important}.vip-practice-wrap .vip-inline-nav{width:auto;gap:3px}.vip-practice-wrap .vip-inline-nav summary{font-size:11px!important;padding:5px!important}.vip-practice-wrap .quizstat{display:none!important}}

.vip-practice-wrap .quiztop{display:grid!important;grid-template-columns:minmax(0,1fr) auto auto auto;align-items:center;gap:6px;flex-wrap:nowrap!important}
.vip-practice-wrap .quiztop>span:first-child{grid-column:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.vip-practice-wrap .quiztop>.qzoombar{grid-column:2;margin:0!important;display:flex!important;flex-wrap:nowrap!important}
.vip-practice-wrap .quiztop>.quizstat{grid-column:3;margin:0!important;white-space:nowrap}
.vip-practice-wrap .quiztop>.vip-inline-nav{grid-column:4;margin:0!important;justify-self:end;display:flex!important;flex-wrap:nowrap!important}
.vip-practice-wrap .vip-inline-nav summary{white-space:nowrap;min-width:105px;text-align:center}
@media(max-width:760px){
.vip-practice-wrap .quiztop{grid-template-columns:minmax(0,1fr) auto auto;gap:4px}
.vip-practice-wrap .quiztop>.quizstat{display:none!important}
.vip-practice-wrap .quiztop>.vip-inline-nav{grid-column:3}
.vip-practice-wrap .vip-inline-nav summary{min-width:0;max-width:80px;overflow:hidden;text-overflow:ellipsis}
}
@media(max-width:420px){
.vip-practice-wrap .quiztop{grid-template-columns:minmax(0,1fr) auto}
.vip-practice-wrap .quiztop>.vip-inline-nav{grid-column:1/-1;justify-self:end}
}

/* Prevent opened question selector from expanding the VIP header grid. */
.vip-practice-wrap .quiztop{align-items:center!important;align-content:center!important}
.vip-practice-wrap .quiztop>.vip-inline-nav{align-self:center!important;min-width:0;align-items:center!important}
.vip-practice-wrap .vip-inline-nav details,.vip-practice-wrap .vip-inline-nav details[open],.vip-practice-wrap .vip-inline-nav .practice-filters[open],.vip-practice-wrap .vip-inline-nav .practice-questions[open]{position:relative!important;display:block!important;width:auto!important;height:auto!important;min-height:0!important;align-self:center!important;background:transparent!important}
.vip-practice-wrap .vip-inline-nav .practice-questions>.palette,.vip-practice-wrap .vip-inline-nav .practice-filters>.vip-filter-panel{display:none!important}
.vip-practice-wrap .vip-inline-nav .practice-questions[open]>.palette,.vip-practice-wrap .vip-inline-nav .practice-filters[open]>.vip-filter-panel{display:block!important;position:absolute!important;z-index:250!important;top:calc(100% + 7px)!important;right:0!important;left:auto!important;width:min(440px,calc(100vw - 32px))!important;min-width:280px!important;max-height:min(56vh,460px)!important;overflow-y:auto!important;overflow-x:hidden!important;margin:0!important;padding:12px!important;border:1px solid #ccdced!important;border-radius:11px!important;box-shadow:0 14px 30px #142f4c30!important;background:white!important;box-sizing:border-box!important}
.vip-practice-wrap .vip-inline-nav .practice-questions .pitems{display:flex!important;flex-wrap:wrap!important;gap:6px!important;max-width:100%!important}
.vip-practice-wrap .vip-inline-nav .practice-questions .pdang{overflow-wrap:anywhere!important}
.vip-practice-wrap .quiztop .vip-inline-nav summary{height:38px!important;display:flex!important;justify-content:center!important;align-items:center!important}
@media(max-width:520px){.vip-practice-wrap .vip-inline-nav .practice-questions[open]>.palette,.vip-practice-wrap .vip-inline-nav .practice-filters[open]>.vip-filter-panel{width:min(320px,calc(100vw - 20px))!important;min-width:0!important}}

/* Compact chooser: hierarchy without nested bulky cards */
.drawer-panel{width:min(94vw,390px)!important}
.drawer-head{padding:10px 12px!important}
.drawer-hint{display:none!important}
.drawer-search-wrap{padding:8px 10px!important}
.drawer-search-wrap input{min-height:40px!important}
.drawer-tree{padding:5px 8px 18px!important}
.drawer-tree>details{border:0!important;border-bottom:1px solid #e3eaf2!important;border-radius:0!important;margin:0!important;background:transparent!important;overflow:visible!important}
.drawer-tree>details>summary{padding:9px 8px!important;font-size:13px!important}
.drawer-tree .drawnest{padding:0 0 3px 9px!important}
.drawer-tree .drawchuong{margin:2px 0!important;border:0!important;border-radius:0!important;background:transparent!important;overflow:visible!important}
.drawer-tree .drawchuong>summary{background:transparent!important;color:#194a79!important;font-size:12px!important;padding:8px 6px!important;border-bottom:1px solid #e5ecf3!important}
.drawer-tree .drawbais{padding:2px 0 6px!important;gap:0!important}
.drawer-tree .drawbaiwrap{border:0!important;border-bottom:1px solid #e7edf4!important;border-radius:0!important;overflow:visible!important;margin:0!important;box-shadow:none!important}
.drawer-tree .drawbaiwrap>summary.drawbai{min-height:40px!important;padding:8px 7px!important;border:0!important;border-radius:5px!important;background:transparent!important;color:#264b6c!important;font-size:12px!important;line-height:1.35!important}
.drawer-tree .drawbaiwrap[open]>summary.drawbai{background:#edf5ff!important;color:#115a9d!important}
.drawer-tree .drawbaiwrap>summary.drawbai.on{background:#dfedff!important;color:#1158a0!important}
.drawer-tree .drawdangs{background:transparent!important;padding:3px 0 7px 7px!important;gap:2px!important}
.drawer-tree .drawdang{border:0!important;border-left:2px solid #e0e8f1!important;border-radius:0!important;background:transparent!important;padding:6px 8px!important;min-height:36px!important;font-size:11px!important;line-height:1.35!important;color:#526578!important}
.drawer-tree .drawdang.on{border-left-color:#176bd3!important;background:#edf5ff!important;color:#145aa5!important}
.drawer-tree .drawdang .drawn{font-size:10px!important}
.drawer-tree .drawbai .drawn{font-weight:700!important;font-size:11px!important}

.vip-practice-wrap .practice-admin-ai{display:flex;flex-wrap:wrap;gap:7px;margin:0 0 10px;padding:0}
.vip-practice-wrap .practice-admin-ai a{display:inline-flex;align-items:center;justify-content:center;padding:8px 11px;min-height:38px;border:1px solid #b9d5f4;border-radius:8px;background:#f1f7ff;color:#175b9b;font:700 12px/1.3 Segoe UI,Arial,sans-serif}
.vip-practice-wrap .practice-admin-ai a:hover{background:#e2efff}
@media(max-width:700px){.vip-practice-wrap .practice-admin-ai{display:grid;grid-template-columns:1fr 1fr;gap:5px}.vip-practice-wrap .practice-admin-ai a{padding:7px;font-size:11px}.vip-practice-wrap .practice-admin-ai a:first-child{grid-column:1/-1}}

/* Presentation controls must participate in document flow, never obscure editors. */
.present-host,#presentHost{position:relative!important;top:auto!important;bottom:auto!important;left:auto!important;right:auto!important;z-index:2!important;max-width:100%;height:auto;max-height:none!important;overflow:visible!important;box-shadow:none!important;margin:8px 0!important}
.present-host #presentBar{max-height:260px!important;overflow-y:auto!important;overflow-x:auto!important;flex:1 1 100%;overscroll-behavior:contain}
.present-host.is-folded #presentBar{display:none!important}
.present-host .present-details{position:static!important;transform:none!important}
@media(max-width:760px){.present-host{gap:5px!important;padding:6px!important}.present-host .btn{white-space:normal!important;font-size:12px!important}.present-host #presentBar{max-height:40vh!important}}
"""

GEMINI_CLIENT_JS = r"""<script>
window.LDVL_GKEY='ldvlGeminiKey';
window.LDVL_GKEYS='ldvlGeminiKeys';
window.LDVL_GKEYFOLD='ldvlGeminiKeysFolded';
function ldvlGetGeminiKeys(){var arr=['','',''];try{var raw=localStorage.getItem(LDVL_GKEYS);if(raw){var j=JSON.parse(raw);if(Array.isArray(j)){for(var i=0;i<3;i++)arr[i]=String(j[i]||'').trim()}}if(!arr[0]){var old=(localStorage.getItem(LDVL_GKEY)||'').trim();if(old)arr[0]=old}}catch(e){}return arr}
function ldvlFilledKeys(arr){arr=arr||ldvlGetGeminiKeys();return arr.filter(function(k){return String(k||'').trim().length>=20})}
function ldvlKeysWantFold(){try{var v=localStorage.getItem(LDVL_GKEYFOLD);if(v==='0')return false;if(v==='1')return true}catch(e){}return ldvlFilledKeys().length>0}
function ldvlApplyKeyFold(){var fold=ldvlKeysWantFold();document.querySelectorAll('#gemini-key').forEach(function(box){box.classList.toggle('gkey-collapsed',fold);var btn=box.querySelector('.gkeyfold');if(btn)btn.textContent=fold?'▶ Mở rộng':'▼ Thu nhỏ'})}
function ldvlToggleGeminiKeys(){var box=document.getElementById('gemini-key');if(!box)return;var next=!box.classList.contains('gkey-collapsed');try{localStorage.setItem(LDVL_GKEYFOLD,next?'1':'0')}catch(e){}ldvlApplyKeyFold()}
function ldvlReadKeyInputs(){var arr=ldvlGetGeminiKeys();document.querySelectorAll('.gkey-input').forEach(function(el){var i=parseInt(el.getAttribute('data-i'),10);if(i>=0&&i<3)arr[i]=String(el.value||'').trim()});return arr}
function ldvlFillGeminiInputs(){var arr=ldvlGetGeminiKeys();document.querySelectorAll('.gkey-input').forEach(function(el){var i=parseInt(el.getAttribute('data-i'),10);if(!(i>=0&&i<3))i=0;if(!String(el.value||'').trim())el.value=arr[i]||''});var n=ldvlFilledKeys(arr).length;var st=document.getElementById('gkey-status');if(st)st.textContent=n?('✅ Đã có '+n+'/3 key trên máy này.'):'⚠️ Chưa có key — dán 1–3 ô rồi bấm Lưu.';ldvlApplyKeyFold()}
function ldvlSaveGeminiKey(){var arr=ldvlReadKeyInputs();var n=ldvlFilledKeys(arr).length;if(!n){alert('Dán ít nhất 1 Gemini API key (thường bắt đầu bằng AIza) vào các ô Key 1–3.');return false}try{localStorage.setItem(LDVL_GKEYS,JSON.stringify(arr));if(arr[0])localStorage.setItem(LDVL_GKEY,arr[0]);localStorage.setItem(LDVL_GKEYFOLD,'1')}catch(e){}ldvlFillGeminiInputs();alert('Đã lưu '+n+' key Gemini trên trình duyệt này.');return true}
function ldvlEscAi(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function ldvlAiNl(s){return ldvlEscAi(s).replace(/\n/g,'<br>')}
function ldvlAiVerdict(chunk){
  var head=String(chunk||'').split(/Lý do/i)[0]||'';
  var m=head.match(/học sinh chọn[\s\S]{0,80}?[:：]\s*(đúng|sai)\b/i);
  if(!m) m=head.match(/[:：]\s*(đúng|sai)\s*[\.!]?\s*$/i);
  if(!m) return '';
  return m[1].toLowerCase()==='đúng'?'ok':'bad';
}
function ldvlSplitOpts(p){
  var bits=String(p||'').split(/\n(?=(?:[-*•]\s*)?(?:\*\*)?(?:Phương án\s+)?[A-D][\.\):]\s)/i);
  return bits.map(function(x){return x.replace(/^\s*[-*•]\s*/,'').trim()}).filter(Boolean);
}
function ldvlSplitAi(t){
  t=String(t||'').replace(/\r\n/g,'\n').trim();
  if(!t) return [];
  var parts=t.split(/\n(?=(?:PHÂN TÍCH ĐỀ|ĐÁP ÁN VÀ ĐỐI CHIẾU|NHẬN ĐỊNH|LỖI DỄ NHẦM|GIẢI THÍCH|KẾT QUẢ|LỜI GIẢI|ĐÁP ÁN ĐÚNG:|Ý\s*\d+\s*[).]))/i);
  if(parts.length<2 && t.length>450) parts=t.split(/\n{2,}/);
  var out=[];
  parts.forEach(function(p){
    p=p.trim();
    if(!p) return;
    var bits=ldvlSplitOpts(p);
    if(bits.length>1) bits.forEach(function(b){out.push(b);});
    else out.push(p);
  });
  return out;
}
function ldvlFmtAi(t){
  var parts=ldvlSplitAi(t);
  if(!parts.length) return '';
  return parts.map(function(p){
    var cls=ldvlAiVerdict(p);
    var inner=ldvlAiNl(p).replace(/^(<br>)+/,'').replace(/(<br>)+$/,'');
    var isOpt=/^\s*(?:\*\*)?(?:Phương án\s+)?[A-D][\.\):]/i.test(p);
    var kind=/^\s*Ý\s*\d+/.test(p)?'ai-y':(isOpt?'ai-sec ai-opt':'ai-sec');
    if(cls==='ok') inner=inner.replace(/^Ý\s*\d+\s*[).]/,function(x){return '<span class="ai-tag">✅ '+x+'</span>'});
    else if(cls==='bad') inner=inner.replace(/^Ý\s*\d+\s*[).]/,function(x){return '<span class="ai-tag">❌ '+x+'</span>'});
    return '<div class="'+kind+(cls?' '+cls:'')+'">'+inner+'</div>';
  }).join('');
}
function ldvlGeminiMiniHtml(title){title=title||'🤖 Nạp Key Gemini';return '<div class="review" id="gemini-key"><div class="gkeyhead"><b>'+title+'</b><button type="button" class="btn gkeyfold" onclick="ldvlToggleGeminiKeys()">▼ Thu nhỏ</button></div><div class="muted" id="gkey-status"></div><div class="gkeybody"><p><a class="gkeylink" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">🔗 Lấy key miễn phí tại Google AI Studio</a></p><p class="muted">Tạo tối đa 3 key rồi dán vào 3 ô cạnh nhau. Key chỉ lưu trên trình duyệt này.</p><div class="gkeygrid"><div class="gkeycell"><label>Key 1</label><input class="gkey-input" data-i="0" type="password" autocomplete="off" placeholder="AIza... key 1"></div><div class="gkeycell"><label>Key 2</label><input class="gkey-input" data-i="1" type="password" autocomplete="off" placeholder="AIza... key 2"></div><div class="gkeycell"><label>Key 3</label><input class="gkey-input" data-i="2" type="password" autocomplete="off" placeholder="AIza... key 3"></div></div><div class="gkeyrow"><button type="button" class="btn primary" onclick="ldvlSaveGeminiKey()">💾 Lưu 3 key</button><button type="button" class="btn" onclick="ldvlPingGemini()">🧪 Thử key</button></div><div id="gkey-ping" class="reviewout"></div></div></div>'}
async function ldvlGeminiReview(payload,outEl){
  if(!outEl)return;
  var keys=ldvlFilledKeys(ldvlReadKeyInputs());
  if(!keys.length){outEl.innerHTML='<span class="err">Hãy dán Key Gemini vào 1–3 ô rồi bấm Lưu. Link lấy key: <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.</span>';return}
  try{localStorage.setItem(LDVL_GKEYS,JSON.stringify(ldvlReadKeyInputs()));localStorage.setItem(LDVL_GKEY,keys[0])}catch(e){}
  outEl.textContent='⏳ Gemini đang phản biện...';
  var body=Object.assign({},payload||{},{api_key:keys[0],api_keys:keys,model:'gemini-2.5-flash'});
  try{
    var r=await fetch('/api/gemini/review_student',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)});
    var d=await r.json();
    if(d.ok){
      outEl.innerHTML=ldvlFmtAi(d.text);
      var done=function(){if(window.ldvlSpeak&&window.ldvlSpeak.mountChunks)window.ldvlSpeak.mountChunks(outEl);if(window.ldvlSpeak&&window.ldvlSpeak.bind)window.ldvlSpeak.bind();};
      var p=window.ldvlTypeset?ldvlTypeset(outEl):null;
      if(p&&typeof p.then==='function') p.then(done, done); else {if(window.ldvlTypeset)ldvlTypeset(outEl); done();}
    }
    else outEl.innerHTML='<span class="err">'+ldvlFmtAi(d.error||'Lỗi Gemini')+'</span>';
  }catch(e){outEl.innerHTML='<span class="err">'+ldvlFmtAi(e.message||e)+'</span>';}
}
async function ldvlPingGemini(){
  var out=document.getElementById('gkey-ping')||document.getElementById('aiout');
  if(!out)return;
  var keys=ldvlFilledKeys(ldvlReadKeyInputs());
  if(!keys.length){out.innerHTML='<span class="err">Chưa có key. Lấy tại <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a>.</span>';return}
  out.textContent='⏳ Đang thử '+keys.length+' key...';
  try{
    var r=await fetch('/api/gemini/ping',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({api_keys:keys,api_key:keys[0]})});
    var d=await r.json();
    out.innerHTML=(d.ok?'<span class="success">':'<span class="err">')+ldvlFmtAi(d.text||d.error||'')+'</span>';
  }catch(e){out.innerHTML='<span class="err">'+ldvlFmtAi(e.message||e)+'</span>';}
}
document.addEventListener('DOMContentLoaded',ldvlFillGeminiInputs);
</script>"""

def gemini_panel_html(extra=''):
    return (
        "<div class='review' id='gemini-key'>"
        "<div class='gkeyhead'><b>🤖 Nạp Key Gemini</b>"
        "<button type='button' class='btn gkeyfold' onclick='ldvlToggleGeminiKeys()'>▼ Thu nhỏ</button></div>"
        "<div class='muted' id='gkey-status'></div>"
        "<div class='gkeybody'>"
        "<p><a class='gkeylink' href='https://aistudio.google.com/apikey' target='_blank' rel='noopener'>🔗 Lấy key miễn phí tại Google AI Studio</a></p>"
        "<p class='muted'>Mở link trên → Create API key → dán vào 3 ô cạnh nhau (có thể chỉ điền 1 ô). Key chỉ lưu trên trình duyệt này.</p>"
        "<div class='gkeygrid'>"
        "<div class='gkeycell'><label>Key 1</label><input class='gkey-input' data-i='0' type='password' autocomplete='off' placeholder='AIza... key 1'></div>"
        "<div class='gkeycell'><label>Key 2</label><input class='gkey-input' data-i='1' type='password' autocomplete='off' placeholder='AIza... key 2'></div>"
        "<div class='gkeycell'><label>Key 3</label><input class='gkey-input' data-i='2' type='password' autocomplete='off' placeholder='AIza... key 3'></div>"
        "</div>"
        "<div class='gkeyrow'><button type='button' class='btn primary' onclick='ldvlSaveGeminiKey()'>💾 Lưu 3 key</button>"
        "<button type='button' class='btn' onclick='ldvlPingGemini()'>🧪 Thử key</button></div>"
        "<div id='gkey-ping' class='reviewout'></div></div>" + extra + "</div>"
    )

def _class_label(m) -> str:
    try:
        import membership as _pkg
        return _pkg.scope_label(m)
    except Exception:
        pass
    raw = str((m or {}).get("class") or (m or {}).get("grade") or "").strip()
    if not raw:
        return ""
    low = raw.casefold()
    if low.startswith("lớp") or low.startswith("lop"):
        return raw
    return "Lớp " + raw

def _who_chip(text: str, extra: str = "") -> str:
    label = text + (f" · {extra}" if extra else "")
    return (
        f"<span class='who' title='{html.escape(label, quote=True)}'>"
        f"{html.escape(label)}</span>"
    )

def page(title: str, body: str, cinema: bool = False) -> Response:
    role = session.get("role")
    nav = [
        "<button type='button' class='navback' onclick=\"if(history.length>1)history.back();else location.href='/member'\" title='Quay lại'>←</button>",
        "<a href='/member' title='Mục lục'>📚</a>",
    ]
    who = ""
    admin_jump = ""
    admin_ui = role == "admin"
    try:
        admin_ui = (admin_ui or can_manage_bank()) and not admin_student_preview()
    except Exception:
        pass
    is_preview = admin_student_preview()
    is_teacher_account = has_full_bank_access()
    if is_teacher_account:
        if not session.get('view_switch_csrf'):
            session['view_switch_csrf'] = secrets.token_urlsafe(24)
        preview_target = 'admin' if is_preview else 'student'
        switch_name = '↩ Về quản trị' if is_preview else '👨‍🎓 Xem như học sinh'
        preview_form = ("<form method='post' action='/member/switch-view' class='view-switch-form'>"
                        "<input type='hidden' name='csrf' value='" + html.escape(session['view_switch_csrf'],quote=True) + "'>"
                        "<input type='hidden' name='mode' value='" + preview_target + "'>"
                        "<button type='submit' class='view-switch-button'>" + switch_name + "</button></form>")
    else:
        preview_form = ''
    if is_preview:
        who = "<span class='who' style='color:#fff'>👨‍🎓 Chế độ học sinh</span>"
        nav.append("<a href='/member'>📚 Bài học</a>")
    elif admin_ui:
        who = (
            "<a class='who' href='/admin/members' title='Quản lý thành viên'>🔐 ADMIN</a>"
        )
        out_href = "/admin/logout" if role == "admin" else "/member/logout"
        nav += [
            "<a href='/admin' title='Quản trị'>🏠 Quản trị</a>",
            "<details class='top-tools'><summary>☰ Công cụ</summary><div class='top-tools-list'>",
            "<a href='/member/exam'>📝 Soạn đề / Trộn đề</a>",
            "<a href='/member/ai'>🤖 Gemini</a>",
            "<a href='/member/race'>🏁 Thi đua luyện đề</a>",
            "<a href='/xem'>📺 Chiếu</a>",
            "<button type='button' class='aiPhotoBtn'>📷 Chụp</button>",
            f"<a href='{html.escape(github_folder_url(), quote=True)}' target='_blank' rel='noopener'>🐙 GitHub</a>",
            "<a href='/admin/ly-thuyet'>📖 Lý thuyết</a>",
            f"<a href='{out_href}'>🚪 Đăng xuất</a>",
            "</div></details>",
        ]
    elif role == "member":
        m = member_current()
        nm = str((m or {}).get("name") or session.get("name") or (m or {}).get("username") or session.get("username") or "").strip()
        if nm:
            who = _who_chip("👤 " + nm, _class_label(m))
        nav.append("<a href='/member/goi' title='Gói'>🎫</a>")
        nav.append("<a href='/member/ai' title='Gemini'>🤖</a>")
        nav.append("<a href='/member/race' title='Thi đua luyện đề'>🏁 Thi đua</a>")
        nav.append("<a href='/member/logout' title='Thoát'>🚪</a>")
    else:
        nav += [
            "<a href='/xem' title='Học viên nhập mã. Thầy bấm Chiếu lý thuyết trên trang bài.'>📺 Xem chiếu</a>",
            "<a href='/member/login'>🔑 Đăng nhập</a>",
            "<a href='/member/register'>📝 Đăng ký</a>",
        ]
    top = (
        "<div class='top'><div class='topin'><button type='button' class='brandbox' id='ldvlBaiBtn' aria-controls='ldvlDrawer' title='Chọn lớp, chương, bài'>"
        "<div class='brand'>📚 Luyện Đề Toán Lý <span class='brandbai'>Bài ▾</span></div>"
        "<div class='sub'>Zalo thầy Minh 0946111107</div></button>"
        "<time class='clock' id='ldvlClock' datetime=''>…</time>"
        + (f"<span class='whobar'>{who}</span>" if who else "")
        + admin_jump
        + preview_form
        + ("<a href='/member/exams/saved' class='examWarehouseQuickLink' title='Kho đề thi đã lưu' style='padding:6px 10px;border:1px solid #ffffff70;border-radius:7px;color:white;text-decoration:none;font-size:13px;font-weight:800;white-space:nowrap'>📚 Kho đề</a>" if admin_ui else "")
        + "<a id='htmlWarehouseQuickLink' href='/member/html-menu' title='Mở kho luyện tập HTML' style='display:inline-flex;align-items:center;gap:4px;flex-shrink:0;padding:5px 9px;border:1px solid #ffffff80;border-radius:6px;background:#ffffff20;color:white;text-decoration:none;font-size:12px;font-weight:700;white-space:nowrap'>▦ Kho HTML</a>"
        + "<button type='button' class='navtoggle' id='ldvlNavToggle' aria-expanded='false' aria-controls='ldvlNav' title='Thu / mở menu'>☰</button>"
        + "<div class='nav' id='ldvlNav'>" + "<a class='mobile-nav-only' href='/member/exams/saved'>📚 Kho đề</a>" + "<a class='mobile-nav-only' href='/member/html-menu'>▦ Kho HTML</a>" + ("<a class='mobile-nav-only' href='/admin/members'>👥 Thành viên</a>" if admin_ui else "") + "".join(nav)
        + "<button type='button' class='fsbtn' id='ldvlInstall' onclick='ldvlInstallApp()' title='Lưu ra màn hình chính'>📲</button>"
        + "<button type='button' class='fsbtn' id='ldvlFs' onclick='ldvlToggleFs()' title='Toàn màn hình'>⛶</button>"
        + "</div></div>"
        "<div class='regline'>Đăng ký dùng: liên hệ thầy Minh 0357991010 (Zalo)</div>"
        "</div>"
    )
    try:
        cur_path = str(request.args.get("path") or session.get("practice_path") or "").strip()
        cur_dang = str(request.args.get("dang") or session.get("practice_dang") or "").strip()
    except Exception:
        cur_path = ""
        cur_dang = ""
    drawer = lesson_drawer_html(member_current() if role in ("member", "admin") else None, cur_path, cur_dang)
    mj = (
        "<script>"
        "window.MathJax={tex:{inlineMath:[['$','$'],['\\\\(','\\\\)']],displayMath:[['$$','$$'],['\\\\[','\\\\]']],processEscapes:true,packages:{'[+]':['base','ams']},"
        "macros:{heva:['\\\\begin{cases}#1\\\\end{cases}',1],hoac:['\\\\left[\\\\begin{aligned}#1\\\\end{aligned}\\\\right.',1]}},"
        "chtml:{displayAlign:'left',displayIndent:'0'},"
        "options:{skipHtmlTags:['script','noscript','style','textarea','pre','code']},"
        "startup:{typeset:true}};"
        "window.ldvlArmTikz=function(root){var box=root&&root.querySelectorAll?root:document;var nodes=box.querySelectorAll('.tikzfig[data-hid]');Array.prototype.forEach.call(nodes,function(fig){if(fig.getAttribute('data-arm')==='1')return;fig.setAttribute('data-arm','1');var hid=fig.getAttribute('data-hid')||'';var img=fig.querySelector('img');var n=0;function fail(msg){var w=fig.querySelector('.tikz-wait');if(w)w.textContent=msg||'Chưa vẽ được hình TikZ.';}function poll(){fetch('/tikz/'+hid+'.png',{cache:'no-store',credentials:'same-origin'}).then(function(r){if(r.status===202){if(n++<40)setTimeout(poll,2000);else fail('Vẽ hình quá lâu. Tải lại trang.');return null;}if(!r.ok)throw new Error('HTTP '+r.status);return r.blob();}).then(function(b){if(!b||!img)return;img.src=URL.createObjectURL(b);img.hidden=false;var w=fig.querySelector('.tikz-wait');if(w)w.remove();}).catch(function(){if(n++<8)setTimeout(poll,2500);else fail('Chưa vẽ được hình TikZ.');});}poll();});};"
        "window.ldvlMountTikz=function(el){if(window.ldvlArmTikz)ldvlArmTikz(el||document);};"
        "window.ldvlPlayVideo=function(btn,id){var f=document.createElement('iframe');f.className='ytframe';"
        "f.src='https://www.youtube-nocookie.com/embed/'+id+'?autoplay=1&rel=0';"
        "f.allow='accelerometer; autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen';"
        "f.allowFullscreen=true;f.setAttribute('frameborder','0');btn.parentNode.replaceChild(f,btn);};"
        "window.ldvlTickClock=function(){var el=document.getElementById('ldvlClock');if(!el)return;"
        "var n=new Date(),p=function(x){return String(x).padStart(2,'0')};"
        "var d=['CN','T2','T3','T4','T5','T6','T7'][n.getDay()];"
        "var day=d+' '+p(n.getDate())+'/'+p(n.getMonth()+1)+'/'+n.getFullYear();"
        "var tm=p(n.getHours())+':'+p(n.getMinutes())+':'+p(n.getSeconds());"
        "if(!el.querySelector('.clockday'))el.innerHTML='<span class=\"clockday\"></span> <span class=\"clocktime\"></span>';"
        "el.querySelector('.clockday').textContent=day;el.querySelector('.clocktime').textContent=tm;"
        "el.dateTime=n.toISOString()};"
        "window.ldvlToggleFs=function(){var d=document,el=d.documentElement;"
        "if(d.fullscreenElement||d.webkitFullscreenElement){(d.exitFullscreen||d.webkitExitFullscreen).call(d);}"
        "else if(el.requestFullscreen)el.requestFullscreen().catch(function(){});"
        "else if(el.webkitRequestFullscreen)el.webkitRequestFullscreen();};"
        "window.ldvlPwaStandalone=function(){return window.matchMedia('(display-mode: standalone)').matches||!!window.navigator.standalone};"
        "window.ldvlDeferredPrompt=null;"
        "window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.ldvlDeferredPrompt=e;var b=document.getElementById('ldvlInstall');if(b)b.style.display='';});"
        "window.ldvlInstallApp=function(){"
        "if(ldvlPwaStandalone())return;"
        "var ev=window.ldvlDeferredPrompt,tip=document.getElementById('ldvlPwaTip');"
        "if(ev){ev.prompt();ev.userChoice.finally(function(){window.ldvlDeferredPrompt=null;});return;}"
        "if(tip)tip.hidden=!tip.hidden;"
        "};"
        "window.ldvlSyncHeaderH=function(){var t=document.querySelector('.top');if(!t)return;document.documentElement.style.setProperty('--header-h',Math.ceil(t.getBoundingClientRect().height)+'px')};"
        "window.ldvlPicHash=function(img){try{var c=document.createElement('canvas');c.width=9;c.height=8;var g=c.getContext('2d');g.drawImage(img,0,0,9,8);var d=g.getImageData(0,0,9,8).data,bits='';for(var y=0;y<8;y++){for(var i=0;i<8;i++){var a=(y*9+i)*4,b=(y*9+i+1)*4;var ga=d[a]+d[a+1]+d[a+2],gb=d[b]+d[b+1]+d[b+2];bits+=ga>gb?'1':'0';}}return bits;}catch(e){return '';}};"
        "window.ldvlFitFigs=function(root){var list=[];if(!root||root===document||root===document.body)list=document.querySelectorAll('.qcard,#q');else if(root.matches&&(root.matches('.qcard')||root.id==='q'))list=[root];else if(root.querySelectorAll)list=root.querySelectorAll('.qcard,#q');else list=[root];Array.prototype.forEach.call(list,function(card){if(!card||!card.querySelector)return;var grid=card.querySelector('.qsplit>.figgrid');var side=card.querySelector('.qside');if(!grid||!side)return;var opts=side.querySelector('.opts')||side.querySelector('.tfgrid');if(!opts)return;var rows=Array.prototype.slice.call(opts.querySelectorAll('.opt'));if(!rows.length)rows=Array.prototype.slice.call(opts.querySelectorAll('.tf'));rows=rows.slice(0,4);var h=0;if(rows.length){var a=rows[0].getBoundingClientRect();var b=rows[rows.length-1].getBoundingClientRect();h=Math.ceil(b.bottom-a.top);}else h=Math.ceil(opts.getBoundingClientRect().height);if(h<36)return;grid.style.setProperty('--fig-h',h+'px');grid.classList.add('fit');var n=grid.querySelectorAll('.figcell').length;grid.classList.toggle('one',n<2);grid.classList.toggle('rows2',n>2);});};window.ldvlSplitPics=function(root){var list=[];if(!root||root===document||root===document.body)list=document.querySelectorAll('.qcard,#q');else if(root.matches&&(root.matches('.qcard')||root.id==='q'))list=[root];else if(root.querySelectorAll)list=root.querySelectorAll('.qcard,#q');Array.prototype.forEach.call(list,function(card){if(card.getAttribute('data-picsplit')==='1'){if(window.ldvlFitFigs)ldvlFitFigs(card);return;}var stem=card.querySelector('.qstem');if(!stem)return;var imgs=Array.prototype.slice.call(stem.querySelectorAll('img.tex-img'));if(!imgs.length)return;var seen={},keep=[];imgs.forEach(function(img){var key=(img.getAttribute('src')||'').split('?')[0].toLowerCase();if(!key||seen[key]){img.remove();return;}seen[key]=1;keep.push(img);});if(!keep.length)return;card.setAttribute('data-picsplit','1');var grid=document.createElement('div');grid.className='figgrid'+(keep.length<2?' one':'');keep.forEach(function(img){var cell=document.createElement('div');cell.className='figcell';cell.appendChild(img);grid.appendChild(cell);});var side=document.createElement('div');side.className='qside';var split=document.createElement('div');split.className='qsplit';split.appendChild(grid);split.appendChild(side);var head=card.querySelector('.qheadline');if(head&&head.parentNode)head.parentNode.insertBefore(split,head.nextSibling);else stem.parentNode.insertBefore(split,stem);Array.prototype.slice.call(card.querySelectorAll('.opts,.qbody,.opt,.answerline')).forEach(function(el){if(el.closest('.solution,.qside,.rwbar,.qhead,.qheadline'))return;side.appendChild(el);});var hashes=[];function prune(){Array.prototype.slice.call(grid.querySelectorAll('.figcell')).forEach(function(cell){var img=cell.querySelector('img');if(!img||!img.complete||!img.naturalWidth||cell.getAttribute('data-h'))return;var h=ldvlPicHash(img);if(!h)return;cell.setAttribute('data-h',h);for(var i=0;i<hashes.length;i++){var n=0,a=hashes[i];for(var k=0;k<h.length;k++)if(h.charAt(k)!==a.charAt(k))n++;if(n<=10){cell.remove();return;}}hashes.push(h);});var left=grid.querySelectorAll('.figcell').length;grid.classList.toggle('one',left<2);}function fit(){if(window.ldvlFitFigs)ldvlFitFigs(card);}Array.prototype.forEach.call(grid.querySelectorAll('img'),function(img){if(img.complete){prune();fit();}else img.addEventListener('load',function(){prune();fit();});});prune();fit();setTimeout(fit,80);});};"
        "document.addEventListener('DOMContentLoaded',function(){ldvlTickClock();setInterval(ldvlTickClock,1000);ldvlSyncHeaderH();if(window.ldvlArmTikz)ldvlArmTikz(document);if(window.ldvlSplitPics)ldvlSplitPics(document);window.addEventListener('resize',function(){clearTimeout(window._ldvlFitT);window._ldvlFitT=setTimeout(function(){if(window.ldvlFitFigs)ldvlFitFigs(document);},80);});"
        "var topEl=document.querySelector('.top');"
        "if(topEl&&window.ResizeObserver){try{new ResizeObserver(function(){ldvlSyncHeaderH()}).observe(topEl)}catch(e){}}"
        "window.addEventListener('resize',ldvlSyncHeaderH);"
        "var tb=document.getElementById('ldvlNavToggle'),nv=document.getElementById('ldvlNav');"
        "window.ldvlNavIsDesktop=function(){return window.matchMedia('(min-width:1025px)').matches};"
        "window.ldvlNavApply=function(on){var top=document.querySelector('.top');if(!top||!tb)return;"
        "if(ldvlNavIsDesktop())on=false;"
        "top.classList.toggle('nav-open',!!on);tb.setAttribute('aria-expanded',on?'true':'false');tb.textContent=on?'✕':'☰';"
        "ldvlSyncHeaderH();};"
        "if(tb&&nv){ldvlNavApply(false);tb.onclick=function(){if(ldvlNavIsDesktop())return;"
        "ldvlNavApply(!document.querySelector('.top').classList.contains('nav-open'));};"
        "window.addEventListener('resize',function(){if(ldvlNavIsDesktop())ldvlNavApply(false);});}"
        "var db=document.getElementById('ldvlBaiBtn'),dr=document.getElementById('ldvlDrawer');"
        "function ldvlDrawerOpen(on){if(!dr)return;dr.classList.toggle('open',!!on);dr.setAttribute('aria-hidden',on?'false':'true');document.body.classList.toggle('drawer-lock',!!on);}"
        "if(db&&dr){db.onclick=function(){ldvlDrawerOpen(!dr.classList.contains('open'));};"
        "var bk=document.getElementById('ldvlDrawerBack'),cl=document.getElementById('ldvlDrawerClose');"
        "if(bk)bk.onclick=function(){ldvlDrawerOpen(false)};if(cl)cl.onclick=function(){ldvlDrawerOpen(false)};"
        "document.addEventListener('keydown',function(e){if(e.key==='Escape')ldvlDrawerOpen(false)});"
        "}"
        "if(ldvlPwaStandalone()){var b=document.getElementById('ldvlInstall');if(b)b.style.display='none';}"
        "if('serviceWorker' in navigator){navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(function(){});}"
        "});"
        "document.addEventListener('fullscreenchange',function(){var b=document.getElementById('ldvlFs');if(b)b.textContent=document.fullscreenElement?'⛶ Thu nhỏ':'⛶ Toàn màn hình'});"
        "</script>"
        + ("<script>window.ldvlPhotoReady=true;"
        "(function(){"
        "function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/\"/g,'&quot;')}"
        "function keys(){return (window.ldvlFilledKeys&&ldvlFilledKeys())||[];}"
        "function photoDock(){"
        "var box=document.getElementById('ldvlPhotoDock');"
        "if(box) return box;"
        "box=document.createElement('div');"
        "box.id='ldvlPhotoDock';box.className='aiphotobox';"
        "var top=document.querySelector('.top');"
        "if(top&&top.parentNode)top.parentNode.insertBefore(box,top.nextSibling);"
        "else document.body.insertBefore(box,document.body.firstChild);"
        "return box;"
        "}"
        "function bankHere(){"
        "var bar=document.querySelector('.admindang');"
        "if(bar&&bar.getAttribute('data-path')) return {path:bar.getAttribute('data-path')||'', dang:bar.getAttribute('data-dang')||''};"
        "try{ if(window.Q&&Q.src) return {path:Q.src||'', dang:Q.dang||''}; }catch(e){}"
        "var card=document.querySelector('.qcard[data-drop]');"
        "if(card){var drop=card.getAttribute('data-drop')||'';var cut=drop.lastIndexOf('||');if(cut>0) return {path:drop.slice(0,cut), dang:''};}"
        "var q=new URLSearchParams(location.search);"
        "return {path:q.get('path')||q.get('src')||'', dang:q.get('dang')||''};"
        "}"
        "function fillDest(box){"
        "var here=bankHere();"
        "var p=box.querySelector('.aiphoto-path'), d=box.querySelector('.aiphoto-dang');"
        "if(p&&!p.value) p.value=here.path||'';"
        "if(d&&!d.value) d.value=here.dang||'';"
        "}"
        "async function previewLatex(box){"
        "var look=box.querySelector('.aiphoto-look');"
        "var ta=box.querySelector('.aiphoto-text');"
        "if(!look) return;"
        "look.innerHTML='<div class=\"muted\">Đang xem trước…</div>';"
        "try{"
        "var r=await fetch('/api/admin/latex-cards',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({latex:(ta&&ta.value)||''})});"
        "var d=await r.json();"
        "if(!d.ok){look.innerHTML='<div class=\"err\">'+esc(d.error||'Không xem trước được')+'</div>';return;}"
        "look.innerHTML=d.html||'';"
        "if(window.ldvlArmTikz) ldvlArmTikz(look);"
        "if(window.ldvlTypeset) ldvlTypeset(look);"
        "if(window.ldvlSplitPics) ldvlSplitPics(look);"
        "}catch(err){look.innerHTML='<div class=\"err\">'+esc(err&&err.message||err)+'</div>';}"
        "}"
        "window.ldvlPhotoPreview=previewLatex;"
        "async function saveBank(box){"
        "var ta=box.querySelector('.aiphoto-text');"
        "var path=String((box.querySelector('.aiphoto-path')||{}).value||'').trim();"
        "var dang=String((box.querySelector('.aiphoto-dang')||{}).value||'').trim();"
        "if(!path){alert('Điền đường dẫn bài (ngan-hang/...) hoặc mở một bài rồi bấm lưu.');return;}"
        "if(!confirm('Lưu các câu LaTeX này vào ngân hàng? '+path+(dang?(' · '+dang):''))) return;"
        "var note=box.querySelector('.aiphoto-note');"
        "if(note) note.textContent='Đang lưu…';"
        "try{"
        "var r=await fetch('/api/admin/bank-append',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({path:path,dang:dang,latex:(ta&&ta.value)||''})});"
        "var d=await r.json();"
        "if(!d.ok){alert(d.error||'Không lưu được');if(note) note.textContent='';return;}"
        "if(note) note.textContent='Đã lưu '+(d.n||'')+' câu vào '+(d.src||path)+'.';"
        "}catch(err){alert(String(err&&err.message||err));}"
        "}"
        "function paint(box,d){"
        "box.innerHTML='<div class=\"aiphoto-bar\"><b>Xem trước như câu hỏi</b>'"
        "+'<button type=\"button\" class=\"btn aiphoto-close\" aria-label=\"Đóng khung xem trước\">✕ Đóng / Quay lại</button>'"
        "+'<a class=\"btn\" href=\"/member\">⌂ Mục lục</a>'"
        "+'<button type=\"button\" class=\"btn aiphoto-exitfull\">⛶ Thoát toàn màn hình</button>'"
        "+'<button type=\"button\" class=\"btn aiphoto-prev\">Xem trước</button>'"
        "+'<button type=\"button\" class=\"btn green aiphoto-save\">Lưu vào ngân hàng</button>'"
        "+'<button type=\"button\" class=\"btn aiphoto-copy\" data-which=\"text\">Copy LaTeX</button>'"
        "+'<button type=\"button\" class=\"btn aiphoto-copy\" data-which=\"prompt\">Copy lệnh ảnh</button>'"
        "+'<button type=\"button\" class=\"btn aiphoto-copy\" data-which=\"practice\">🎲 Copy lệnh luyện đổi số</button>'"
        "+'<a class=\"btn\" href=\"'+esc(d.gemini||'https://gemini.google.com/app')+'\" target=\"_blank\" rel=\"noopener\">Mở Gemini</a>'"
        "+'<button type=\"button\" class=\"btn aiPhotoBtn\" data-force=\"1\">Chụp lại</button>'"
        "+'<span class=\"muted aiphoto-note\"></span>'"
        "+'<label class=\"aiphoto-dest\">File <input class=\"aiphoto-path\" spellcheck=\"false\" placeholder=\"ngan-hang/...\">'"
        "+'<input class=\"aiphoto-dang\" spellcheck=\"false\" placeholder=\"Tên dạng, nếu có\"></label></div>'"
        "+'<div class=\"aiphoto-look\"></div>'"
        "+'<details><summary>Sửa LaTeX rồi xem trước lại</summary>'"
        "+'<textarea class=\"rwta aiphoto-text\" spellcheck=\"false\">'+esc(d.text||'')+'</textarea>'"
        "+'<p><button type=\"button\" class=\"btn aiphoto-redo\">Viết lại lệnh ảnh từ LaTeX này</button></p></details>'"
        "+'<details><summary>Lệnh Gemini — ảnh A4 (để copy, không chiếm trang)</summary>'"
        "+'<textarea class=\"rwta aiphoto-prompt\" spellcheck=\"false\">'+esc(d.prompt||'')+'</textarea>'"
        "+'<p class=\"muted\">Lệnh phụ — animation</p>'"
        "+'<textarea class=\"rwta aiphoto-motion\" spellcheck=\"false\">'+esc(d.motion||'')+'</textarea>'"
        "+'<textarea class=\"rwta aiphoto-practice\" hidden>'+esc(d.canva||'')+'</textarea>'"
        "+'<p><button type=\"button\" class=\"btn aiphoto-copy\" data-which=\"motion\">Copy lệnh động</button></p></details>';"
        "fillDest(box); previewLatex(box);"
        "}"
        "function shrink(file){return new Promise(function(ok,bad){"
        "if(!file){bad(new Error('Chưa chọn ảnh.'));return;}"
        "if(file.size>12000000){bad(new Error('Ảnh quá lớn.'));return;}"
        "var img=new Image(),url=URL.createObjectURL(file);"
        "img.onload=function(){var max=1400,w=img.width||1,h=img.height||1,sc=Math.min(1,max/Math.max(w,h));"
        "w=Math.max(1,Math.round(w*sc));h=Math.max(1,Math.round(h*sc));"
        "var c=document.createElement('canvas');c.width=w;c.height=h;c.getContext('2d').drawImage(img,0,0,w,h);"
        "URL.revokeObjectURL(url);var b64=(c.toDataURL('image/jpeg',0.82).split(',')[1]||'');"
        "if(!b64||b64.length>1800000){bad(new Error('Ảnh vẫn quá nặng. Chụp gần phần chữ.'));return;}"
        "ok({mime:'image/jpeg',data:b64});};"
        "img.onerror=function(){URL.revokeObjectURL(url);bad(new Error('Không đọc được ảnh.'));};"
        "img.src=url;});}"
        "async function run(box,payload){"
        "var ks=keys();"
        "if(!payload.text&&!ks.length){alert('Nạp key Gemini (nút 🤖 trên thanh) rồi chụp lại.');return;}"
        "box.innerHTML='<div class=\"muted\">'+(payload.text?'Đang viết lại prompt…':'Đang nhận dạng chữ, rồi viết lại prompt…')+'</div>';"
        "try{var body=payload.text?{text:payload.text}:{api_keys:ks,source_images:[payload.image]};"
        "var r=await fetch('/api/admin/photo-prompt',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)});"
        "var d=await r.json();"
        "if(!d.ok){box.innerHTML='<div class=\"err\">'+esc(d.error||'Không nhận dạng được')+'</div>';return;}"
        "paint(box,d);}catch(err){box.innerHTML='<div class=\"err\">'+esc(err&&err.message||err)+'</div>';}}"
        "function cam(){var inp=document.getElementById('aiCamFile');if(inp)return inp;"
        "inp=document.createElement('input');inp.type='file';inp.id='aiCamFile';inp.accept='image/*';inp.setAttribute('capture','environment');inp.hidden=true;"
        "document.body.appendChild(inp);"
        "inp.addEventListener('change',async function(){var file=inp.files&&inp.files[0];inp.value='';var box=window._aiPhotoHost;if(!box||!file)return;"
        "try{var image=await shrink(file);await run(box,{image:image});}catch(err){box.innerHTML='<div class=\"err\">'+esc(err&&err.message||err)+'</div>';}});"
        "return inp;}"
        "function copyText(s){s=String(s||'');if(navigator.clipboard&&navigator.clipboard.writeText)return navigator.clipboard.writeText(s);"
        "return new Promise(function(ok,bad){var ta=document.createElement('textarea');ta.value=s;document.body.appendChild(ta);ta.select();try{document.execCommand('copy');ok();}catch(e){bad(e);}ta.remove();});}"
        "function fab(){if(document.getElementById('ldvlPhotoFab'))return;"
        "var w=document.createElement('div');w.id='ldvlPhotoFab';"
        "w.innerHTML='<button type=\"button\" class=\"aiPhotoBtn fabmain\" title=\"Chụp hình → prompt\">📷</button><button type=\"button\" class=\"fabhide\" title=\"Ẩn bóng (bấm 📷 Chụp trên thanh để hiện lại)\">×</button>';"
        "try{if(localStorage.getItem('ldvlPhotoFab')==='0')w.hidden=true;}catch(e){}"
        "document.body.appendChild(w);}"
        "if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',fab);else fab();"
        "document.addEventListener('click',function(e){"
        "var hide=e.target.closest&&e.target.closest('#ldvlPhotoFab .fabhide');"
        "if(hide){e.preventDefault();var fw=document.getElementById('ldvlPhotoFab');if(fw)fw.hidden=true;try{localStorage.setItem('ldvlPhotoFab','0');}catch(err){}return;}"
        "var photoBtn=e.target.closest&&e.target.closest('.aiPhotoBtn');"
        "if(photoBtn&&photoBtn.closest('.nav')){var fw2=document.getElementById('ldvlPhotoFab');if(fw2)fw2.hidden=false;try{localStorage.setItem('ldvlPhotoFab','1');}catch(err){}}"
        "if(photoBtn){e.preventDefault();var host=photoBtn.closest('.aiphotobox')||photoDock();"
        "if(host.querySelector('.aiphoto-text')&&!photoBtn.getAttribute('data-force')){host.remove();return;}"
        "host.innerHTML='<div class=\"muted\">Chọn hoặc chụp ảnh đề. Máy nhận dạng chữ rồi viết lại prompt.</div>';"
        "window.scrollTo({top:0,behavior:'smooth'});"
        "window._aiPhotoHost=host;cam().click();return;}"
        "var close=e.target.closest&&e.target.closest('.aiphoto-close');"
        "if(close){e.preventDefault();var cb=close.closest('.aiphotobox');if(cb){if(window._aiPhotoHost===cb)window._aiPhotoHost=null;cb.remove();}return;}"
        "var exit=e.target.closest&&e.target.closest('.aiphoto-exitfull');"
        "if(exit){e.preventDefault();if(document.fullscreenElement&&document.exitFullscreen)document.exitFullscreen().catch(function(){});else{var cb=exit.closest('.aiphotobox');if(cb)cb.scrollTo({top:0});window.scrollTo({top:0,behavior:'smooth'});}return;}"
        "var prev=e.target.closest&&e.target.closest('.aiphoto-prev');"
        "if(prev){e.preventDefault();var pv=prev.closest('.aiphotobox');if(pv)previewLatex(pv);return;}"
        "var sav=e.target.closest&&e.target.closest('.aiphoto-save');"
        "if(sav){e.preventDefault();var sb=sav.closest('.aiphotobox');if(sb)saveBank(sb);return;}"
        "var redo=e.target.closest&&e.target.closest('.aiphoto-redo');"
        "if(redo){e.preventDefault();var pbox=redo.closest('.aiphotobox');var pta=pbox&&pbox.querySelector('.aiphoto-text');if(pbox)run(pbox,{text:(pta&&pta.value)||''});return;}"
        "var cp=e.target.closest&&e.target.closest('.aiphoto-copy');"
        "if(cp){e.preventDefault();var cbox=cp.closest('.aiphotobox');var which=cp.getAttribute('data-which')||'prompt';"
        "var cta=cbox&&cbox.querySelector(which==='practice'?'.aiphoto-practice':(which==='motion'?'.aiphoto-motion':(which==='text'?'.aiphoto-text':'.aiphoto-prompt')));var label=cp.textContent;"
        "copyText(cta?cta.value:'').then(function(){cp.textContent='Đã copy';setTimeout(function(){cp.textContent=label;},1400);},function(){prompt('Copy prompt',cta?cta.value:'');});}"
        "});"
        "})();</script>" if admin_ui else "")
        + "<script data-ldvl-math-main src='/static/math-render.js?v=20261127-1'></script>"
    )
    pwa_tip = (
        "<div id='ldvlPwaTip' class='pwatip' hidden>"
        "<b>📲 Lưu ra màn hình chính</b>"
        "<p><b>Android / máy tính (Chrome):</b> bấm <b>Cài app</b> trên thanh trên, hoặc menu <b>⋮</b> → <b>Cài đặt ứng dụng</b>.</p>"
        "<p><b>iPhone / iPad:</b> bấm nút <b>Chia sẻ</b> (ô vuông có mũi tên) → <b>Thêm vào Màn hình chính</b>.</p>"
        "<button type='button' class='btn primary' onclick=\"document.getElementById('ldvlPwaTip').hidden=true\">Đã hiểu</button>"
        "</div>"
    )
    head = (
        "<meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1,viewport-fit=cover'>"
        "<meta name='theme-color' content='#176bd3'><meta name='mobile-web-app-capable' content='yes'>"
        "<meta name='apple-mobile-web-app-capable' content='yes'><meta name='apple-mobile-web-app-status-bar-style' content='black-translucent'>"
        "<meta name='apple-mobile-web-app-title' content='Luyện Đề'><meta name='application-name' content='Luyện Đề'>"
        "<link rel='manifest' href='/manifest.webmanifest'><link rel='apple-touch-icon' href='/static/pwa/apple-touch-icon.png'>"
        f"<title>{html.escape(title)}</title><style>{CSS}</style>" + "<link rel='stylesheet' href='/static/site-viewport.css?v=20261121game1'>" + "<script defer src='/static/site-viewport.js?v=20261121'></script>" + "<style> /* Admin visual refresh. Scoped so student and exercise iframe layouts remain independent. */ body.admin-ui{   --admin-primary:#234f9e;   --admin-teal:#0c817a;   --admin-ink:#182a42;   --admin-border:#dce6ef;   background:#f3f6fb;   color:var(--admin-ink); } body.admin-ui .top{background:#173d7e!important;box-shadow:0 2px 12px rgba(12,39,80,.14)!important} body.admin-ui .topin{background:transparent!important} body.admin-ui .top :is(a,button,summary){border-radius:9px} body.admin-ui .nav :is(a,button),body.admin-ui .top .examWarehouseQuickLink, body.admin-ui .top #htmlWarehouseQuickLink{   border:1px solid rgba(255,255,255,.18)!important;   color:#fff!important;   background:rgba(255,255,255,.09)!important;   font-weight:700; } body.admin-ui .nav :is(a,button):hover,body.admin-ui .top :is(#htmlWarehouseQuickLink,.examWarehouseQuickLink):hover{   background:rgba(255,255,255,.19)!important; } body.admin-ui .wrap .panel,body.admin-ui .admin-card, body.admin-ui .qcard,body.admin-ui .exam-item, body.admin-ui .sg-card,body.admin-ui .sg-topbar{   border-color:var(--admin-border)!important;   border-radius:14px!important;   background:#fff;   box-shadow:0 3px 16px rgba(16,45,85,.045); } body.admin-ui .panel>.head,body.admin-ui .teacher-side-label{color:#164a86} body.admin-ui .wrap .btn,body.admin-ui .wrap button:not(.navtoggle):not(.brandbox){   border-radius:9px; } body.admin-ui .wrap .btn.primary,body.admin-ui .wrap button.btn.primary{   background:var(--admin-primary)!important;   border-color:var(--admin-primary)!important;   color:#fff!important; } body.admin-ui .wrap .btn.green,body.admin-ui .wrap button.green{   background:#087f68!important;border-color:#087f68!important;color:white!important; } body.admin-ui .wrap input:not([type=radio]):not([type=checkbox]), body.admin-ui .wrap select,body.admin-ui .wrap textarea{   border-color:#cad9e8;   border-radius:9px; } body.admin-ui .wrap :is(input,select,textarea,button,a):focus-visible{   outline:3px solid #eaa82e!important;outline-offset:2px; } body.admin-ui .teacher-side a.active{background:#e7efff!important;color:#214d9b!important} body.admin-ui .sg-pill.pending{background:#fff3da;color:#925400} body.admin-ui .sg-pill:not(.pending){background:#e7f6f0;color:#117655} @media(max-width:740px){  body.admin-ui .wrap{max-width:100%}  body.admin-ui .topin{gap:5px}  body.admin-ui .nav :is(a,button){min-height:39px} } </style>" + f"{mj}"
    )
    cls = " class='cinema'" if cinema else (" class='admin-ui'" if admin_ui else " class='student-ui'")
    chrome = "" if cinema else (top + drawer)
    extra = "" if cinema else (pwa_tip + GEMINI_CLIENT_JS)
    return Response(f"<!doctype html><html lang='vi'><head>{head}</head><body{cls}>{chrome}{body}{extra}</body></html>", mimetype='text/html')

def load_json(path: Path, default):
    try:return json.loads(path.read_text(encoding='utf-8'))
    except Exception:return default

def index_data():return load_json(INDEX_FILE, {"lessons": [], "total_files": 0, "total_questions": 0})
def members_data():return load_json(MEMBERS_FILE, {"members": []})

def _password_key_sources():
    """Khóa hiện tại trước, rồi các khóa cũ để ADMIN vẫn xem / học viên vẫn vào được."""
    seen = []
    for raw in (
        os.getenv("MEMBERS_PASSWORD_KEY"),
        os.getenv("SECRET_KEY"),
        os.getenv("APP_SECRET"),
        app.secret_key,
        "dev-change-me",
        "ldvl",
    ):
        s = str(raw or "").strip()
        if s and s not in seen:
            seen.append(s)
    return seen or ["ldvl"]

def _password_key(raw=None):
    return hashlib.sha256(str(raw or _password_key_sources()[0]).encode("utf-8")).digest()

def _sha256_hex(plain):
    return hashlib.sha256(str(plain or "").encode("utf-8")).hexdigest()

def _password_try_values(plain):
    p = str(plain or "")
    out = []
    for x in (p, p.replace("\r", "").strip(), p.strip()):
        try:
            nfc = unicodedata.normalize("NFC", x)
        except Exception:
            nfc = x
        for v in (x, nfc):
            if v not in out:
                out.append(v)
    return out

def seal_password(plain):
    raw = str(plain or "").encode("utf-8")
    if not raw:
        return ""
    key = _password_key()
    mixed = bytes(b ^ key[i % len(key)] for i, b in enumerate(raw))
    return "v1:" + base64.urlsafe_b64encode(mixed).decode("ascii")

def _unseal_v1(token, key_raw):
    try:
        mixed = base64.urlsafe_b64decode(str(token)[3:].encode("ascii"))
        key = _password_key(key_raw)
        got = bytes(b ^ key[i % len(key)] for i, b in enumerate(mixed)).decode("utf-8")
        if got and got.isprintable():
            return got
    except Exception:
        return ""
    return ""

def unseal_password(token):
    t = str(token or "")
    if t.startswith("v1:"):
        for raw in _password_key_sources():
            got = _unseal_v1(t, raw)
            if got:
                return got
        return ""
    if t and len(t) < 80 and not re.fullmatch(r"[0-9a-fA-F]{64}", t):
        return t
    return ""

def set_member_password(member, plain):
    plain = str(plain or "")
    member["password_sha256"] = _sha256_hex(plain)
    member["password_enc"] = seal_password(plain)
    member.pop("password", None)
    return member

def member_password_plain(member):
    if not member:
        return ""
    return unseal_password(member.get("password_enc") or member.get("password") or "")

def password_matches(member, plain):
    """Đúng nếu khớp SHA-256 hoặc khớp mật khẩu ADMIN đang xem được."""
    if not member:
        return False
    stored = str(member.get("password_sha256") or "").strip().lower()
    shown = member_password_plain(member)
    leftover = str(member.get("password") or "")
    if leftover and (len(leftover) >= 80 or re.fullmatch(r"[0-9a-fA-F]{64}", leftover)):
        leftover = ""
    for cand in _password_try_values(plain):
        if stored and _sha256_hex(cand).lower() == stored:
            return True
        if shown and cand == shown:
            return True
        if leftover and cand == leftover:
            return True
    return False

def matched_member_password(member, plain):
    stored = str((member or {}).get("password_sha256") or "").strip().lower()
    shown = member_password_plain(member)
    leftover = str((member or {}).get("password") or "")
    if leftover and (len(leftover) >= 80 or re.fullmatch(r"[0-9a-fA-F]{64}", leftover)):
        leftover = ""
    for cand in _password_try_values(plain):
        if stored and _sha256_hex(cand).lower() == stored:
            return cand
        if shown and cand == shown:
            return cand
        if leftover and cand == leftover:
            return cand
    return ""

def persist_member_password_on_login(data, member, plain):
    """Sau đăng nhập đúng: hash + bản ADMIN xem được cùng một mật khẩu."""
    matched = matched_member_password(member, plain)
    if not member or not matched:
        return
    current_shown = _unseal_v1(str(member.get("password_enc") or ""), _password_key_sources()[0])
    if str(member.get("password_sha256") or "").lower() == _sha256_hex(matched).lower() and current_shown == matched:
        return
    set_member_password(member, matched)
    try:
        save_json_github(MEMBERS_FILE, data, "members.json", "Remember student password for ADMIN")
    except Exception:
        pass

def apply_admin_visible_password(member, typed=""):
    """Lưu đúng mật khẩu ADMIN đang thấy / vừa gõ để học viên đăng nhập được."""
    if not member:
        return False
    plain = str(typed or "").strip() or member_password_plain(member)
    if not plain:
        return False
    shown = member_password_plain(member)
    hashed = str(member.get("password_sha256") or "").lower()
    current_key_ok = _unseal_v1(str(member.get("password_enc") or ""), _password_key_sources()[0]) == plain
    if hashed == _sha256_hex(plain).lower() and shown == plain and current_key_ok:
        return False
    set_member_password(member, plain)
    return True

def access_data():
    d=load_json(ACCESS_FILE, {"default":"FREE","lessons":{}}); d.setdefault('default','FREE'); d.setdefault('lessons',{}); return d

def _admin_member_record():
    u = str(session.get('username') or ADMIN_USER or 'ADMIN').strip().casefold()
    found = next((m for m in members_data().get('members', []) if str(m.get('username') or '').strip().casefold() == u), None)
    if found:
        return found
    return {'username': ADMIN_USER or 'ADMIN', 'name': 'ADMIN', 'account_type': 'ADMIN', 'status': 'ON', 'class': ''}

def member_current():
    role = session.get('role')
    if role == 'admin':
        return _admin_member_record()
    if role != 'member':
        return None
    u=str(session.get('username') or '').strip().casefold()
    return next((m for m in members_data().get('members',[]) if str(m.get('username') or '').strip().casefold()==u and str(m.get('status','ON')).upper()=='ON'),None)
def admin_current():return session.get('role')=='admin'
def account_type_of(m):
    s=str((m or {}).get('account_type','FREE')).strip().upper().replace('.','').replace('-','')
    return {'SVIP':'SVIP','VIP':'VIP','ADMIN':'ADMIN'}.get(s,'FREE')
def is_admin_member(m):
    if not m:
        return False
    if account_type_of(m) == 'ADMIN':
        return True
    u = str(m.get('username') or '').strip()
    return bool(u) and u.casefold() == str(ADMIN_USER or 'ADMIN').casefold()
def has_full_bank_access(m=None):
    """ADMIN (phiên /admin hoặc tài khoản ADMIN) xem toàn bộ bài, mọi khối, VIP lẫn FREE.

    Hồ sơ học viên truyền vào chỉ được coi là ADMIN khi đúng là tài khoản ADMIN —
    không lấy quyền từ phiên ADMIN đang xem danh sách thành viên.
    """
    try:
        if session.get('role') == 'admin':
            if m is None:
                return True
            return is_admin_member(m)
    except Exception:
        pass
    return is_admin_member(m if m is not None else member_current())
def can_manage_bank():
    """ADMIN đăng nhập /admin, hoặc thành viên quyền ADMIN / username ADMIN."""
    return has_full_bank_access()


def admin_student_preview():
    """Display/answer behavior only; does not change the authenticated account or grant rights."""
    return bool(session.get('admin_student_preview') and has_full_bank_access())


@app.post('/member/switch-view')
def switch_member_view():
    if not has_full_bank_access():
        return redirect('/member/login')
    stored = str(session.get('view_switch_csrf') or '')
    received = str(request.form.get('csrf') or '')
    if not stored or not secrets.compare_digest(stored, received):
        return page('Phiên hết hạn', "<div class='wrap'><p>Phiên chuyển giao diện đã hết hạn. Tải lại trang rồi thử lại.</p></div>"), 400
    mode = str(request.form.get('mode') or '')
    if mode not in ('student', 'admin'):
        return redirect('/member')
    session['admin_student_preview'] = (mode == 'student')
    session.modified = True
    return redirect('/member' if mode == 'student' else '/admin')
def is_vip(m):
    if account_type_of(m) == 'ADMIN':
        return True
    if account_type_of(m) not in {'VIP','SVIP'}:
        return False
    try:
        import membership as _pkg
        return _pkg.vip_active(m)
    except Exception:
        return True
def can_practice(m, path=None):
    """VIP / SVIP / ADMIN: làm bài và xem đáp án. Khách và FREE chỉ xem đề."""
    try:
        if session.get('role') == 'admin' and (not m or is_admin_member(m)):
            return True
    except Exception:
        pass
    if not m:
        return False
    if is_admin_member(m):
        return True
    if not is_vip(m):
        return False
    if path:
        return can_access(m, path)
    return True
def dang_view_url(path, dang='', kind='', muc=''):
    url='/member/dang?path='+urllib.parse.quote(str(path or ''), safe='')
    if dang:
        url+='&dang='+urllib.parse.quote(str(dang), safe='')
    if kind:
        url+='&kind='+urllib.parse.quote(str(kind), safe='')
    muc=norm_muc(muc)
    if muc:
        url+='&muc='+urllib.parse.quote(muc, safe='')
    return url

def safe_member_back(raw):
    """Chỉ nhận link nội bộ về đúng dạng / bài đang xem."""
    s=str(raw or '').replace('\\','/').strip()
    if not s.startswith('/') or s.startswith('//') or any(c in s for c in ('\n','\r','\x00')):
        return ''
    path=s.split('?',1)[0]
    if path not in ('/member/dang','/member/select','/member/practice','/member/go-kind'):
        return ''
    return s

def edit_tex_href(src, line=0, back=''):
    href='/admin/edit?path='+urllib.parse.quote(str(src or ''), safe='')
    try:
        line=int(line or 0)
    except (TypeError, ValueError):
        line=0
    if line>0:
        href+='&line='+str(line)
    back=safe_member_back(back)
    if back:
        href+='&back='+urllib.parse.quote(back, safe='')
    return href
def view_only_notice_html(m=None, login_next='/member'):
    if not m:
        return ("<div class='notice'>👁 Bạn đang <b>xem đề</b> — chưa đăng nhập nên không làm bài. "
                "Cần tài khoản <b>VIP</b> (ADMIN cấp gói) để làm bài và dùng Gemini. "
                f"<a class='btn primary' href='{html.escape(login_url(login_next), quote=True)}'>Đăng nhập</a></div>")
    if can_practice(m):
        return ''
    try:
        import membership as _pkg
        if _pkg.vip_expired(m):
            return ("<div class='notice'>⏱ Gói VIP đã hết hạn. Chỉ xem đề. Nhờ ADMIN gia hạn "
                    f"(3 ngày / 1 tháng / 3 tháng / 1 năm) hoặc <a href='/member/goi'>đăng ký gói</a>.</div>")
    except Exception:
        pass
    return ("<div class='notice'>👁 Tài khoản <b>FREE</b> chỉ xem đề — không xem đáp án, không làm bài. "
            "Nhờ ADMIN cấp gói VIP (xem đáp án + làm bài) hoặc <a href='/member/goi'>đăng ký gói</a>.</div>")
def lesson_level(path):
    d=access_data(); return str(d['lessons'].get(path,d['default'])).upper()
def can_access(m,path):
    if has_full_bank_access(m if m is not None else None):
        return True
    if is_admin_member(m):
        return True
    if not m:return False
    try:
        import membership as _pkg
        return _pkg.can_access_path(m, path)
    except Exception:
        typ=account_type_of(m)
        if typ in {'SVIP','VIP'}:return True
        return lesson_level(path)=='FREE'

def can_view(m, path):
    """Xem đề: khách xem bài FREE; thành viên theo gói đã duyệt."""
    if has_full_bank_access(m if m is not None else None) or is_admin_member(m):
        return True
    if m:
        try:
            import membership as _pkg
            return _pkg.can_access_path(m, path)
        except Exception:
            return can_access(m, path)
    return str(lesson_level(path) or 'FREE').upper() != 'VIP'

def is_logged_in():
    return bool(member_current())

def safe_next_url(raw=None):
    u = str(raw if raw is not None else (request.values.get('next') or '')).strip()
    if not u.startswith('/') or u.startswith('//') or '\\' in u:
        return '/member'
    if not (u == '/member' or u.startswith('/member/') or u.startswith('/practice/')):
        return '/member'
    return u[:500]

def login_url(next_path=None):
    nxt = safe_next_url(next_path)
    if nxt == '/member':
        return '/member/login'
    return '/member/login?next=' + urllib.parse.quote(nxt, safe='')

def _safe_repo_file(path):
    p=str(path or '').replace('\\','/').lstrip('/')
    if not p.startswith('ngan-hang/') or '..' in p.split('/'):raise ValueError('Đường dẫn không hợp lệ.')
    return p, ROOT.joinpath(*p.split('/'))

def gh_api(api_path,method='GET',payload=None):
    tok=github_token()
    if not tok:raise RuntimeError('Thiếu GITHUB_TOKEN trên Render. Vào Dashboard Render → Environment → thêm GITHUB_TOKEN (PAT GitHub quyền repo), rồi Manual Deploy.')
    owner,repo=REPO.split('/',1); body=None if payload is None else json.dumps(payload,ensure_ascii=False).encode('utf-8')
    req=urllib.request.Request(f'https://api.github.com/repos/{owner}/{repo}/{api_path.lstrip("/")}',data=body,method=method,headers={'Authorization':f'Bearer {tok}','Accept':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'luyen-de-vat-ly-clean'})
    try:
        with urllib.request.urlopen(req,timeout=60) as r:return json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        s=e.read().decode('utf-8','replace')
        try:msg=json.loads(s).get('message',s)
        except Exception:msg=s
        raise RuntimeError(f'GitHub API {e.code}: {msg}')

def github_file_sha(path):
    p,_=_safe_repo_file(path)
    d=gh_api(f'contents/{urllib.parse.quote(p,safe="/")}?ref={urllib.parse.quote(BRANCH)}')
    return d.get('sha','')

def github_put_text(path, text, message, sha=None):
    p,_=_safe_repo_file(path)
    payload={'message':message,'content':base64.b64encode(str(text).encode('utf-8')).decode(),'branch':BRANCH}
    if sha: payload['sha']=sha
    return gh_api(f'contents/{urllib.parse.quote(p,safe="/")}','PUT',payload)

def github_put_bytes(path, raw, message, sha=None):
    """Ghi file nhị phân (ảnh) lên GitHub và bản local để xem ngay."""
    p, local = _safe_repo_file(path)
    blob = bytes(raw or b'')
    if not blob:
        raise ValueError('File ảnh trống.')
    try:
        local.parent.mkdir(parents=True, exist_ok=True)
        local.write_bytes(blob)
    except Exception:
        pass
    payload = {
        'message': message,
        'content': base64.b64encode(blob).decode('ascii'),
        'branch': BRANCH,
    }
    if sha:
        payload['sha'] = sha
    if not github_token() and not _on_render():
        return {'local': str(local)}
    return gh_api(f'contents/{urllib.parse.quote(p, safe="/")}', 'PUT', payload)

def github_delete_path(path, message):
    p,_=_safe_repo_file(path)
    sha=github_file_sha(p)
    return gh_api(f'contents/{urllib.parse.quote(p,safe="/")}','DELETE',{'message':message,'sha':sha,'branch':BRANCH})

def _bank_seg(s):
    s=re.sub(r'[\\/:*?"<>|]+',' ',str(s or '')).strip()
    s=re.sub(r'\s+',' ',s)
    if not s or '..' in s: raise ValueError('Tên môn/chương/bài không hợp lệ.')
    return s[:140]

def bank_new_tex_path(mon,lop,chuong,bai):
    mon=_bank_seg(mon); chuong=_bank_seg(chuong); bai=_bank_seg(bai)
    lop=str(lop or '').strip()
    if lop not in ('10','11','12'): raise ValueError('Lớp phải là 10, 11 hoặc 12.')
    return f'ngan-hang/{mon}/Lớp {lop}/{chuong}/{bai}/de.tex'

def index_upsert_lesson(path, mon, lop, chuong, bai):
    d=index_data(); lessons=d.setdefault('lessons',[])
    rec={'id':path,'file':path,'path':path,'Mon':mon,'Lop':str(lop),'Chuong':chuong,'BaiHoc':bai,'De':bai,'questions':0,'count':0,'dang':{}}
    for x in lessons:
        if str(x.get('path') or x.get('file') or '')==path:
            x.update(rec); break
    else:
        lessons.append(rec)
    d['total_files']=len(lessons)
    save_json_github(INDEX_FILE,d,'bank_index.json','ADMIN cập nhật mục lục ngan-hang')

def index_remove_lesson(path):
    d=index_data()
    d['lessons']=[x for x in d.get('lessons',[]) if str(x.get('path') or x.get('file') or '')!=path]
    d['total_files']=len(d['lessons'])
    save_json_github(INDEX_FILE,d,'bank_index.json','ADMIN xóa bài khỏi mục lục')

def _on_render():
    return os.getenv('RENDER') in ('true', '1') or bool(os.getenv('RAILWAY_ENVIRONMENT_ID')) or os.getenv('FORCE_GITHUB_TEX') == '1'

def _fetch_tex_remote(path):
    p,_=_safe_repo_file(path)
    if github_token():
        d=gh_api(f'contents/{urllib.parse.quote(p,safe="/")}?ref={urllib.parse.quote(BRANCH)}')
        return base64.b64decode((d.get('content') or '').replace('\n','')).decode('utf-8','replace')
    raw_url=f'https://raw.githubusercontent.com/{REPO}/{urllib.parse.quote(BRANCH,safe="")}/{urllib.parse.quote(p,safe="/")}'
    req=urllib.request.Request(raw_url,headers={'User-Agent':'luyen-de-vat-ly-clean','Cache-Control':'no-cache','Pragma':'no-cache'})
    try:
        with urllib.request.urlopen(req,timeout=25) as r:
            return r.read().decode('utf-8','replace')
    except Exception:
        d=gh_api(f'contents/{urllib.parse.quote(p,safe="/")}?ref={urllib.parse.quote(BRANCH)}')
        return base64.b64decode((d.get('content') or '').replace('\n','')).decode('utf-8','replace')

def read_tex(path, need_sha=False):
    if not str(path or '').lower().endswith('.tex'):raise ValueError('Đường dẫn .tex không hợp lệ.')
    p, local=_safe_repo_file(path)
    text=''
    tok=github_token()
    if local.is_file():
        text=local.read_text(encoding='utf-8', errors='replace')
    else:
        text=_fetch_tex_remote(p)
        try:
            local.parent.mkdir(parents=True, exist_ok=True)
            local.write_text(text, encoding='utf-8')
        except Exception:
            pass
    sha=''
    if need_sha and tok:
        try:sha=github_file_sha(p)
        except Exception:
            sha=''
    return sha, text

_TEX_SRC = contextvars.ContextVar("tex_src", default="")
IMG_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".gif")
LESSON_IMAGE_DIRS = ("images", "ImagesGPT", "Images")
INC_CMD_RE = re.compile(r"\\includegraphics(?:\s*\[(?P<opt>[^\]]*)\])?\s*", re.I)
WRAPFIG_RE = re.compile(r"\\begin\s*\{\s*wrapfigure\s*\}.*?\\end\s*\{\s*wrapfigure\s*\}", re.I | re.S)

def lesson_folder(path):
    p = str(path or "").replace("\\", "/").rstrip("/")
    if p.lower().endswith(".tex"):
        return p.rsplit("/", 1)[0]
    return p


def _fetch_bytes_remote(path):
    p, _ = _safe_repo_file(path)
    raw_url = f"https://raw.githubusercontent.com/{REPO}/{urllib.parse.quote(BRANCH, safe='')}/{urllib.parse.quote(p, safe='/')}"
    headers = {"User-Agent": "luyen-de-vat-ly-clean", "Cache-Control": "no-cache", "Pragma": "no-cache"}
    if TOKEN:
        headers["Authorization"] = f"Bearer {TOKEN}"
    req = urllib.request.Request(raw_url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=25) as r:
            return r.read()
    except Exception:
        if not TOKEN:
            raise
        d = gh_api(f"contents/{urllib.parse.quote(p, safe='/')}?ref={urllib.parse.quote(BRANCH)}")
        return base64.b64decode((d.get("content") or "").replace("\n", ""))


def _norm_graphic_name(raw):
    t = str(raw or "").strip().strip('"').strip("'").replace("\\", "/")
    t = t.replace("%20", " ")
    while t.startswith("./"):
        t = t[2:]
    return t.lstrip("/")


def _graphic_name_variants(name):
    name = _norm_graphic_name(name)
    if not name or ".." in name.split("/"):
        return []
    stem, ext = os.path.splitext(name)
    base = name.rsplit("/", 1)[-1]
    base_stem, base_ext = os.path.splitext(base)
    out = []
    if ext.lower() in IMG_EXTS:
        out.extend([name, base])
    else:
        for e in IMG_EXTS:
            out.extend([name + e, stem + e, base + e, base_stem + e])
        out.extend([name, base])
    if "/" in name:
        out.append(name.split("/", 1)[-1])
        leaf = name.rsplit("/", 1)[-1]
        leaf_stem, leaf_ext = os.path.splitext(leaf)
        if leaf_ext.lower() in IMG_EXTS:
            out.append(leaf)
        else:
            for e in IMG_EXTS:
                out.append(leaf + e)
                out.append(leaf_stem + e)
    seen, uniq = set(), []
    for x in out:
        x = str(x).replace("\\", "/").lstrip("/")
        if x and x not in seen and ".." not in x.split("/"):
            seen.add(x)
            uniq.append(x)
    return uniq


def _candidate_image_rels(name, tex_path=""):
    tex_path = str(tex_path or _TEX_SRC.get() or "").replace("\\", "/")
    folder = lesson_folder(tex_path) if tex_path else ""
    names = _graphic_name_variants(name)
    roots = []
    if folder.startswith("ngan-hang/"):
        roots.append(folder)
        for d in LESSON_IMAGE_DIRS:
            roots.append(folder + "/" + d)
    roots.append("ngan-hang")
    rels, seen = [], set()
    for root in roots:
        for n in names:
            rel = (root.rstrip("/") + "/" + n).replace("//", "/")
            if not rel.startswith("ngan-hang/") or ".." in rel.split("/"):
                continue
            if rel not in seen:
                seen.add(rel)
                rels.append(rel)
    return rels


def resolve_lesson_image(name, tex_path=""):
    rels = _candidate_image_rels(name, tex_path)
    for rel in rels:
        try:
            p, local = _safe_repo_file(rel)
        except Exception:
            continue
        if local.is_file() and local.stat().st_size > 20:
            return p, local
    if not (_on_render() or os.getenv("FORCE_GITHUB_TEX") == "1"):
        return "", None
    for rel in rels[:8]:
        try:
            p, local = _safe_repo_file(rel)
            blob = _fetch_bytes_remote(p)
        except Exception:
            continue
        if blob and len(blob) > 20 and blob[:15] != b"404: Not Found" and blob[:9] != b"Not Found":
            try:
                local.parent.mkdir(parents=True, exist_ok=True)
                local.write_bytes(blob)
                return p, local
            except Exception:
                continue
    return "", None


def includegraphics_html(opt, raw_name):
    rel, _local = resolve_lesson_image(raw_name)
    shown = html.escape(_norm_graphic_name(raw_name) or "ảnh")
    if not rel:
        return (
            f"<span class='tex-img-miss'>Thiếu ảnh <b>{shown}</b>. "
            "Đặt file png/jpg vào thư mục <b>images/</b> của bài (cạnh de.tex) rồi đẩy GitHub.</span>"
        )
    url = "/bank-img/" + urllib.parse.quote(rel[len("ngan-hang/"):], safe="/")
    style = ""
    m = re.search(r"width\s*=\s*([\d.]+)\s*cm", str(opt or ""), re.I)
    if m:
        px = int(round(float(m.group(1)) * 38))
        style = f" style='max-width:{max(80, min(px, 420))}px'"
    return (
        f"<img class='tex-img' src='{html.escape(url, quote=True)}' alt='{shown}'{style} "
        "loading='lazy' decoding='async'>"
    )


def _replace_includegraphics(s, bucket):
    out, i = [], 0
    while True:
        m = INC_CMD_RE.search(s, i)
        if not m:
            out.append(s[i:])
            break
        arg, end = get_braced(s, m.end())
        if arg is None:
            out.append(s[i:m.end()])
            i = m.end()
            continue
        bucket.append(includegraphics_html(m.group("opt") or "", arg))
        out.append(s[i:m.start()] + f"@@INC{len(bucket)-1}@@")
        i = end
    return "".join(out)


def _folder_bai_name(path):
    return lesson_folder(path).replace("\\", "/").rsplit("/", 1)[-1]


def _lesson_sort_key(item):
    """Theo số Bài trong tên thư mục (Bài 1, Bài 2…) — không xếp ABC tên hiển thị."""
    path = str((item or {}).get("path") or (item or {}).get("file") or "")
    name = _folder_bai_name(path)
    title = str((item or {}).get("BaiHoc") or (item or {}).get("De") or name)
    m = re.search(r"Bài\s+(\d+)", name, re.I) or re.search(r"Bài\s+(\d+)", title, re.I)
    if m:
        return (0, int(m.group(1)), name.lower())
    return (1, 0, (title or name).lower())


COMPANION_TEX = {"lt.tex", "pp.tex"}


def is_bank_question_tex(path):
    """de.tex / dang-*.tex — không tính lý thuyết, dạng mẫu, file lệnh."""
    p = str(path or "").replace("\\", "/")
    if not p.lower().endswith(".tex"):
        return False
    parts = p.split("/")
    if "_lenh" in parts:
        return False
    name = parts[-1].lower()
    return name not in COMPANION_TEX


def _tex_name_key(path):
    name = str(path or "").replace("\\", "/").rsplit("/", 1)[-1].lower()
    if name == "de.tex":
        return (0, name)
    if name == "update.tex":
        return (1, name)
    return (2, name)


def lesson_tex_paths(path):
    """Mọi file .tex cùng thư mục bài (de / update / dang-...)."""
    folder = lesson_folder(path)
    found = []
    for x in index_data().get("lessons") or []:
        p = str(x.get("path") or x.get("file") or "").replace("\\", "/")
        if is_bank_question_tex(p) and lesson_folder(p) == folder:
            found.append(p)
    p0 = str(path or "").replace("\\", "/")
    if is_bank_question_tex(p0) and p0 not in found:
        found.append(p0)
    try:
        dummy = folder + "/de.tex"
        _, local = _safe_repo_file(dummy)
        parent = local.parent
        if parent.is_dir():
            for f in sorted(parent.glob("*.tex")):
                rel = str(f.relative_to(ROOT)).replace("\\", "/")
                if is_bank_question_tex(rel) and rel not in found:
                    found.append(rel)
    except Exception:
        pass
    return sorted(set(found), key=_tex_name_key)


def lesson_card_title(folder, arr):
    name = str(folder or "").replace("\\", "/").rsplit("/", 1)[-1]
    if re.search(r"Bài\s+\d+", name, re.I):
        return name
    for x in arr or []:
        p = str(x.get("path") or x.get("file") or "").replace("\\", "/")
        if p.endswith("/de.tex"):
            t = str(x.get("BaiHoc") or x.get("De") or "").strip()
            if t:
                return t.split(" · ")[0].strip() or name
    for x in arr or []:
        t = str(x.get("BaiHoc") or x.get("De") or "").strip()
        if t:
            return t.split(" · ")[0].strip() or name
    return name


def merge_catalog_lessons(items):
    """Gộp mọi .tex cùng thư mục thành một thẻ bài."""
    buckets = {}
    for x in items or []:
        if not isinstance(x, dict):
            continue
        p = str(x.get("path") or x.get("file") or "").replace("\\", "/")
        if not p or not is_bank_question_tex(p):
            continue
        buckets.setdefault(lesson_folder(p), []).append(x)
    out = []
    for folder, arr in buckets.items():
        arr = sorted(arr, key=lambda z: _tex_name_key(str(z.get("path") or z.get("file") or "")))
        canon = dict(arr[0])
        path = str(canon.get("path") or canon.get("file") or "")
        dang, kinds, n, order = {}, {}, 0, []
        for x in arr:
            n += int(x.get("questions") or x.get("count") or 0)
            src = x.get("dang") or {}
            seen_here = [str(nm) for nm in (x.get("dang_order") or []) if str(nm) in src]
            for k in src:
                if str(k) not in seen_here:
                    seen_here.append(str(k))
            for name in seen_here:
                if name not in dang:
                    order.append(name)
                try:
                    dang[name] = dang.get(name, 0) + int(src.get(name) or 0)
                except (TypeError, ValueError):
                    pass
            for dname, bucket in (x.get("dang_kinds") or {}).items():
                dst = kinds.setdefault(str(dname), {"TN": 0, "DS": 0, "TLN": 0, "TL": 0})
                if isinstance(bucket, dict):
                    for kk, vv in bucket.items():
                        dst[kk] = dst.get(kk, 0) + int(vv or 0)
        canon["path"] = path
        canon["file"] = path
        canon["id"] = path
        title = lesson_card_title(folder, arr)
        canon["BaiHoc"] = title
        canon["De"] = title
        canon["questions"] = n
        canon["count"] = n
        canon["dang"] = dang
        canon["dang_order"] = order
        canon["dang_kinds"] = kinds
        out.append(canon)
    return out


def dang_pairs_of(item):
    """Danh sách (tên dạng, số câu) theo thứ tự đã gộp — không xếp ABC."""
    dangs = item.get("dang") or {}
    order = item.get("dang_order")
    names = []
    if isinstance(order, list) and order:
        for nm in order:
            s = str(nm)
            if s in dangs and s not in names:
                names.append(s)
        for k in dangs:
            if str(k) not in names:
                names.append(str(k))
    else:
        names = [str(k) for k in dangs]
    pairs = []
    for name in names:
        try:
            cnt = int(dangs.get(name) or 0)
        except (TypeError, ValueError):
            continue
        if cnt > 0:
            pairs.append((name, cnt))
    return pairs


def overlay_live_dangs(item, path):
    """Bài đang mở: sidebar dùng đúng parse TEX như tab dạng."""
    if lesson_folder(str((item or {}).get("path") or "")) != lesson_folder(path):
        return item
    try:
        qs = load_lesson_questions(path)
    except Exception:
        return item
    names, counts = dang_names_of(qs)
    per, _allc = dang_kind_counts_of(qs)
    out = dict(item or {})
    out["dang"] = counts
    out["dang_order"] = names
    out["dang_kinds"] = per
    out["questions"] = len(qs)
    out["count"] = len(qs)
    return out


def chapter_lessons_for(path, items=None):
    """Các bài đã gộp file, cùng môn/lớp/chương với path."""
    if items is None:
        raw = [
            x
            for x in (index_data().get("lessons") or [])
            if isinstance(x, dict) and str(x.get("path") or x.get("file") or "").startswith("ngan-hang/")
        ]
        items = merge_catalog_lessons(raw)
    folder = lesson_folder(path)
    cur = next((x for x in items if lesson_folder(str(x.get("path") or x.get("file") or "")) == folder), None)
    if not cur:
        return [], None
    key = (str(cur.get("Mon") or ""), str(cur.get("Lop") or ""), str(cur.get("Chuong") or ""))
    sibs = [
        x
        for x in items
        if (str(x.get("Mon") or ""), str(x.get("Lop") or ""), str(x.get("Chuong") or "")) == key
    ]
    sibs.sort(key=_lesson_sort_key)
    return sibs, cur


def chapter_nav_html(path):
    sibs, cur = chapter_lessons_for(path)
    if not sibs:
        return ""
    mon = html.escape(str((cur or {}).get("Mon") or ""))
    lop = html.escape(str((cur or {}).get("Lop") or ""))
    chuong = html.escape(str((cur or {}).get("Chuong") or ""))
    cur_folder = lesson_folder(path)
    tabs = []
    for x in sibs:
        p = str(x.get("path") or x.get("file") or "")
        href = urllib.parse.quote(p, safe="")
        title = html.escape(str(x.get("BaiHoc") or x.get("De") or ""))
        n = int(x.get("questions") or x.get("count") or 0)
        cls = "baitab on" if lesson_folder(p) == cur_folder else "baitab"
        tabs.append(f"<a class='{cls}' href='/member/select?path={href}'>{title}<span class='tag'>{n}</span></a>")
    ch_href = (
        "/member/chapter?mon=" + urllib.parse.quote(str((cur or {}).get("Mon") or ""), safe="")
        + "&lop=" + urllib.parse.quote(str((cur or {}).get("Lop") or ""), safe="")
        + "&chuong=" + urllib.parse.quote(str((cur or {}).get("Chuong") or ""), safe="")
        + "&path=" + urllib.parse.quote(str(path or ""), safe="")
    )
    return (
        f"<div class='chaptree'><div class='titlebar'>{mon} · Lớp {lop} · {chuong} · <a href='{html.escape(ch_href, quote=True)}'>Lọc cả chương</a></div>"
        "<p class='muted' style='margin:8px 0 6px'>Cùng một chương: mỗi bài một lần. Dạng nằm trong bài. Bấm Lọc cả chương để tách đề vào đúng bài và dạng.</p>"
        f"<div class='bairow'>{''.join(tabs)}</div></div>"
        "<style>.chaptree{margin-bottom:14px}.bairow{display:flex;flex-wrap:wrap;gap:8px}"
        ".baitab{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:8px 10px;border:1px solid #c9d8e8;border-radius:9px;background:#fff;text-decoration:none;color:#173a5e;font-weight:700;font-size:13px;line-height:1.35}"
        ".baitab.on{background:#145bb0;color:#fff;border-color:#145bb0}.baitab.on .tag{background:#fff;color:#145bb0}</style>"
    )


def catalog_items_for(m=None):
    raw = [
        x
        for x in (index_data().get("lessons") or [])
        if isinstance(x, dict) and str(x.get("path") or x.get("file") or "").startswith("ngan-hang/")
    ]
    items = merge_catalog_lessons(raw)
    if m:
        items = [x for x in items if can_view(m, str(x.get("path") or x.get("file") or ""))]
    else:
        items = [x for x in items if str(lesson_level(str(x.get("path") or x.get("file") or ""))).upper() != "VIP"]
    return items


def lesson_drawer_html(m=None, current_path="", current_dang=""):
    items = catalog_items_for(m)
    cur_folder = lesson_folder(current_path) if current_path else ""
    current_dang = str(current_dang or "").strip()
    guest = not m
    tree = {}
    for x in items:
        mon = str(x.get("Mon") or "Khác").strip() or "Khác"
        lop = str(x.get("Lop") or "?").strip() or "?"
        chuong = str(x.get("Chuong") or "Chưa xác định").strip() or "Chưa xác định"
        tree.setdefault(mon, {}).setdefault(lop, {}).setdefault(chuong, []).append(x)

    def lop_key(s):
        return (0, int(s)) if str(s).isdigit() else (1, str(s))

    blocks = []
    for mon in sorted(tree):
        lop_bits = []
        open_mon = False
        for lop in sorted(tree[mon], key=lop_key):
            chuong_bits = []
            open_lop = False
            for chuong in sorted(tree[mon][lop]):
                bais = []
                open_ch = False
                arr = sorted(tree[mon][lop][chuong], key=_lesson_sort_key)
                for x in arr:
                    p = str(x.get("path") or x.get("file") or "")
                    on = bool(cur_folder) and lesson_folder(p) == cur_folder
                    if on:
                        open_ch = True
                        x = overlay_live_dangs(x, current_path)
                    n = int(x.get("questions") or x.get("count") or 0)
                    title = html.escape(str(x.get("BaiHoc") or x.get("De") or "Bài"))
                    pairs = dang_pairs_of(x)
                    dang_kinds = x.get("dang_kinds") or {}
                    all_kinds = {k: 0 for k in KIND_ORDER}
                    for bucket in dang_kinds.values():
                        if not isinstance(bucket, dict):
                            continue
                        for kk, vv in bucket.items():
                            if kk in all_kinds:
                                try:
                                    all_kinds[kk] += int(vv or 0)
                                except (TypeError, ValueError):
                                    pass
                    dlinks = []
                    try:
                        import lythuyet as _lt
                        admin_see = (not guest) and has_full_bank_access()
                        for kind, meta in _lt.TRACKS.items():
                            if not _lt.companion_visible(p, kind, for_admin=admin_see):
                                continue
                            href = meta["route"] + "?path=" + urllib.parse.quote(p, safe="")
                            on_k = on and str(request.path or "").rstrip("/") == meta["route"]
                            st = _lt.companion_access_label(p, kind, m)
                            dlinks.append(
                                f"<a class='drawdang{' on' if on_k else ''}' href='{html.escape(href, quote=True)}'><span class='drawname'>{html.escape(meta['icon'] + ' ' + meta['label'])}</span><span class='drawn'>{html.escape(st)}</span></a>"
                            )
                    except Exception:
                        pass
                    do_practice = can_practice(m, p)
                    dlinks.append(
                        f"<a class='drawdang{' on' if on and not current_dang else ''}' href='{html.escape(_go_kind_href(p, '', '', practice=do_practice), quote=True)}'><span class='drawname'>Cả bài</span><span class='drawn'>{n}</span>{kind_chips_html(all_kinds)}</a>"
                    )
                    for i, (dname, cnt) in enumerate(pairs, 1):
                        short = dname if len(dname) <= 48 else dname[:47] + "…"
                        on_d = on and current_dang == dname
                        dlinks.append(
                            f"<a class='drawdang{' on' if on_d else ''}' href='{html.escape(_go_kind_href(p, dname, '', practice=do_practice), quote=True)}' title='{html.escape(dname, quote=True)}'><span class='drawname'>{i}. {html.escape(short)}</span><span class='drawn'>{cnt}</span>{kind_chips_html(dang_kinds.get(dname))}</a>"
                        )
                    bais.append(
                        f"<details class='drawbaiwrap'{' open' if on else ''}>"
                        f"<summary class='drawbai{' on' if on else ''}'><span class='drawname'>{title}</span><span class='drawn'>{n}</span></summary>"
                        f"<div class='drawdangs'>{''.join(dlinks)}</div></details>"
                    )
                if has_full_bank_access():
                    mx_href = (
                        "/member/chapter/matrix?mon=" + urllib.parse.quote(mon, safe="")
                        + "&lop=" + urllib.parse.quote(str(lop), safe="")
                        + "&chuong=" + urllib.parse.quote(chuong, safe="")
                    )
                    bais.insert(
                        0,
                        f"<a class='drawdang' href='{html.escape(mx_href, quote=True)}'><span class='drawname'>📝 Tạo đề theo ma trận</span></a>",
                    )
                if open_ch:
                    open_lop = True
                ch_n = 0
                for x in arr:
                    try:
                        ch_n += int(x.get("questions") or x.get("count") or 0)
                    except (TypeError, ValueError):
                        pass
                first_p = str((arr[0] or {}).get("path") or (arr[0] or {}).get("file") or "") if arr else ""
                ch_href = (
                    "/member/chapter?mon=" + urllib.parse.quote(mon, safe="")
                    + "&lop=" + urllib.parse.quote(str(lop), safe="")
                    + "&chuong=" + urllib.parse.quote(chuong, safe="")
                    + "&path=" + urllib.parse.quote(first_p, safe="")
                )
                chuong_bits.append(
                    f"<details class='drawchuong'{' open' if open_ch else ''}>"
                    f"<summary><a class='drawchlink' href='{html.escape(ch_href, quote=True)}' onclick='event.stopPropagation()' title='Mở cả chương và lọc đề vào từng bài, từng dạng'>{html.escape(chuong)}</a><span class='drawn'>{ch_n}</span></summary>"
                    f"<div class='drawbais'>{''.join(bais)}</div></details>"
                )
            if open_lop:
                open_mon = True
            lop_bits.append(
                f"<details class='drawlop'{' open' if open_lop else ''}>"
                f"<summary>Lớp {html.escape(lop)}</summary>"
                f"<div class='drawnest'>{''.join(chuong_bits)}</div></details>"
            )
        blocks.append(
            f"<details class='drawmon'{' open' if open_mon or len(tree)==1 else ''}>"
            f"<summary>{html.escape(mon)}</summary>"
            f"<div class='drawnest'>{''.join(lop_bits)}</div></details>"
        )
    inner = "".join(blocks) or "<p class='muted' style='padding:12px'>Chưa có bài.</p>"
    return (
        "<div id='ldvlDrawer' class='drawer' aria-hidden='true'>"
        "<div class='drawer-back' id='ldvlDrawerBack'></div>"
        "<aside class='drawer-panel' role='dialog' aria-label='Chọn bài'>"
        "<div class='drawer-head'><b>📚 Chọn bài</b>"
        "<button type='button' class='btn' id='ldvlDrawerClose'>✕</button></div>"
        "<p class='drawer-hint'>Bấm tên chương để lọc cả chương vào các bài và dạng. Bấm bài → dạng để mở một chỗ.</p>"
        "<style>.drawchlink{color:inherit;font-weight:800;text-decoration:underline;text-underline-offset:2px}.drawchuong>summary{display:flex;justify-content:space-between;gap:8px;align-items:center}</style>"
        "<div class='drawer-search-wrap'><input id='ldvlDrawerSearch' type='search' placeholder='🔎 Tìm bài hoặc dạng bài...' aria-label='Tìm trong danh sách bài' autocomplete='off'></div>"
        f"<div class='drawer-tree'>{inner}</div></aside></div>"
        "<script>(function(){const input=document.getElementById('ldvlDrawerSearch');if(!input)return;"
        "const tree=document.querySelector('.drawer-tree');if(!tree)return;"
        "input.addEventListener('input',function(){const q=this.value.trim().toLocaleLowerCase('vi');"
        "tree.querySelectorAll('.drawdang').forEach(el=>el.classList.toggle('drawer-filter-hidden',!!q&&!el.textContent.toLocaleLowerCase('vi').includes(q)));"
        "tree.querySelectorAll('.drawbaiwrap').forEach(el=>{const own=(el.querySelector('summary')||el).textContent.toLocaleLowerCase('vi').includes(q);"
        "const hits=el.querySelectorAll('.drawdang:not(.drawer-filter-hidden)').length;"
        "el.classList.toggle('drawer-filter-hidden',!!q&&!own&&!hits);if(q&&(own||hits))el.open=true;"
        "if(q&&own)el.querySelectorAll('.drawdang').forEach(d=>d.classList.remove('drawer-filter-hidden'));});"
        "tree.querySelectorAll('.drawchuong').forEach(el=>{const own=(el.querySelector('summary')||el).textContent.toLocaleLowerCase('vi').includes(q);"
        "const hits=el.querySelectorAll('.drawbaiwrap:not(.drawer-filter-hidden)').length;"
        "el.classList.toggle('drawer-filter-hidden',!!q&&!own&&!hits);if(q&&(own||hits))el.open=true;});"
        "tree.querySelectorAll(':scope > details').forEach(el=>{const hits=el.querySelectorAll('.drawbaiwrap:not(.drawer-filter-hidden)').length;"
        "el.classList.toggle('drawer-filter-hidden',!!q&&!hits);if(q&&hits)el.open=true;});"
        "});})();</script>"
    )


def admin_tex_select_html(path):
    files = lesson_tex_paths(path)
    if len(files) <= 1:
        return ""
    cur = str(path or "").replace("\\", "/")
    opts = []
    for fp in files:
        name = fp.rsplit("/", 1)[-1]
        sel = " selected" if fp.replace("\\", "/") == cur else ""
        opts.append(f"<option value='{html.escape(fp, quote=True)}'{sel}>{html.escape(name)}</option>")
    return (
        "<div class='notice' style='margin-bottom:10px'><b>ADMIN · file TEX đang sửa</b> "
        "<span class='muted'>(chỉ khi gán ID / AI / tách / gom — học viên không thấy danh sách file)</span><br>"
        "<select id='adminTex' style='margin-top:6px;max-width:min(100%,460px);padding:7px 8px'>"
        + "".join(opts)
        + "</select></div>"
        "<script>(function(){var s=document.getElementById('adminTex');if(s)s.addEventListener('change',function(){location.href='/member/select?path='+encodeURIComponent(this.value)})})()</script>"
    )


def theory_catalog_html(path, guest=False):
    """Dòng + nút Lý thuyết / Dạng mẫu trên mục lục (khi có lt.tex / pp.tex)."""
    rows, btns = [], []
    try:
        import lythuyet as _lt
    except Exception:
        return "", ""
    admin_see = (not guest) and has_full_bank_access()
    for kind, meta in _lt.TRACKS.items():
        if not _lt.companion_exists(path, kind):
            continue
        ok = _lt.is_approved(path, kind)
        if not admin_see and not ok:
            continue
        href = meta["route"] + "?path=" + urllib.parse.quote(str(path or ""), safe="")
        safe = html.escape(href, quote=True)
        cls = "ltrow" if kind == "lt" else "pprow"
        btncls = "ltbtn" if kind == "lt" else "ppbtn"
        lab_fn = getattr(_lt, "companion_access_label", None)
        if lab_fn:
            st = lab_fn(path, kind, None if guest else member_current())
        else:
            st = "Đã duyệt" if ok else "Chờ duyệt"
        label = html.escape(meta["icon"] + " " + meta["label"])
        rows.append(
            f"<a class='dangrow danglink {cls}' href='{safe}'>"
            f"<span class='dangname'>{label}</span>"
            f"<span class='dangkinds'><span class='kind ktotal'>{html.escape(st)}</span></span></a>"
        )
        btns.append(f"<a class='btn {btncls}' href='{safe}'>{label} · {html.escape(st)}</a>")
    return "".join(rows), "".join(btns)


def catalog_chapter_html(mon, lop, chuong, arr, dang_link=True):
    """Một chương: danh sách bài xổ dạng, không tách thẻ theo file."""
    bits = []
    guest = not member_current()
    for x in sorted(arr, key=_lesson_sort_key):
        path = str(x.get("path") or x.get("file") or "")
        title = str(x.get("BaiHoc") or x.get("De") or path.rsplit("/", 1)[-1])
        cnt = int(x.get("questions") or x.get("count") or 0)
        href = urllib.parse.quote(path, safe="")
        kinds = x.get("dang_kinds") or {}
        lt_row, lt_btn = theory_catalog_html(path, guest=guest)
        dh = lt_row
        if dang_link:
            dh += "".join(
                dang_link_html(path, k, v, kinds.get(str(k)), n=i)
                for i, (k, v) in enumerate(dang_pairs_of(x), 1)
            )
        bits.append(
            "<div class='baiacc'><div class='baiacc-top'>"
            f"<details><summary><b>{html.escape(title)}</b> <span class='tag'>{cnt} câu</span></summary>"
            f"<div class='dang'><b>📌 Dạng trong bài này</b>{dh or '<div class=muted>Chưa có dạng</div>'}</div>"
            "</details>"
            f"<div class='baiacc-btns'>{lt_btn}<a class='btn primary' href='/member/select?path={href}'>Mở bài</a></div></div></div>"
        )
    return (
        f"<section class='chapterbox' style='margin-top:10px'><div class='titlebar'>{html.escape(str(mon))} · Lớp {html.escape(str(lop))} · {html.escape(str(chuong))}</div>"
        "<div class='chlist' style='display:grid;gap:8px;margin-top:8px;padding:8px;border:1px solid #d8e3ee;border-radius:10px;background:#f7fbff'>"
        + "".join(bits)
        + "</div></section>"
        "<style>.baiacc-top{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start}.baiacc-top details{flex:1 1 min(100%,36rem);min-width:0}"
        ".baiacc-top summary{cursor:pointer;padding:8px 4px}.baiacc-btns{display:flex;flex-direction:row;flex-wrap:wrap;gap:6px;flex:1 1 12rem;margin-top:6px}"
        ".ltrow{background:#f5f3ff;border:1px solid #ddd6fe;border-radius:10px;padding:8px 10px;margin:8px 0 6px}"
        ".ltrow .dangname{font-weight:700;color:#5b21b6}.ltbtn{background:#f5f3ff;border-color:#c4b5fd;color:#5b21b6}"
        ".pprow{background:#ecfeff;border:1px solid #a5f3fc;border-radius:10px;padding:8px 10px;margin:0 0 6px}"
        ".pprow .dangname{font-weight:700;color:#0e7490}.ppbtn{background:#ecfeff;border-color:#67e8f9;color:#0e7490}</style>"
    )


def parse_lesson_questions(path):
    """Mọi câu trong các .tex cùng bài; idx không trùng giữa file."""
    out = []
    n = 0
    for fp in lesson_tex_paths(path):
        try:
            _, tex = read_tex(fp)
        except Exception:
            continue
        for q in parse_questions(tex):
            q = dict(q)
            q["src"] = fp
            try:
                q["file_idx"] = int(q.get("idx") or 0)
            except (TypeError, ValueError):
                q["file_idx"] = 0
            q["idx"] = n
            n += 1
            out.append(q)
    return nest_developments(out)


def get_braced(text,pos):
    while pos<len(text) and text[pos].isspace():pos+=1
    if pos>=len(text) or text[pos]!='{':return None,pos
    pos+=1;depth=1;out=[]
    while pos<len(text):
        c=text[pos];prev=text[pos-1] if pos else ''
        if c=='{' and prev!='\\':depth+=1
        elif c=='}' and prev!='\\':
            depth-=1
            if depth==0:return ''.join(out),pos+1
        out.append(c);pos+=1
    return None,pos

def command_args(block,cmd):
    m=re.search(re.escape(cmd)+r'\b',block,re.I)
    if not m:return []
    vals=[];p=m.end()
    while p<len(block) and block[p].isspace():
        p+=1
    if p<len(block) and block[p]=='[':
        depth=1;p+=1
        while p<len(block) and depth:
            if block[p]=='[': depth+=1
            elif block[p]==']': depth-=1
            p+=1
    while True:
        v,p2=get_braced(block,p)
        if v is None:break
        vals.append(v);p=p2
    return vals

def _tex_first_sentence(s):
    s=str(s or '').strip()
    if not s:return ''
    out=[]; math=False
    for i,c in enumerate(s):
        if c=='$':
            math=not math; out.append(c); continue
        if (not math) and c in '.!?' and (i+1>=len(s) or s[i+1] in ' \n\t'):
            out.append(c); break
        out.append(c)
    t=''.join(out).strip()
    t=re.split(r'\s+Mệnh đề cho\b', t, 1, flags=re.I)[0].strip()
    return t

def ds_statements_from_solution(sol):
    """Khi \\choiceTF trống, tách 4 mệnh đề + đúng/sai từ lời giải A./B./C./D."""
    sol=str(sol or '')
    out=[]
    for m in re.finditer(
        r'(?m)^\s*([A-D])\s*[\.\)]\s*(Đúng|Sai)\b\s*[—\-–:]?\s*(.*?)(?=(?:^\s*[A-D]\s*[\.\)])|\Z)',
        sol, re.I|re.S):
        ok=m.group(2).casefold()=='đúng'
        rest=m.group(3).strip()
        claim=re.search(r'Mệnh đề cho là\s*(.+?)(?:\s*[,.]|\s+do đó|\Z)', rest, re.I|re.S)
        first_math=re.search(r'\$[^$]+\$', rest)
        if claim and first_math:
            math_inner=first_math.group(0).strip('$').split('=',1)[0].strip()
            stmt=('$'+math_inner+'$ = '+claim.group(1).strip()).strip()
            stmt=re.sub(r'\s+',' ',stmt)
        else:
            rest=re.sub(r'^(?:Ta có|Vì|Do)\s+', '', rest, flags=re.I)
            stmt=_tex_first_sentence(rest)
        if len(re.findall(r'[A-Za-zÀ-ỹ0-9]', stmt))<2:
            stmt=(m.group(3).strip().split('\n') or [''])[0].strip()
        if stmt:
            out.append({'text':stmt,'correct':ok})
    return out[:4]

def split_true_mark(s):
    """\\True có thể dính khoảng trắng: { \\True $99$ ... } — web vẫn nhận đáp án đúng."""
    t = str(s or '').strip()
    ok = bool(re.match(r'^\\True\b', t, re.I))
    if ok:
        t = re.sub(r'^\\True\b\s*', '', t, flags=re.I)
    return t, ok

def peel_tex_breaks(s):
    """TeX: \\ cuối dòng là nối dòng, không in ra web."""
    s = re.sub(r'\\\s*\r?\n', ' ', str(s or ''))
    s = re.sub(r'\\\s*$', '', s)
    return s

def solution_of(block):
    m=re.search(r'\\loigiai\s*\{',block,re.I)
    if not m:return ''
    v,_=get_braced(block,m.end()-1);return v or ''

def strip_loigiai(s):
    """Gỡ \\loigiai{...} khỏi đề — lời giải chỉ nằm ở trường solution."""
    s=s or ''
    s=re.sub(r'\\begin\s*\{\s*loigiai\s*\}.*?\\end\s*\{\s*loigiai\s*\}','',s,flags=re.I|re.S)
    while True:
        m=re.search(r'\\loigiai\s*\{',s,re.I)
        if not m:break
        val,end=get_braced(s,m.end()-1)
        if val is None:
            s=s[:m.start()];break
        s=s[:m.start()]+s[end:]
    return re.sub(r'\\loigiai\b','',s,flags=re.I)

def extract_nguon(s):
    """Tất cả \\nguon{...} trong khối (giữ thứ tự, bỏ trùng)."""
    found=[]; i=0; s=s or ''
    while True:
        m=re.search(r'\\nguon\s*\{', s[i:], re.I)
        if not m: break
        abs0=i+m.start()
        val,end=get_braced(s, i+m.end()-1)
        if val:
            t=re.sub(r'\s+',' ', val).strip()
            if t and t not in found:
                found.append(t)
        i=(end if end and end>abs0 else abs0+1)
        if i<=abs0: i=abs0+1
    return found

def strip_nguon(s):
    s=s or ''
    while True:
        m=re.search(r'\\nguon\s*\{', s, re.I)
        if not m: break
        _,end=get_braced(s, m.end()-1)
        s=s[:m.start()]+s[end:]
    return re.sub(r'\$\s*\$','',s)

def nguon_html(q):
    n=str((q or {}).get('nguon') or '').strip()
    if not n: return ''
    return f'<span class="nguon">Nguồn: {html.escape(n)}</span>'

def dang_link_html(path, dang, total, kinds=None, n=0):
    """Một dòng dạng bài trên mục lục: số thứ tự + tên thường màu xanh + 4 loại."""
    href=urllib.parse.quote(str(path or ''), safe='')
    name=str(dang or 'Chưa phân dạng')
    s=kinds if isinstance(kinds, dict) else {}
    tn=int(s.get('TN') or 0); ds=int(s.get('DS') or 0); tln=int(s.get('TLN') or 0); tl=int(s.get('TL') or 0)
    tot=int(total or 0) or (tn+ds+tln+tl)
    try: seq=int(n or 0)
    except Exception: seq=0
    no=f"<span class='dangno'>{seq}.</span>" if seq else ""
    return (
        f"<a class='dangrow danglink' data-dang='{html.escape(name, quote=True)}' href='/member/dang?path={href}&dang={urllib.parse.quote(name)}'>"
        f"<span class='dangname'>{no}{html.escape(name)}</span>"
        f"<span class='dangkinds'><span class='kind'>TN {tn}</span><span class='kind'>ĐS {ds}</span>"
        f"<span class='kind'>TLN {tln}</span><span class='kind'>TL {tl}</span>"
        f"<span class='kind ktotal'>{tot} câu</span></span></a>"
    )

def strip_bank_meta(s):
    """Gỡ ID/HienID/begin{ex}, giữ TikZ và tabular để latex_to_web vẽ."""
    s=strip_nguon(s or '')
    s=re.sub(r'\\begin\s*\{\s*(ex|bt)\s*\}','',s,flags=re.I)
    s=re.sub(r'\\end\s*\{\s*(ex|bt)\s*\}','',s,flags=re.I)
    s=re.sub(r'%\s*ID\s*:[^\n]*','',s,flags=re.I)
    s=re.sub(r'%\s*Mức\s*:[^\n]*','',s,flags=re.I)
    s=re.sub(r'%HienID','',s,flags=re.I)
    s=re.sub(r'%\s*\[[^\]]+\]','',s)
    s=re.sub(r'\{[^\}]*\\ttfamily\s*\[[^\]]+\]\}','',s)
    s=re.sub(r'\\color\s*\{\s*red\s*\}','',s,flags=re.I)
    s=re.sub(r'\\(?:footnotesize|ttfamily|par)\b',' ',s,flags=re.I)
    s=re.sub(r'\{\s*\[[A-Za-z0-9._-]+\]\s*\}','',s)
    s=re.sub(r'\[(?=[A-Za-z]{1,4}\d)[A-Za-z0-9._-]{3,}\]','',s)
    s=re.sub(r'\\lq\s*\\lq','«',s,flags=re.I);s=re.sub(r'\\rq\s*\\rq','»',s,flags=re.I)
    s=re.sub(r'\\lq\b','«',s,flags=re.I);s=re.sub(r'\\rq\b','»',s,flags=re.I)
    s=_thin_space_outside_math(s)
    return s.strip()

def clean_latex_web(s):
    return strip_bank_meta(s or '')

def html_question(s, tex_path=None):
    token = None
    if tex_path:
        token = _TEX_SRC.set(str(tex_path).replace("\\", "/"))
    try:
        return latex_to_web(s or "")
    finally:
        if token is not None:
            _TEX_SRC.reset(token)

_MATH_CHUNK = re.compile(
    r"(\${2}[^$]+\${2}|\$[^$]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])"
)


def _wrap_bare_arrows(chunk):
    """Bọc vectơ nằm ngoài $...$ — không chèn $ vào giữa công thức đã có."""
    chunk = str(chunk or "")
    chunk = re.sub(
        r"(?<![\\A-Za-z])(over(?:left|right|leftright)arrow)\s*\{([^{}]*)\}",
        r"\\\1{\2}",
        chunk,
    )
    for cmd in ("overrightarrow", "overleftarrow", "overleftrightarrow", "vec"):
        chunk = re.sub(rf"\\{cmd}\s*\{{([^{{}}]*)\}}", rf"$\\{cmd}{{\1}}$", chunk)
    return chunk


def _wrap_unicode_math(chunk: str) -> str:
    """Chữ có dấu trong công thức (Q_{tổng}) phải nằm trong \\text thì MathJax mới vẽ.
    % trần trong công thức bị TeX hiểu là chú thích — giữ thành \\%."""
    parts = re.split(r"(\\(?:text|mathrm|textbf|textit)\{[^{}]*\})", chunk or "")
    out = []

    def word(m):
        w = m.group(0)
        if any(ord(ch) > 127 for ch in w):
            return "\\text{" + w + "}"
        return w

    for i, part in enumerate(parts):
        if i % 2:
            out.append(part)
            continue
        part = re.sub(r"(?<!\\)%", r"\\%", part)
        part = re.sub(r"[A-Za-z0-9À-ỹ]*[^\x00-\x7F][A-Za-z0-9À-ỹ]*", word, part)
        out.append(part)
    return "".join(out)


_THOUSAND_RE = re.compile(r"(?<![\d.,\\])(\d{4,})(?!\d)")


def _space_digit_groups(chunk):
    """2101440 → 2\\,101\\,440 khi vẽ, để tách hàng nghìn và hàng triệu. Không đụng phần thập phân sau dấu phẩy."""
    parts = re.split(r"(\\(?:text|mathrm|textbf|textit)\{[^{}]*\})", chunk or "")
    out = []

    def grouped(m):
        s = m.group(1)
        bits = []
        while len(s) > 3:
            bits.append(s[-3:])
            s = s[:-3]
        bits.append(s)
        bits.reverse()
        return r"\,".join(bits)

    for i, part in enumerate(parts):
        if i % 2:
            out.append(part)
        else:
            out.append(_THOUSAND_RE.sub(grouped, part))
    return "".join(out)


def _thin_space_outside_math(s):
    """\\, trong $...$ giữ nguyên (đơn vị \\,\\mathrm). Ngoài công thức thì thành khoảng trắng, trừ khi đứng trước chữ số."""
    parts = re.split(
        r"(\${2}[^$]+\${2}|\$[^$]+\$|\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\])",
        s or "",
    )
    out = []
    for i, part in enumerate(parts):
        if i % 2:
            out.append(part)
        else:
            out.append(re.sub(r"\\,(?!\d)", " ", part))
    return "".join(out)


_UNIT_ALT = (
    r"m/s\^\{2\}|m/s\^2|kg/m\^\{3\}|kg/m\^3|J/kg\.K|J/kg|rad/s|m/s|"
    r"kWh|°C|\\circ\s*C|kPa|MPa|kHz|kJ|MJ|mJ|kW|MW|kN|"
    r"kg|mg|km|cm|mm|dm|ms|kV|mV|mol|eV|Pa|Hz|rad|atm|cal|min|"
    r"J|W|N|V|A|K|g|m|s|h"
)


def _norm_unit_tex(unit):
    if unit == "°C" or re.fullmatch(r"\\circ\s*C", unit or ""):
        return r"^{\circ}\mathrm{C}"
    return r"\mathrm{" + unit + "}"


def _fix_measure(s):
    """$x=4,5$ cm → $x=4,5\\,\\mathrm{cm}$. Dấu phẩy thập phân xử lý sau, khi đã tách hàng nghìn."""
    unit = _UNIT_ALT
    after = re.compile(r"\$([^$]+?)\$\s*(" + unit + r")(?![A-Za-zÀ-ỹ0-9\\{])")

    def repl_after(m):
        inn = m.group(1).rstrip()
        if not re.search(r"[\d})]$", inn):
            return m.group(0)
        if re.search(r"\\mathrm\s*\{[^}]*\}\s*$", inn) or re.search(r"\^\{?\\circ\}?\s*\\mathrm\{C\}\s*$", inn):
            return m.group(0)
        return "$" + inn + r"\," + _norm_unit_tex(m.group(2)) + "$"

    s = after.sub(repl_after, s or "")
    inside = re.compile(r"\$([^$]*\d)\s+(" + unit + r")\s*\$")

    def repl_in(m):
        if r"\mathrm" in m.group(0):
            return m.group(0)
        return "$" + m.group(1) + r"\," + _norm_unit_tex(m.group(2)) + "$"

    return inside.sub(repl_in, s)


def _decimal_commas(chunk):
    """4,5 → 4{,}5 trong công thức, để MathJax không tách thành 4 , 5."""
    parts = re.split(r"(\\(?:text|mathrm|textbf|textit)\{[^{}]*\})", chunk or "")
    out = []
    for i, part in enumerate(parts):
        if i % 2:
            out.append(part)
        else:
            out.append(re.sub(r"(\d),(\d)", r"\1{,}\2", part))
    return "".join(out)


def prepare_math(s):
    """Giữ nguyên $...$; chỉ bọc \\overrightarrow / \\vec khi nằm ngoài công thức."""
    s = strip_bank_meta(s or "")
    s = _fix_measure(s)
    parts = _MATH_CHUNK.split(s)
    out = []
    for i, part in enumerate(parts):
        if i % 2:
            part = _space_digit_groups(_wrap_unicode_math(part))
            part = _decimal_commas(part)
            out.append(part)
        else:
            out.append(_wrap_bare_arrows(part))
    return "".join(out).strip()


def _blank_bare_amp(s):
    """& ngoài công thức làm vỡ HTML. & trong $...$ (hệ \\heva / cases) phải giữ."""
    parts = _MATH_CHUNK.split(s or "")
    out = []
    for i, part in enumerate(parts):
        if i % 2:
            out.append(part)
        else:
            out.append(re.sub(r"(?<!\\)&", " ", part))
    return "".join(out)


def _nl_to_br_outside_math(s):
    """Xuống dòng ngoài $...$. Không chèn <br> vào giữa một công thức."""
    parts = _MATH_CHUNK.split(s or "")
    out = []
    for i, part in enumerate(parts):
        if i % 2:
            out.append(part)
        else:
            out.append(part.replace("\n", "<br>\n"))
    return "".join(out)

TIKZ_RE=re.compile(r'\\begin\s*\{\s*tikzpicture\s*\}.*?\\end\s*\{\s*tikzpicture\s*\}',re.I|re.S)
TIKZ_CACHE=storage.DATA/'tikz-cache'

def tikz_hash(src):
    return hashlib.sha1((src or '').encode('utf-8')).hexdigest()

def tikz_standalone_document(tikz_code):
    """Giống app cũ: standalone + pgfplots khi có axis — TeX Live hoặc latex.ytotech.com."""
    code=(tikz_code or '').strip()
    uses_axis=bool(re.search(r'\\begin\s*\{\s*axis\s*\}', code, re.I)) or '\\addplot' in code
    lines=[
        r'\documentclass[tikz,border=3pt]{standalone}',
        r'\usepackage[utf8]{inputenc}',
        r'\usepackage[T5]{fontenc}',
        r'\usepackage[vietnamese]{babel}',
        r'\usepackage{amsmath,amssymb,amsfonts}',
        r'\usepackage{tikz,xcolor}',
        r'\usetikzlibrary{arrows,arrows.meta,calc,positioning,patterns,intersections,decorations.pathmorphing,decorations.markings,backgrounds,fit,shapes,shapes.geometric,angles,quotes,shadings,shadows}',
    ]
    if uses_axis:
        lines += [r'\usepackage{pgfplots}', r'\pgfplotsset{compat=1.18}']
    lines += [r'\begin{document}', code, r'\end{document}', '']
    return '\n'.join(lines)

_PDFLATEX_BIN=False

def pdflatex_bin():
    global _PDFLATEX_BIN
    if _PDFLATEX_BIN is not False:
        return _PDFLATEX_BIN or None
    found=shutil.which('pdflatex') or ''
    if not found:
        home=Path.home()
        cands=[]
        for y in range(2026,2018,-1):
            cands.append(Path(rf'C:\texlive\{y}\bin\windows\pdflatex.exe'))
            cands.append(Path(f'/usr/local/texlive/{y}/bin/x86_64-linux/pdflatex'))
        cands += [
            Path('/usr/bin/pdflatex'),
            Path(r'C:\Program Files\MiKTeX\miktex\bin\x64\pdflatex.exe'),
            home/'AppData'/'Local'/'Programs'/'MiKTeX'/'miktex'/'bin'/'x64'/'pdflatex.exe',
        ]
        for c in cands:
            if c.is_file():
                found=str(c); break
    _PDFLATEX_BIN=found or ''
    return _PDFLATEX_BIN or None

def _run_tex(cmd, cwd):
    kw=dict(cwd=str(cwd), capture_output=True, timeout=45)
    if os.name=='nt':
        kw['creationflags']=getattr(subprocess,'CREATE_NO_WINDOW',0)
    return subprocess.run(cmd, **kw)

def compile_tikz_pdf_via_cloud(tex_doc):
    """Biên dịch LaTeX → PDF qua latex.ytotech.com (Render không cần TeX Live)."""
    payload=json.dumps({'compiler':'pdflatex','resources':[{'main':True,'content':tex_doc}]}).encode('utf-8')
    try:
        req=urllib.request.Request(
            'https://latex.ytotech.com/builds/sync',
            data=payload,
            headers={'Content-Type':'application/json','User-Agent':'LDVL-TikZ/1'},
            method='POST',
        )
        with urllib.request.urlopen(req, timeout=75) as resp:
            data=resp.read()
        if data[:4]==b'%PDF':
            return data,''
        try:
            err=json.loads(data.decode('utf-8','replace'))
            return b'', str(err.get('logs') or err.get('message') or err)[:320]
        except Exception:
            return b'', 'Dịch vụ LaTeX trả lỗi không xác định.'
    except Exception as e:
        return b'', f'Không gọi được dịch vụ biên dịch LaTeX: {str(e)[:200]}'

TIKZ_TARGET_PX=1200

def pdf_bytes_to_png(pdf_bytes):
    """Xuất PNG với cạnh dài quy về ~1200px để mọi hình nét như nhau trong khung cố định."""
    if not pdf_bytes: return None
    try:
        import fitz
        doc=fitz.open(stream=pdf_bytes, filetype='pdf')
        if doc.page_count<1: return None
        page=doc.load_page(0)
        long_side=max(page.rect.width, page.rect.height) or 1
        zoom=max(1.0, min(6.0, TIKZ_TARGET_PX/long_side))
        pix=page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)
        return pix.tobytes('png')
    except Exception:
        return None

def compile_tikz_pdf_local(src):
    exe=pdflatex_bin()
    if not exe: return None
    try:
        with tempfile.TemporaryDirectory() as td:
            tdir=Path(td)
            (tdir/'fig.tex').write_text(tikz_standalone_document(src), encoding='utf-8')
            r=_run_tex([exe,'-no-shell-escape','-interaction=nonstopmode','-halt-on-error','-file-line-error','fig.tex'], tdir)
            pdf=tdir/'fig.pdf'
            if r.returncode!=0 or not pdf.is_file():
                return None
            return pdf.read_bytes()
    except Exception:
        return None

def pdf_to_png_bytes(pdf):
    blob=pdf_bytes_to_png(pdf)
    if blob: return blob
    cairo=shutil.which('pdftocairo')
    if not cairo: return None
    try:
        with tempfile.TemporaryDirectory() as td:
            tdir=Path(td)
            (tdir/'fig.pdf').write_bytes(pdf)
            _run_tex([cairo,'-png','-f','1','-l','1','-r','160',str(tdir/'fig.pdf'),str(tdir/'fig')], tdir)
            for name in ('fig-1.png','fig.png'):
                alt=tdir/name
                if alt.is_file(): return alt.read_bytes()
    except Exception:
        pass
    return None

def tikz_png_path(hid): return TIKZ_CACHE/f'{hid}.png'
def tikz_src_path(hid): return TIKZ_CACHE/f'{hid}.tex'

def tikz_remember(src):
    """Lưu mã TikZ theo hash để route ảnh vẽ sau — không biên dịch lúc dựng trang."""
    src=(src or '').strip()
    hid=tikz_hash(src)
    try:
        TIKZ_CACHE.mkdir(parents=True, exist_ok=True)
        p=tikz_src_path(hid)
        if not p.is_file():
            p.write_text(src, encoding='utf-8')
    except Exception:
        pass
    return hid

_TIKZ_LOCKS={}
_TIKZ_LOCKS_GUARD=threading.Lock()

def _tikz_lock(hid):
    with _TIKZ_LOCKS_GUARD:
        lock=_TIKZ_LOCKS.get(hid)
        if lock is None:
            lock=_TIKZ_LOCKS[hid]=threading.Lock()
        return lock

def repair_tikz(src):
    """Sửa TikZ do AI viết: parabola bend (a) and (b) không biên dịch được, chữ có dấu trong $...$ cũng vậy."""
    s = src or ""

    def parabola(m):
        draw, start, node, left, right = m.group(1), m.group(2), m.group(3), m.group(4), m.group(5)
        line = f"{draw}{left} parabola bend {start} {right};"
        if node:
            body = re.sub(r"^node\b", "", node.strip(), count=1, flags=re.I).strip()
            line += f"\n\\node at {start} {body};"
        return line

    s = re.sub(
        r"(\\draw\s*(?:\[[^\]]*\])?\s*)(\([^()\n]+\))\s*(node(?:\s*\[[^\]]*\])?\s*\{[^{}]*\})?\s*parabola\s+bend\s+(\([^()\n]+\))\s+and\s+(\([^()\n]+\))\s*;",
        parabola,
        s,
        flags=re.I,
    )
    s = re.sub(
        r"parabola\s+bend\s+(\([^()\n]+\))\s+and\s+(\([^()\n]+\))",
        r"parabola bend \1 \2",
        s,
        flags=re.I,
    )

    # Repair invalid relative node coordinates: "\node at (A) ++(dx,dy)".
    s = re.sub(
        r'(\\node(?:\s*\[[^\]]*\])?\s+at\s*)(\([^()\n]+\))\s*\+\+\s*(\([^()\n]+\))(?=\s*\{)',
        lambda m: m.group(1) + '($' + m.group(2) + '+' + m.group(3) + '$)',
        s,
    )

    def math_unicode(m):
        inner = m.group(1)
        parts = re.split(r"(\\text\{[^{}]*\})", inner)

        def word(w):
            t = w.group(0)
            if any(ord(c) > 127 for c in t):
                return r"\text{" + t + "}"
            return t

        out = []
        for i, part in enumerate(parts):
            if i % 2:
                out.append(part)
            else:
                out.append(re.sub(r"[A-Za-zÀ-ỹ]*[^\x00-\x7F][A-Za-zÀ-ỹ]*", word, part))
        return "$" + "".join(out) + "$"

    return re.sub(r"\$([^$]+)\$", math_unicode, s)


def tikz_build_png(hid, src='', allow_cloud=True):
    """Vẽ 1 hình rồi cache. Nhiều request cùng hình chỉ biên dịch một lần."""
    png=tikz_png_path(hid)
    if png.is_file() and png.stat().st_size>80:
        return png, ''
    src=(src or '').strip()
    if not src:
        p=tikz_src_path(hid)
        if p.is_file():
            src=p.read_text(encoding='utf-8', errors='replace').strip()
    src=repair_tikz(src)
    if not src or 'tikzpicture' not in src.lower():
        return None, 'Không tìm thấy mã TikZ của hình này.'
    with _tikz_lock(hid):
        if png.is_file() and png.stat().st_size>80:
            return png, ''
        pdf=compile_tikz_pdf_local(src)
        err=''
        if not pdf and allow_cloud:
            pdf, err=compile_tikz_pdf_via_cloud(tikz_standalone_document(src))
        if not pdf:
            return None, err or 'Chưa biên dịch được TikZ.'
        blob=pdf_to_png_bytes(pdf)
        if not blob:
            return None, 'Đã có PDF nhưng chưa chuyển được sang PNG (thiếu PyMuPDF).'
        try:
            TIKZ_CACHE.mkdir(parents=True, exist_ok=True)
            png.write_bytes(blob)
        except Exception as e:
            return None, f'Không ghi được ảnh: {str(e)[:120]}'
    return png, ''

def tikz_error_svg(msg):
    txt=html.escape(str(msg or 'Chưa vẽ được hình')[:110])
    return (
        "<svg xmlns='http://www.w3.org/2000/svg' width='420' height='70'>"
        "<rect width='420' height='70' rx='8' fill='#fff7ed' stroke='#fdba74'/>"
        f"<text x='210' y='32' font-family='Segoe UI,Arial' font-size='13' fill='#9a3412' text-anchor='middle'>Chưa vẽ được hình TikZ</text>"
        f"<text x='210' y='52' font-family='Segoe UI,Arial' font-size='11' fill='#c2410c' text-anchor='middle'>{txt}</text>"
        "</svg>"
    )

def strip_resizebox(s):
    s=s or ''
    while True:
        m=re.search(r'\\resizebox\s*\{', s, re.I)
        if not m: return s
        _,p1=get_braced(s, m.end()-1)
        _,p2=get_braced(s, p1)
        body,p3=get_braced(s, p2)
        if body is None: return s[:m.start()]+s[m.end():]
        s=s[:m.start()]+body+s[p3:]

def skip_braced(s, pos, n=1):
    p=pos
    for _ in range(n):
        q=p
        while q<len(s) and s[q].isspace(): q+=1
        if q<len(s) and s[q]=='{':
            _,p=get_braced(s,q)
        else:
            break
    return p

def strip_wrapfigure(s):
    s=s or ''
    while True:
        m=re.search(r'\\begin\s*\{\s*wrapfigure\s*\}', s, re.I)
        if not m: return s
        p=skip_braced(s, m.end(), 2)
        em=re.search(r'\\end\s*\{\s*wrapfigure\s*\}', s[p:], re.I)
        if not em:
            s=s[:m.start()]+s[p:]
            continue
        s=s[:m.start()]+s[p:p+em.start()]+s[p+em.end():]

def peel_immini(s):
    """Đưa hình \\immini ra cạnh đề, không để TikZ rơi sau \\choice."""
    s=s or ''
    while True:
        m=re.search(r'\\immini\s*(?:\[[^\]]*\])?\s*', s, re.I)
        if not m: return s
        a,p1=get_braced(s, m.end())
        if a is None: return s
        fig,p2=get_braced(s, p1)
        if fig is None:
            fig,p2='',p1
        parts=re.split(r'(\\(?:choiceTF|choice|shortans)\b)', a, 1, flags=re.I)
        if len(parts)>=3:
            rebuilt=parts[0]+'\n'+fig+'\n'+parts[1]+parts[2]
        else:
            rebuilt=a+'\n'+fig
        s=s[:m.start()]+rebuilt+s[p2:]

def tabular_to_html(body):
    body=re.sub(r'\\hline','', body or '')
    rows=re.split(r'\\\\', body)
    parts=['<table class="tex-table">']
    for row in rows:
        row=row.strip()
        if not row: continue
        cells=[c.strip() for c in re.split(r'(?<!\\)&', row)]
        parts.append('<tr>')
        for c in cells:
            c=_replace_tex_macro(c, 'textbf', lambda b: '@@B@@'+b+'@@/B@@')
            inner=html.escape(prepare_math(c), quote=False)
            inner=inner.replace('@@B@@','<b>').replace('@@/B@@','</b>')
            inner=inner.replace(html.escape('@@B@@', quote=False),'<b>').replace(html.escape('@@/B@@', quote=False),'</b>')
            parts.append(f'<td>{inner}</td>')
        parts.append('</tr>')
    parts.append('</table>')
    return ''.join(parts)

def convert_tabulars(s, tab_stash):
    s=s or ''
    while True:
        m=re.search(r'\\begin\s*\{\s*tabular\s*\}', s, re.I)
        if not m: return s
        p=skip_braced(s, m.end(), 1)
        em=re.search(r'\\end\s*\{\s*tabular\s*\}', s[p:], re.I)
        if not em:
            s=s[:m.start()]+s[p:]
            continue
        body=s[p:p+em.start()]
        rest=s[p+em.end():]
        if re.search(r'@@FIG\d+@@', body):
            figs=re.findall(r'@@FIG\d+@@', body)
            repl=' '.join(figs) if figs else re.sub(r'(?<!\\)&',' ',body)
            s=s[:m.start()]+repl+rest
        else:
            tok=f'@@TAB{len(tab_stash)}@@'
            tab_stash.append(tabular_to_html(body))
            s=s[:m.start()]+tok+rest

def _match_tex_env(s, name, start=0):
    open_re = re.compile(r'\\begin\s*\{\s*' + re.escape(name) + r'\s*\}', re.I)
    close_re = re.compile(r'\\end\s*\{\s*' + re.escape(name) + r'\s*\}', re.I)
    m = open_re.search(s, start)
    if not m:
        return None
    depth = 1
    i = m.end()
    while i < len(s) and depth:
        mo = open_re.search(s, i)
        mc = close_re.search(s, i)
        if not mc:
            return None
        if mo and mo.start() < mc.start():
            depth += 1
            i = mo.end()
            continue
        depth -= 1
        if depth == 0:
            return m.start(), m.end(), mc.start(), mc.end()
        i = mc.end()
    return None


def _expand_viet_sys_macros(s):
    """\\heva / \\hoac (SGK): một khối hệ hoặc hai vế 'và'/'hoặc'."""
    s = s or ""
    for name, conj in (("heva", r" \text{ và } "), ("hoac", r" \text{ hoặc } ")):
        token = "\\" + name
        ntok = len(token)
        out = []
        i = 0
        while True:
            j = s.find(token, i)
            if j < 0:
                out.append(s[i:])
                break
            nxt = s[j + ntok : j + ntok + 1] if j + ntok < len(s) else ""
            if (j > 0 and s[j - 1] == "\\") or nxt.isalpha():
                out.append(s[i : j + ntok])
                i = j + ntok
                continue
            out.append(s[i:j])
            body1, k = _tex_grab_group(s, j + ntok)
            if body1 is None:
                out.append(s[j : j + ntok])
                i = j + ntok
                continue
            body2, k2 = _tex_grab_group(s, k)
            if body2 is not None and "\\\\" not in body1 and "&" not in body1:
                out.append(body1 + conj + body2)
                i = k2
            else:
                out.append("\\begin{cases}" + body1 + "\\end{cases}")
                i = k
        s = "".join(out)
    return s


_LT_DISPLAY_ENVS = (
    "equation*", "equation", "align*", "align",
    "gather*", "gather", "multline*", "multline",
)


def _stash_display_math(s, dms):
    """Gói công thức riêng dòng (equation, \\[ \\], $$) để canh giữa trên web."""
    s = s or ""

    def stash_raw(raw):
        dms.append(raw.strip())
        return f"@@DM{len(dms)-1}@@"

    for name in _LT_DISPLAY_ENVS:
        while True:
            hit = _match_tex_env(s, name)
            if not hit:
                break
            a0, a1, b0, b1 = hit
            body = re.sub(r"\\label\s*\{[^{}]*\}", "", s[a1:b0]).strip()
            s = s[:a0] + stash_raw("\\[\n" + body + "\n\\]") + s[b1:]
    s = re.sub(r"\\\[.*?\\\]", lambda m: stash_raw(m.group(0)), s, flags=re.S)
    s = re.sub(
        r"\$\$(.+?)\$\$",
        lambda m: stash_raw("\\[" + m.group(1).strip() + "\\]"),
        s,
        flags=re.S,
    )
    return s


def _tex_grab_group(s, i):
    while i < len(s) and s[i] in " \t\n\r":
        i += 1
    if i >= len(s) or s[i] != "{":
        return None, i
    depth = 0
    j = i
    while j < len(s):
        if s[j] == "\\" and j + 1 < len(s):
            j += 2
            continue
        if s[j] == "{":
            depth += 1
        elif s[j] == "}":
            depth -= 1
            if depth == 0:
                return s[i + 1 : j], j + 1
        j += 1
    return s[i + 1 :], len(s)


def _replace_tex_macro(s, name, wrap):
    """\\name{...} with nested braces, e.g. \\textbf{... $\\mathrm{C}$}."""
    token = "\\" + name
    n = len(token)
    out = []
    i = 0
    s = s or ""
    while True:
        j = s.find(token, i)
        if j < 0:
            out.append(s[i:])
            break
        nxt = s[j + n : j + n + 1] if j + n < len(s) else ""
        if (j > 0 and s[j - 1] == "\\") or nxt.isalpha():
            out.append(s[i : j + n])
            i = j + n
            continue
        out.append(s[i:j])
        body, k = _tex_grab_group(s, j + n)
        if body is None:
            out.append(s[j : j + n])
            i = j + n
            continue
        out.append(wrap(body))
        i = k
    return "".join(out)


def _tex_inline_html(it):
    it = it or ""
    it = re.sub(r"\\hfill\b", " ", it)
    it = _expand_viet_sys_macros(it)
    dms = []
    it = _stash_display_math(it, dms)
    it = _replace_tex_macro(it, "textbf", lambda b: "@@B@@" + b + "@@/B@@")
    it = _replace_tex_macro(it, "textit", lambda b: "@@I@@" + b + "@@/I@@")
    it = _replace_tex_macro(it, "emph", lambda b: "@@I@@" + b + "@@/I@@")
    inner = html.escape(prepare_math(it), quote=False)
    inner = _nl_to_br_outside_math(inner)
    inner = inner.replace('@@B@@', '<b>').replace('@@/B@@', '</b>')
    inner = inner.replace(html.escape('@@B@@', quote=False), '<b>').replace(html.escape('@@/B@@', quote=False), '</b>')
    inner = inner.replace('@@I@@', '<i>').replace('@@/I@@', '</i>')
    inner = inner.replace(html.escape('@@I@@', quote=False), '<i>').replace(html.escape('@@/I@@', quote=False), '</i>')
    for i, dm in enumerate(dms):
        tok = f'@@DM{i}@@'
        block = f'<div class="lt-math">{html.escape(prepare_math(dm), quote=False)}</div>'
        inner = inner.replace(html.escape(tok, quote=False), block).replace(tok, block)
    return inner


def convert_list_env(s, name, tag, stash):
    s = s or ''
    others = [('itemchoice', 'ul'), ('itemize', 'ul'), ('enumerate', 'ol')]
    while True:
        hit = _match_tex_env(s, name)
        if not hit:
            return s
        a0, a1, b0, b1 = hit
        body = s[a1:b0]
        for other, otag in others:
            if other != name:
                body = convert_list_env(body, other, otag, stash)
        items = re.split(r'\\item\b', body)[1:]
        lis = []
        for it in items:
            it = it.strip()
            if not it:
                continue
            lab = ""
            om = re.match(r'\[([^\]]*)\]\s*', it)
            if om:
                lab = om.group(1).strip()
                it = it[om.end():]
            inner = _tex_inline_html(it)
            for i, html_ls in enumerate(stash):
                tok = f'@@LST{i}@@'
                inner = inner.replace(html.escape(tok, quote=False), html_ls).replace(tok, html_ls)
            if lab:
                lis.append(f'<li><span class="tex-item-lab">{html.escape(lab)}</span> {inner}</li>')
            else:
                lis.append(f'<li>{inner}</li>')
        tok = f'@@LST{len(stash)}@@'
        stash.append(f'<{tag} class="tex-list">{"".join(lis)}</{tag}>')
        s = s[:a0] + tok + s[b1:]

def id_of(block):
    ids=ID_RE.findall(block or '')
    if ids: return ids[-1].strip()
    m=re.search(r'\\begin\s*\{\s*(?:ex|bt)\s*\}\s*%+\s*\[([^\]]+)\]', block or '', re.I)
    if m:
        t=m.group(1).strip()
        if t: return t
    m=re.search(r'%\s*\[([A-Za-z0-9][A-Za-z0-9._-]{3,})\]', block or '')
    if m: return m.group(1).strip()
    codes=[]
    for x in re.findall(r'\[([^\]]+)\]', block or ''):
        t=x.strip()
        if re.match(r'^[A-Za-z0-9][A-Za-z0-9._-]{3,}$', t) and re.search(r'\d', t):
            codes.append(t)
    return codes[-1] if codes else ''

def tikz_to_html(block):
    """Ghi mã TikZ. Ảnh vẽ nền ở /tikz/<hash>.png — trang không chờ biên dịch."""
    hid=tikz_remember(block)
    return (
        f'<div class="tikzfig" data-hid="{hid}">'
        f'<div class="tikz-wait">Đang vẽ hình…</div>'
        f'<img class="tikz-img" alt="Hình TikZ" hidden data-hid="{hid}"></div>'
    )


_TIKZ_RUN=set()
_TIKZ_ERR={}


def _spawn_tikz(hid):
    """Vẽ nền để proxy Render không cắt kết nối dài (HTTP 502)."""
    png=tikz_png_path(hid)
    with _TIKZ_LOCKS_GUARD:
        if hid in _TIKZ_RUN or hid in _TIKZ_ERR:
            return
        if png.is_file() and png.stat().st_size>80:
            return
        _TIKZ_RUN.add(hid)

    def work():
        err=''
        try:
            path, err=tikz_build_png(hid)
            if not path:
                with _TIKZ_LOCKS_GUARD:
                    _TIKZ_ERR[hid]=err or 'Chưa biên dịch được TikZ.'
        finally:
            with _TIKZ_LOCKS_GUARD:
                _TIKZ_RUN.discard(hid)

    threading.Thread(target=work, daemon=True).start()

YT_URL_RE=re.compile(r'https?://(?:www\.|m\.)?(?:youtube\.com/(?:watch\?(?:[^\s"\'<>]*&(?:amp;)?)?v=|embed/|shorts/|live/)|youtu\.be/)([A-Za-z0-9_-]{11})[^\s<>"\'}\]]*',re.I)
VIDEO_CMD_RE=re.compile(r'\\(?:video|youtube|clip|link|url)\s*(?:\[(?P<title>[^\]]*)\])?\s*\{(?P<url>[^{}]*)\}',re.I)
LINK_RE=re.compile(r'https?://[^\s<>"\']*[^\s<>"\'.,;:)\]]')

def youtube_id(raw):
    t=str(raw or '').strip()
    m=YT_URL_RE.search(t)
    if m: return m.group(1)
    return t if re.fullmatch(r'[A-Za-z0-9_-]{11}',t) else ''

def video_html(vid, title=''):
    """Ảnh nền + nút play; chỉ nạp trình phát YouTube khi học sinh bấm."""
    label=html.escape((title or '').strip() or 'Xem video bài giảng', quote=True)
    return (f'<div class="ytbox"><button type="button" class="ytplay" onclick="ldvlPlayVideo(this,\'{vid}\')"'
            f' style="background-image:url(https://i.ytimg.com/vi/{vid}/hqdefault.jpg)" title="{label}">'
            f'<span class="ytplay-ico">▶</span><span class="ytplay-txt">{label}</span></button>'
            f'<a class="ytlink" href="https://www.youtube.com/watch?v={vid}" target="_blank" rel="noopener">↗ Mở trên YouTube</a></div>')

PEDAGOGIC_ENVS = (
    ('vd', 'example vd', 'Ví dụ'),
    ('dl', 'know', 'Định lý'),
    ('lt', 'hd', 'Luyện tập'),
    ('dn', 'know', 'Định nghĩa'),
    ('nx', 'note', 'Nhận xét'),
)

_BOX_SEQ = {}

def reset_box_seq():
    _BOX_SEQ.clear()

def box_k_html(kind, word):
    n = int(_BOX_SEQ.get(kind) or 0) + 1
    _BOX_SEQ[kind] = n
    return n, f"<span class='lt-num'>{n}</span>{html.escape(word)} {n}"

def convert_pedagogic_envs(s):
    """Gỡ \\begin{vd|dl|lt|...} thành token, không để lộ lệnh thô trên web."""
    boxes = []
    s = s or ''
    for _ in range(80):
        best = None
        meta = None
        for name, cls, label in PEDAGOGIC_ENVS:
            hit = _match_tex_env(s, name)
            if hit and (best is None or hit[0] < best[0]):
                best = hit
                meta = (name, cls, label)
        if not best:
            break
        a0, a1, b0, b1 = best
        tok = f'@@PED{len(boxes)}@@'
        boxes.append((meta[0], meta[1], meta[2], s[a1:b0]))
        s = s[:a0] + tok + s[b1:]
    s = re.sub(r'\\begin\s*\{\s*(?:vd|dl|lt|dn|nx)\s*\}', '', s, flags=re.I)
    s = re.sub(r'\\end\s*\{\s*(?:vd|dl|lt|dn|nx)\s*\}', '', s, flags=re.I)
    return s, boxes

def latex_to_web(s):
    """HTML cho web: TikZ → hình, ảnh bài → <img>, tabular → bảng, còn lại $...$ cho MathJax."""
    figs=[]; bolds=[]; italics=[]; tabs=[]; lists=[]; vids=[]; incs=[]; wraps=[]
    def stash_tikz(m):
        figs.append(tikz_to_html(m.group(0)))
        return f'@@FIG{len(figs)-1}@@'
    def stash_video(m):
        g=m.groupdict()
        url=(g.get('url') or m.group(0)).strip()
        title=(g.get('title') or '').strip()
        vid=youtube_id(url)
        if vid:
            vids.append(video_html(vid, title))
        elif re.match(r'https?://', url, re.I):
            vids.append(f'<a class="exlink" href="{html.escape(url, quote=True)}" target="_blank" rel="noopener">🔗 {html.escape(title or url, quote=False)}</a>')
        else:
            return url
        return f'@@VID{len(vids)-1}@@'
    def stash_wrap(m):
        inner = m.group(0)
        found = []
        _replace_includegraphics(inner, found)
        wraps.append(found[0] if found else '')
        return f'@@WRAP{len(wraps)-1}@@'
    s=strip_loigiai(peel_immini(s or ''))
    s=_expand_viet_sys_macros(s)
    s, peds = convert_pedagogic_envs(s)
    s=WRAPFIG_RE.sub(stash_wrap, s)
    s=strip_resizebox(s)
    s=VIDEO_CMD_RE.sub(stash_video, s)
    s=YT_URL_RE.sub(stash_video, s)
    s=TIKZ_RE.sub(stash_tikz, s)
    s=_replace_includegraphics(s, incs)
    s=convert_tabulars(s, tabs)
    s=convert_list_env(s, 'itemchoice', 'ul', lists)
    s=convert_list_env(s, 'itemize', 'ul', lists)
    s=convert_list_env(s, 'enumerate', 'ol', lists)
    dms=[]
    s=_stash_display_math(s, dms)
    s=re.sub(r'\\begin\s*\{\s*(?:center|minipage|figure)\s*\}(?:\{[^{}]*\})?','',s,flags=re.I)
    s=re.sub(r'\\end\s*\{\s*(?:center|minipage|figure)\s*\}','',s,flags=re.I)
    s=re.sub(r'\\vspace\s*\{[^{}]*\}','',s,flags=re.I)
    s=re.sub(r'\\hfill\b',' ',s)
    s=re.sub(r'\\centering\b','',s,flags=re.I)
    s=re.sub(r'(@@FIG\d+@@)\s*&\s*', r'\1 ', s)
    s=_blank_bare_amp(s)
    s=re.sub(r'((?:@@FIG\d+@@\s*){2,})', lambda m: '@@ROW@@'+m.group(1)+'@@/ROW@@', s)
    s=_replace_tex_macro(s, 'textbf', lambda b: (bolds.append(b) or f'@@BF{len(bolds)-1}@@'))
    s=_replace_tex_macro(s, 'textit', lambda b: (italics.append(b) or f'@@IT{len(italics)-1}@@'))
    s=_replace_tex_macro(s, 'emph', lambda b: (italics.append(b) or f'@@IT{len(italics)-1}@@'))
    s=re.sub(r'\\item\b','\n• ',s)
    s=html.escape(prepare_math(s), quote=False)
    s=_nl_to_br_outside_math(s)
    s=LINK_RE.sub(lambda m: f'<a href="{m.group(0)}" target="_blank" rel="noopener">{m.group(0)}</a>', s)
    def put(tok, html_val):
        nonlocal s
        s=s.replace(html.escape(tok, quote=False), html_val).replace(tok, html_val)
    for i,t in enumerate(bolds):
        put(f'@@BF{i}@@', f'<b>{html.escape(prepare_math(t), quote=False)}</b>')
    for i,t in enumerate(italics):
        put(f'@@IT{i}@@', f'<i>{html.escape(prepare_math(t), quote=False)}</i>')
    for i,dm in enumerate(dms):
        put(f'@@DM{i}@@', f'<div class="lt-math">{html.escape(prepare_math(dm), quote=False)}</div>')
    def splice_media(chunk):
        """TikZ trong itemize đã bị nhốt trong HTML của danh sách, không còn nằm ở chuỗi ngoài."""
        for i, fig in enumerate(figs):
            tok = f'@@FIG{i}@@'
            chunk = chunk.replace(html.escape(tok, quote=False), fig).replace(tok, fig)
        for i, im in enumerate(incs):
            tok = f'@@INC{i}@@'
            chunk = chunk.replace(html.escape(tok, quote=False), im).replace(tok, im)
        for i, vd in enumerate(vids):
            tok = f'@@VID{i}@@'
            chunk = chunk.replace(html.escape(tok, quote=False), vd).replace(tok, vd)
        return chunk
    lists[:] = [splice_media(x) for x in lists]
    for i,fig in enumerate(figs):
        put(f'@@FIG{i}@@', fig)
    for i,tb in enumerate(tabs):
        put(f'@@TAB{i}@@', tb)
    for i,ls in enumerate(lists):
        put(f'@@LST{i}@@', ls)
    for i,(name,cls,label,body) in enumerate(peds):
        inner = latex_to_web(body)
        _, khtml = box_k_html(name, label)
        put(
            f'@@PED{i}@@',
            f"<div class='ltbox {cls}'><div class='k'>{khtml}</div>"
            f"<div class='ltbox-body'>{inner}</div></div>",
        )
    for i,vd in enumerate(vids):
        put(f'@@VID{i}@@', vd)
    seen_inc=set()
    for i,im in enumerate(incs):
        key=re.search(r"src='([^']+)'", im or '')
        src=key.group(1) if key else str(i)
        if src in seen_inc:
            put(f'@@INC{i}@@', '')
            continue
        seen_inc.add(src)
        put(f'@@INC{i}@@', im)
    for i,_w in enumerate(wraps):
        put(f'@@WRAP{i}@@', '')
    s=s.replace('@@ROW@@',"<div class='tikz-row'>").replace('@@/ROW@@','</div>')
    s=s.replace(html.escape('@@ROW@@', quote=False),"<div class='tikz-row'>").replace(html.escape('@@/ROW@@', quote=False),'</div>')
    s=re.sub(r'\\begin\s*\{\s*(?:tabular|center|tikzpicture|figure|minipage|itemchoice|itemize|enumerate|wrapfigure|vd|dl|lt|dn|nx)\s*\}(?:\{[^{}]*\})?','',s,flags=re.I)
    s=re.sub(r'\\end\s*\{\s*(?:tabular|center|tikzpicture|figure|minipage|itemchoice|itemize|enumerate|wrapfigure|vd|dl|lt|dn|nx)\s*\}','',s,flags=re.I)
    s=re.sub(r'\\(?:immini|resizebox)(?:\s*\[[^\]]*\])?(?:\s*\{[^{}]*\}){0,3}\s*\{?','',s,flags=re.I)
    s=re.sub(r'%\s*\[[^\]]+\]','',s)
    if any(wraps):
        figs_html=''.join(f"<div class='immini-fig'>{w}</div>" for w in wraps if w)
        s=f"<div class='immini'><div class='immini-txt'>{s}</div>{figs_html}</div>"
    return s

def dang_for_pos(tex,pos):
    ms=list(DANG_RE.finditer(tex[:pos]));return ms[-1].group(1).strip() if ms else 'Chưa phân dạng'

def level_of(block):
    vals=[x.strip().upper() for x in LEVEL_RE.findall(block)];s=vals[-1] if vals else 'H'
    if 'VDC' in s or re.search(r'\bC\b',s):return 'C'
    if 'VD' in s:return 'V'
    if 'NB' in s or 'NHAN BIET' in s:return 'N'
    return 'H'

def parse_questions(tex):
    out=[]
    for idx,m in enumerate(EX_RE.finditer(tex)):
        b=peel_immini(m.group(0))
        if re.search(r'\\choiceTF\b',b,re.I):kind='DS'
        elif re.search(r'\\choice\b',b,re.I):kind='TN'
        elif SHORT_RE.search(b):kind='TLN'
        else:kind='TL'
        heads=list(CAU_HEAD_RE.finditer(tex[:m.start()]))
        parent_m=re.search(r'(?m)^\s*%\s*Phát triển từ\s*:\s*(\S+)', b)
        qid=id_of(b) if parent_m else (id_of(b) or id_of(tex[max(0,m.start()-120):m.end()]))
        pre=tex[max(0,m.start()-800):m.start()]
        cut=max(pre.rfind('\\end{ex}'), pre.rfind('\\end{bt}'))
        if cut>=0: pre=pre[cut:]
        nguon=' · '.join(dict.fromkeys(extract_nguon(pre)+extract_nguon(b)))
        stem=re.split(r'\\choiceTF\b|\\choice\b|\\shortans\b|\\loigiai\b',b,1,flags=re.I)[0]
        stem=peel_tex_breaks(strip_loigiai(stem))
        q={'idx':idx,'stt':idx+1,'id':qid,'cau':int(heads[-1].group(1)) if heads else idx+1,'line':tex[:m.start()].count('\n')+1,'dang':dang_for_pos(tex,m.start()),'level':level_of(b),'kind':kind,'nguon':nguon,'develop_from':parent_m.group(1).strip() if parent_m else '','text':clean_latex_web(stem),'solution':clean_latex_web(solution_of(b)),'raw':b}
        if kind=='TN':
            opts=[]
            for x in command_args(b,'\\choice')[:4]:
                t,ok=split_true_mark(x)
                opts.append({'text':clean_latex_web(t),'correct':ok})
            q['options']=opts
        elif kind=='DS':
            stmts=[]
            for x in command_args(b,'\\choiceTF'):
                t,ok=split_true_mark(x)
                if str(t or '').strip():
                    stmts.append({'text':clean_latex_web(t),'correct':ok})
            if len(stmts)<4:
                rec=ds_statements_from_solution(solution_of(b) or q.get('solution') or '')
                if rec:
                    stmts=[{'text':clean_latex_web(x.get('text') or ''),'correct':bool(x.get('correct'))} for x in rec]
            q['statements']=stmts
        elif kind=='TLN':
            sm=re.search(r'\\shortans\s*(?:\[[^\]]*\])?\s*',b,re.I);ans=''
            if sm:ans,_=get_braced(b,sm.end())
            q['answer']=(ans or '').strip()
        out.append(q)
    return out

def nest_developments(qs):
    """Gỡ câu «Phát triển từ câu» khỏi danh sách làm bài, gắn vào câu gốc để học sinh tham khảo."""
    rows = list(qs or [])
    by_key = {}
    for q in rows:
        src = str(q.get("src") or "")
        qid = str(q.get("id") or "").strip()
        if qid:
            by_key[(src, qid)] = q
        by_key[(src, "idx:" + str(q.get("file_idx") if q.get("file_idx") is not None else q.get("idx")))] = q
    mains = []
    for q in rows:
        parent = str(q.get("develop_from") or "").strip()
        src = str(q.get("src") or "")
        host = by_key.get((src, parent)) if parent else None
        if host is None or host is q:
            mains.append(q)
            continue
        host.setdefault("develop", []).append(q)
    return mains

def develop_reference_html(q, src=""):
    items = (q or {}).get("develop") or []
    if not items:
        return ""
    blocks = []
    for i, d in enumerate(items, 1):
        dsrc = str(d.get("src") or src or "")
        kind = str(d.get("kind") or "TL")
        body = html_question(d.get("text") or "", dsrc)
        extra = ""
        if kind == "TN":
            bits = []
            for j, o in enumerate((d.get("options") or [])[:4]):
                ok = bool(o.get("correct"))
                mark = " <span class='okmark'>Đáp án đúng</span>" if ok else ""
                bits.append(f"<div class='opt{' ok' if ok else ''}'><b>{'ABCD'[j]}.</b> {html_question(o.get('text',''), dsrc)}{mark}</div>")
            extra = "<div class='opts'>" + "".join(bits) + "</div>"
        elif kind == "DS":
            bits = ['<div class="tf-colhead"><span></span><span></span><span class="tf-h yes">Đúng</span><span class="tf-h no">Sai</span></div>']
            for j, o in enumerate(d.get("statements") or []):
                yes = bool(o.get("correct")) if isinstance(o, dict) else False
                lab = "ABCD"[j] if j < 4 else str(j + 1)
                txt = html_question(o.get("text", "") if isinstance(o, dict) else o, dsrc)
                y_on = " on" if yes else ""
                n_on = " on" if not yes else ""
                bits.append(f"<div class='tf{' ok' if yes else ' noans'}'><span class='tflab'>{lab}</span><div class='tf-text'>{txt}</div><span class='tf-box yes{y_on}'></span><span class='tf-box no{n_on}'></span></div>")
            extra = "<div class='tfgrid'>" + "".join(bits) + "</div>"
        elif kind == "TLN" and str(d.get("answer") or "").strip():
            extra = f"<div class='answerline'><b>Đáp án:</b> {html_question(str(d.get('answer') or ''), dsrc)}</div>"
        sol = html_question(d.get("solution") or "", dsrc)
        blocks.append(f"<div class='phatitem'><div class='nguonrow'><span class='nguon'>Phát triển từ câu · tham khảo {i}</span></div><div class='qstem'>{body}</div>{extra}<div class='solution'><b>Lời giải</b><div>{sol or 'Chưa có lời giải.'}</div></div></div>")
    n = len(items)
    return f"<details class='phat'><summary>Phát triển từ câu · {n} câu để tham khảo</summary>{''.join(blocks)}</details>"

def _dup_norm(s):
    s=clean_latex_web(s or '')
    s=re.sub(r'\\(?:begin|end)\s*\{[^}]*\}',' ',s,flags=re.I)
    s=re.sub(r'\\[a-zA-Z]+\*?',' ',s)
    s=re.sub(r'[{}\[\]$&~^_\\]',' ',s)
    s=s.casefold()
    s=re.sub(r'\s+',' ',s).strip()
    return s

def _dup_strict(s):
    """Normalize layout but KEEP LaTeX commands, numeric data and symbols.

    The older display-only normalizer discards commands like \\frac and
    \\sqrt, which can make *different* formulas look identical.
    """
    value = html.unescape(str(s or '')).casefold()
    # Preserve all image/SVG/TikZ markup in strict fingerprints. Different
    # diagrams must not look identical just because the text matches.
    value = re.sub(r'\s+', ' ', value).strip()
    return value


def question_dup_keys(q):
    # Safe to propose bulk deletion only if full stem, options and their
    # correctness all agree. Permuting A/B/C/D must not alter a match.
    stem = _dup_strict(q.get('text') or '')
    kind = str(q.get('kind') or 'TL')
    if kind == 'TN':
        opts = tuple(sorted(
            (_dup_strict(o.get('text')), bool(o.get('correct')))
            if isinstance(o,dict) else (_dup_strict(o),False)
            for o in (q.get('options') or [])
        ))
        return stem, (kind, stem, opts)
    if kind == 'DS':
        stmts = tuple(sorted(
            (_dup_strict(o.get('text')), bool(o.get('correct')))
            if isinstance(o,dict) else (_dup_strict(o),False)
            for o in (q.get('statements') or [])
        ))
        return stem, (kind, stem, stmts)
    if kind == 'TLN':
        return stem, (kind, stem, _dup_strict(q.get('answer') or ''))
    return stem, (kind, stem, _dup_strict(q.get('solution') or ''))

def _dup_best_keep(arr):
    """Keep the richest fully answered version rather than blindly the first."""
    def score(q):
        solution = str(q.get('solution') or '').strip()
        opts = q.get('options') or []
        statements = q.get('statements') or []
        has_key = bool(str(q.get('answer') or '').strip() or
                       any(bool(x.get('correct')) for x in opts+statements if isinstance(x,dict)))
        return (bool(solution), min(len(solution), 6000),
                has_key, bool(q.get('id')),
                -int(q.get('idx') or 0))
    return max(arr, key=score)


def find_duplicate_groups(questions):
    from collections import defaultdict
    by_body, by_stem = defaultdict(list), defaultdict(list)
    for q in questions or []:
        stem, body = question_dup_keys(q)
        q['_dup_stem']=stem; q['_dup_body']=body
        if stem and len(stem)>=8: by_stem[stem].append(q)
        if body and stem and len(stem)>=8: by_body[body].append(q)
    groups=[]; covered=set()
    for arr in by_body.values():
        if len(arr)<2: continue
        arr=sorted(arr, key=lambda x: int(x.get('idx') or 0))
        keep=_dup_best_keep(arr)
        groups.append({'type':'dao','title':'Trùng đề + đáp án + công thức (kể cả đảo thứ tự lựa chọn)','keep':keep['idx'],'extras':[x['idx'] for x in arr if x['idx']!=keep['idx']],'members':arr})
        covered.update(x['idx'] for x in arr)
    for arr in by_stem.values():
        if len(arr)<2: continue
        bodies={x.get('_dup_body') for x in arr}
        if len(bodies)<2: continue
        arr=sorted(arr, key=lambda x: int(x.get('idx') or 0))
        keep=_dup_best_keep(arr)
        groups.append({'type':'cungde','title':'Cùng đề nhưng đáp án hoặc dữ kiện khác — chỉ chọn thủ công','keep':keep['idx'],'extras':[x['idx'] for x in arr if x['idx']!=keep['idx']],'members':arr})
    return groups

def tex_without_questions(tex, drop_idxs):
    drop={int(x) for x in (drop_idxs or [])}
    chunks=[]; last=0
    for i,m in enumerate(EX_RE.finditer(tex)):
        if i not in drop:
            chunks.append(tex[last:m.end()]); last=m.end(); continue
        pre=tex[last:m.start()]
        pre=re.sub(r'(?:\r?\n)*%\s*=+\s*Câu\s+\d+[^\n]*(?:\r?\n%[^\n]*)*$','',pre,flags=re.I)
        chunks.append(pre); last=m.end()
    chunks.append(tex[last:])
    return re.sub(r'\n{3,}','\n\n',''.join(chunks)).strip()+'\n'

def dup_index_by_question(groups):
    info={}
    for gi,g in enumerate(groups,1):
        extras=set(g.get('extras') or [])
        for q in g['members']:
            i=q['idx']
            cur=info.setdefault(i, {'n':[], 'label':'', 'extra':False, 'tick':False, 'keep':False})
            cur['n'].append(gi)
            if g['type']=='dao':
                cur['label']='TRÙNG (đảo đáp án)'
                if i in extras:
                    cur['extra']=True
                    cur['tick']=True
            elif not cur['label']:
                cur['label']='CÙNG ĐỀ'
                if i in extras:
                    cur['extra']=True
                else:
                    cur['keep']=True
    return info

KIND_ORDER = ('TN', 'DS', 'TLN', 'TL')
LEVEL_ORDER = ('N', 'H', 'V', 'C')
LEVEL_LABS = {'N': 'NB', 'H': 'TH', 'V': 'VD', 'C': 'VDC'}
LEVEL_TIPS = {'N': 'Nhận biết', 'H': 'Thông hiểu', 'V': 'Vận dụng', 'C': 'Vận dụng cao'}

def norm_muc(raw):
    s = str(raw or '').strip().upper().replace(' ', '')
    if s in {'N', 'NB', 'NHANBIET'}:
        return 'N'
    if s in {'H', 'TH', 'THONGHIEU'}:
        return 'H'
    if s in {'V', 'VD', 'VANDUNG'}:
        return 'V'
    if s in {'C', 'VDC', 'VANDUNGCAO'}:
        return 'C'
    return ''

def muc_label(level):
    return LEVEL_LABS.get(norm_muc(level) or 'H', 'TH')
KIND_CHIP_LABS = (('TN', 'TN'), ('DS', 'ĐS'), ('TLN', 'TLN'), ('TL', 'TL'))
KIND_AIM = {'TN': 9, 'DS': 2, 'TLN': 3, 'TL': 4}
KIND_MAX = {'TN': 18, 'DS': 4, 'TLN': 6, 'TL': 8}

def kind_chips_html(counts):
    """Báo nhỏ 4 loại câu trên một dạng (TN / ĐS / TLN / TL)."""
    s = counts if isinstance(counts, dict) else {}
    bits = []
    for k, lab in KIND_CHIP_LABS:
        try:
            n = int(s.get(k) or 0)
        except (TypeError, ValueError):
            n = 0
        bits.append(f"<span class='dk{' z' if n==0 else ''}'>{html.escape(lab)} {n}</span>")
    return "<span class='dkinds'>" + ''.join(bits) + "</span>"

def sort_questions_by_kind(questions):
    """TN → Đúng/Sai → Trả lời ngắn → Tự luận. Trong mỗi loại giữ idx tăng dần."""
    rank = {k: i for i, k in enumerate(KIND_ORDER)}
    def key(q):
        k = str((q or {}).get('kind') or 'TL')
        try:
            idx = int((q or {}).get('idx') or 0)
        except (TypeError, ValueError):
            idx = 0
        return (rank.get(k, 99), idx)
    return sorted(list(questions or []), key=key)

def sort_ids_by_kind(questions, ids, shuffle_within=False):
    """Làm bài: TN → ĐS → TLN → Tự luận. Giữ thứ tự trong từng loại (hoặc xáo trong loại)."""
    by = {q.get('idx'): q for q in (questions or [])}
    buckets = {k: [] for k in KIND_ORDER}
    other = []
    seen = set()
    for i in ids or []:
        try:
            i = int(i)
        except (TypeError, ValueError):
            continue
        if i in seen:
            continue
        seen.add(i)
        k = str((by.get(i) or {}).get('kind') or 'TL')
        if k in buckets:
            buckets[k].append(i)
        else:
            other.append(i)
    if shuffle_within:
        for k in buckets:
            random.shuffle(buckets[k])
        random.shuffle(other)
    out = []
    for k in KIND_ORDER:
        out.extend(buckets[k])
    out.extend(other)
    return out

def sort_questions_for_study(questions):
    """Dạng theo thứ tự xuất hiện, rồi Phần 1 TN → Phần 2 ĐS → Phần 3 TLN → Phần 4 TL, rồi NB → VDC."""
    dang_order = {}
    for q in questions or []:
        d = str((q or {}).get('dang') or '').strip() or 'Chưa phân dạng'
        if d not in dang_order:
            dang_order[d] = len(dang_order)
    level_rank = {k: i for i, k in enumerate(LEVEL_ORDER)}
    kind_rank = {k: i for i, k in enumerate(KIND_ORDER)}

    def key(q):
        d = str((q or {}).get('dang') or '').strip() or 'Chưa phân dạng'
        lv = norm_muc((q or {}).get('level')) or 'H'
        k = str((q or {}).get('kind') or 'TL')
        try:
            idx = int((q or {}).get('idx') or 0)
        except (TypeError, ValueError):
            idx = 0
        return (dang_order.get(d, 99), kind_rank.get(k, 99), level_rank.get(lv, 9), idx)

    return sorted(list(questions or []), key=key)

def sort_ids_for_practice(questions, ids):
    by = {q.get('idx'): q for q in (questions or [])}
    picked = []
    seen = set()
    for i in ids or []:
        try:
            i = int(i)
        except (TypeError, ValueError):
            continue
        if i in seen or i not in by:
            continue
        seen.add(i)
        picked.append(by[i])
    return [int(q.get('idx')) for q in sort_questions_for_study(picked)]

KIND_TABS = (
    ('', 'Tất cả', 'Tất cả loại'),
    ('TN', 'TN', 'Chỉ trắc nghiệm'),
    ('DS', 'ĐS', 'Chỉ đúng/sai'),
    ('TLN', 'TLN', 'Chỉ trả lời ngắn'),
    ('TL', 'TL', 'Chỉ tự luận'),
)

def norm_kind_tab(kind):
    k = str(kind or '').strip().upper()
    return k if k in KIND_ORDER else ''

def load_lesson_questions(path):
    qs = parse_lesson_questions(path)
    if not qs:
        _, tex = read_tex(path)
        qs = nest_developments(parse_questions(tex))
    return qs

def questions_in_scope(qs, dang=''):
    dang = str(dang or '').strip()
    if not dang:
        return list(qs or [])
    hit = [q for q in (qs or []) if str(q.get('dang') or '').strip() == dang]
    if not hit and dang == 'Chưa phân dạng':
        hit = [q for q in (qs or []) if not str(q.get('dang') or '').strip()]
    return hit

def kind_counts_for(qs):
    c = {'': 0, 'TN': 0, 'DS': 0, 'TLN': 0, 'TL': 0}
    for q in qs or []:
        k = str(q.get('kind') or 'TL')
        if k not in KIND_ORDER:
            k = 'TL'
        c[k] = c.get(k, 0) + 1
        c[''] += 1
    return c

def ids_of_kind(qs, kind=''):
    kind = norm_kind_tab(kind)
    ids = []
    for q in qs or []:
        if kind and str(q.get('kind') or '') != kind:
            continue
        try:
            ids.append(int(q['idx']))
        except (TypeError, ValueError, KeyError):
            continue
    return sort_ids_for_practice(qs, ids)

def kind_tabs_html(path, dang='', current='', counts=None, guest=False, practice=None, muc=''):
    counts = counts or {'': 0, 'TN': 0, 'DS': 0, 'TLN': 0, 'TL': 0}
    current = norm_kind_tab(current)
    bits = []
    for k, lab, tip in KIND_TABS:
        n = int(counts.get(k, 0) if k else counts.get('', 0))
        label = f'{lab} · {n}'
        on = ' on' if current == k else ''
        title = tip if n else 'Không có câu loại này'
        if n <= 0:
            bits.append(f"<span class='ktab{on} off' title='{html.escape(title, quote=True)}'>{html.escape(label)}</span>")
            continue
        href = _go_kind_href(path, dang, k, guest=guest, practice=practice, muc=muc)
        bits.append(f"<a class='ktab{on}' href='{html.escape(href, quote=True)}' title='{html.escape(tip, quote=True)}'>{html.escape(label)}</a>")
    return "<nav class='kindtabs' aria-label='Loại câu'>" + ''.join(bits) + "</nav>"

def level_counts_for(qs, kind=''):
    kind = norm_kind_tab(kind)
    c = {'': 0, 'N': 0, 'H': 0, 'V': 0, 'C': 0}
    for q in qs or []:
        if kind and str(q.get('kind') or '') != kind:
            continue
        lv = norm_muc(q.get('level')) or 'H'
        c[lv] = c.get(lv, 0) + 1
        c[''] += 1
    return c

def level_tabs_html(path, dang='', kind='', current='', counts=None, guest=False, practice=None):
    counts = counts or {'': 0, 'N': 0, 'H': 0, 'V': 0, 'C': 0}
    current = norm_muc(current)
    bits = ["<b>Mức độ</b>"]
    tabs = [('', 'Mọi mức', 'Mọi mức độ')] + [(k, LEVEL_LABS[k], LEVEL_TIPS[k]) for k in LEVEL_ORDER]
    for k, lab, tip in tabs:
        n = int(counts.get(k if k else '', 0) or 0)
        label = lab if not k else f'{lab} · {n}'
        on = ' on' if current == k else ''
        if k and n <= 0:
            bits.append(f"<span class='ltab{on} off' title='{html.escape(tip, quote=True)}'>{html.escape(label)}</span>")
            continue
        href = _go_kind_href(path, dang, kind, guest=guest, practice=practice, muc=k)
        bits.append(f"<a class='ltab{on}' href='{html.escape(href, quote=True)}' title='{html.escape(tip, quote=True)}'>{html.escape(label)}</a>")
    admin_btn = ''
    try:
        if can_manage_bank():
            admin_btn = "<button type='button' class='btn' id='aiMuc' title='AI gợi ý NB, TH, VD, VDC cho từng câu. Xem bảng rồi mới ghi. Không đổi dạng.'>🎯 AI gợi ý mức độ</button>"
    except Exception:
        admin_btn = ''
    return "<nav class='lvltabs' aria-label='Mức độ'>" + ''.join(bits) + admin_btn + "</nav>"

def _dang_name(q):
    return str((q or {}).get('dang') or '').strip() or 'Chưa phân dạng'

def dang_names_of(qs):
    names, counts = [], {}
    seen = set()
    for q in qs or []:
        d = _dang_name(q)
        if d not in seen:
            seen.add(d)
            names.append(d)
        counts[d] = counts.get(d, 0) + 1
    return names, counts

def dang_kind_counts_of(qs):
    per, allc = {}, {k: 0 for k in KIND_ORDER}
    for q in qs or []:
        d = _dang_name(q)
        k = str(q.get('kind') or 'TL')
        if k not in KIND_ORDER:
            k = 'TL'
        b = per.setdefault(d, {x: 0 for x in KIND_ORDER})
        b[k] = b.get(k, 0) + 1
        allc[k] = allc.get(k, 0) + 1
    return per, allc

def dang_tex_anchor(path, dang, qs=None):
    """File + dòng \\dangbt{tên dạng} để ADMIN mở thẳng TEX của dạng."""
    dang = str(dang or '').strip()
    files, seen = [], set()
    for fp in (lesson_tex_paths(path) or [path]):
        fp = str(fp or '').replace('\\', '/')
        if fp and fp not in seen:
            seen.add(fp)
            files.append(fp)
    if dang:
        for fp in files:
            try:
                _, tex = read_tex(fp)
            except Exception:
                continue
            for m in DANG_RE.finditer(tex or ''):
                if (m.group(1) or '').strip() == dang:
                    return fp, tex[:m.start()].count('\n') + 1
        if qs is None:
            try:
                qs = load_lesson_questions(path)
            except Exception:
                qs = []
        scoped = questions_in_scope(qs, dang)
        if scoped:
            q = scoped[0]
            try:
                line = int(q.get('line') or 0)
            except (TypeError, ValueError):
                line = 0
            return str(q.get('src') or path or '').replace('\\', '/'), line
    p0 = str(path or '').replace('\\', '/')
    return p0, 1

def kind_gap_heuristic(counts):
    """Số câu nên thêm để đạt mức cố gắng; không thêm khi đã chạm trần."""
    add = {}
    for k in KIND_ORDER:
        try:
            n = int((counts or {}).get(k) or 0)
        except (TypeError, ValueError):
            n = 0
        if n >= int(KIND_MAX[k]):
            add[k] = 0
        else:
            add[k] = max(0, int(KIND_AIM[k]) - n)
    return add

def kind_over_max(counts):
    over = {}
    for k in KIND_ORDER:
        try:
            n = int((counts or {}).get(k) or 0)
        except (TypeError, ValueError):
            n = 0
        over[k] = max(0, n - int(KIND_MAX[k]))
    return over

def kind_quota_line(counts):
    labs = dict(KIND_CHIP_LABS)
    add = kind_gap_heuristic(counts)
    over = kind_over_max(counts)
    have = ' · '.join(f"{lab} {int((counts or {}).get(k) or 0)}/{KIND_AIM[k]}" for k, lab in KIND_CHIP_LABS)
    miss = ' · '.join(f"{labs[k]} +{add[k]}" for k in KIND_ORDER if add.get(k))
    extra = ' · '.join(f"{labs[k]} thừa {over[k]}" for k in KIND_ORDER if over.get(k))
    bits = [have]
    if miss:
        bits.append('cần thêm ' + miss)
    if extra:
        bits.append('vượt trần (nên bớt câu tương tự): ' + extra)
    if not miss and not extra:
        bits.append('đã đạt mức cố gắng, chưa vượt trần')
    return ' · '.join(bits)

def lesson_catalog_of(path):
    _sibs, cur = chapter_lessons_for(path)
    if cur:
        return cur
    folder = Path(str(path or '').replace('\\', '/')).as_posix()
    parts = [p for p in folder.split('/') if p]
    # ngan-hang / Mon / Lớp x / Chương / Bài / de.tex
    mon = parts[1] if len(parts) > 1 else ''
    lop = parts[2] if len(parts) > 2 else ''
    chuong = parts[3] if len(parts) > 3 else ''
    bai = parts[4] if len(parts) > 4 else Path(folder).parent.name
    return {'Mon': mon, 'Lop': lop, 'Chuong': chuong, 'BaiHoc': bai, 'path': path}

def notebooklm_prompt_text(path, qs, dang=''):
    """Prompt dán vào NotebookLM: chép bài KNTT, đúng LaTeX ngân hàng, đúng chỗ đang thiếu."""
    meta = lesson_catalog_of(path) or {}
    mon = str(meta.get('Mon') or '').strip() or 'Toán / Vật lý'
    lop = str(meta.get('Lop') or '').strip()
    if lop and not lop.lower().startswith('lớp'):
        lop = 'Lớp ' + lop
    chuong = str(meta.get('Chuong') or '').strip()
    bai = str(meta.get('BaiHoc') or meta.get('De') or '').strip()
    bm = re.search(r'Bài\s*(\d+(?:\.\d+)?)', bai, re.I)
    bai_so = bm.group(1) if bm else ''
    dang = str(dang or '').strip()
    per, _allc = dang_kind_counts_of(qs)
    names, _cnts = dang_names_of(qs)
    focus = [dang] if dang else list(names)
    if not focus:
        focus = ['Chưa phân dạng']
    labs = dict(KIND_CHIP_LABS)
    kind_long = {'TN': 'trắc nghiệm 4 phương án', 'DS': 'đúng/sai 4 mệnh đề', 'TLN': 'trả lời ngắn', 'TL': 'tự luận'}
    need_lines, have_lines, skip_lines = [], [], []
    for name in focus:
        counts = {k: int((per.get(name) or {}).get(k) or 0) for k in KIND_ORDER}
        add = kind_gap_heuristic(counts)
        over = kind_over_max(counts)
        have_lines.append(
            '- Dạng «' + name + '»: đang có ' + ', '.join(f"{labs[k]} {counts[k]}" for k in KIND_ORDER)
            + f' (mục tiêu {KIND_AIM["TN"]} TN / {KIND_AIM["DS"]} ĐS / {KIND_AIM["TLN"]} TLN / {KIND_AIM["TL"]} TL; trần {KIND_MAX["TN"]}/{KIND_MAX["DS"]}/{KIND_MAX["TLN"]}/{KIND_MAX["TL"]}).'
        )
        bits = [f"{kind_long[k]}: cần thêm {add[k]} câu (không vượt trần {KIND_MAX[k]})" for k in KIND_ORDER if add.get(k)]
        if bits:
            need_lines.append('- Dạng «' + name + '» — ' + '; '.join(bits) + '.')
        extra = [f"{labs[k]} đang thừa {over[k]} so với trần" for k in KIND_ORDER if over.get(k)]
        if extra:
            skip_lines.append('- Dạng «' + name + '»: ' + '; '.join(extra) + ' — KHÔNG chép thêm loại đó.')
        scoped = questions_in_scope(qs, name) if name else []
        stems = []
        for q in scoped[:8]:
            t = re.sub(r'\s+', ' ', str(q.get('text') or '')).strip()
            t = re.sub(r'<[^>]+>', '', t)
            if t:
                stems.append('  · [' + str(q.get('kind') or '') + '] ' + (t[:110] + '…' if len(t) > 110 else t))
        if stems:
            have_lines.append('  Đã có (cấm chép trùng / cùng ý):\n' + '\n'.join(stems))
    if not need_lines:
        need_lines.append('- Mọi dạng đang xét đã đạt mức cố gắng. Chỉ chép câu SBT/SGK KHÁC Ý hẳn, không vượt trần từng loại.')
    sach = 'bộ sách giáo khoa và sách bài tập Kết nối tri thức với cuộc sống'
    where = ', '.join(x for x in (mon, lop, chuong, bai) if x)
    return '\n'.join([
        'Bạn là trợ lý soạn ngân hàng câu hỏi. Chỉ dùng nội dung trong tài liệu tôi đã tải lên NotebookLM (SGK/SBT ' + sach + ').',
        'Không bịa đề, không lấy sách Cánh Diều / Chân trời / KNTT năm khác nếu không có trong nguồn.',
        '',
        'BÀI CẦN BỔ SUNG',
        '- Môn: ' + mon,
        '- Khối: ' + (lop or '(ghi đúng lớp trong sách)'),
        '- Chương: ' + (chuong or '(đúng tên chương SGK KNTT)'),
        '- Bài học: ' + (bai or '(đúng số bài SGK)'),
        ('- Số bài SGK/SBT cần mở: Bài ' + bai_so + ' (và bài luyện tập / bài tập cuối bài tương ứng trong SBT).') if bai_so else '- Mở đúng bài học trùng tên ở SGK rồi sang SBT cùng bài.',
        '- Sách: ' + sach + ' — môn ' + mon + (', ' + lop if lop else '') + '.',
        '- Nơi ghi trên đề: ' + where + '.',
        '',
        'CẦN BỔ SUNG (theo dạng đang thiếu trên web)',
        *need_lines,
        '',
        'HIỆN TRẠNG NGÂN HÀNG (để khỏi trùng)',
        *have_lines,
        *(['', 'KHÔNG THÊM (đã đầy/vượt trần)'] + skip_lines if skip_lines else []),
        '',
        'VIỆC CẦN LÀM',
        '1) Trong SGK + SBT KNTT, tìm bài tập đúng bài/lớp/chương trên, thuộc các dạng đã liệt kê.',
        '2) Chép nguyên đề (và lời giải/đáp án nếu sách có). Ghi rõ lấy từ SGK hay SBT, bài mấy, câu mấy.',
        '3) Mỗi câu một ý; bỏ biến thể cùng số liệu. Đủ mục tiêu thì dừng loại đó.',
        '4) Trả về ĐÚNG LaTeX ngân hàng dưới đây — không markdown, không lời dẫn dài.',
        '',
        'ĐỊNH DẠNG LATEX (bắt buộc)',
        'Trước mỗi câu: \\dangbt{Tên dạng} — dùng đúng tên dạng ở trên, không đặt tên mới trừ khi sách ra dạng khác hẳn.',
        'Khối câu: \\begin{ex} ... \\end{ex}',
        'Trong mỗi câu có \\nguon{SGK KNTT ' + mon + ' ' + (lop or '') + ' Bài ' + (bai_so or '…') + ' câu …} hoặc \\nguon{SBT KNTT … Bài … câu …}',
        'Công thức toán trong $...$. Có \\loigiai{...} (nếu sách không có lời giải thì giải ngắn đúng đáp án).',
        'Không bọc ```latex. Không % ID.',
        '',
        'Trắc nghiệm (TN):',
        '\\dangbt{Tên dạng}',
        '\\begin{ex}',
        'Đề...',
        '\\choice',
        '{A}',
        '{B}',
        '{\\True C đúng}',
        '{D}',
        '\\loigiai{...}',
        '\\nguon{SBT KNTT ...}',
        '\\end{ex}',
        '',
        'Đúng sai (ĐS) — đúng 4 mệnh đề:',
        '\\begin{ex}',
        'Đề...',
        '\\choiceTF',
        '{\\True mệnh đề đúng}',
        '{mệnh đề sai}',
        '{...}',
        '{...}',
        '\\loigiai{...}',
        '\\nguon{...}',
        '\\end{ex}',
        '',
        'Trả lời ngắn (TLN):',
        '\\begin{ex}',
        'Đề...',
        '\\shortans{đáp án}',
        '\\loigiai{...}',
        '\\nguon{...}',
        '\\end{ex}',
        '',
        'Tự luận (TL): không \\choice / \\choiceTF / \\shortans; có \\loigiai{...}.',
        '',
        'Nếu trong tài liệu NotebookLM không có SGK/SBT KNTT đúng môn-lớp-bài: trả lời một câu «Thiếu sách …» và không bịa đề.',
    ])

def admin_dang_bar_html(path, qs, dang=''):
    if not can_manage_bank():
        return ''
    per, allc = dang_kind_counts_of(qs)
    dang = str(dang or '').strip()
    counts = per.get(dang) if dang else allc
    counts = counts or {k: 0 for k in KIND_ORDER}
    src, line = dang_tex_anchor(path, dang, qs=qs)
    kind_q = str(request.args.get("kind") or "")
    muc_q = str(request.args.get("muc") or "")
    href = edit_tex_href(src, line, dang_view_url(path, dang, kind_q, muc_q))
    missing = [lab for k, lab in KIND_CHIP_LABS if int(counts.get(k) or 0) == 0]
    over = kind_over_max(counts) if dang else {}
    over_labs = [lab for k, lab in KIND_CHIP_LABS if over.get(k)]
    if not dang:
        miss = 'Cả bài: soát từng dạng (không cộng chung các dạng).'
        heur_txt = 'Mỗi dạng cố gắng 9 TN / 2 ĐS / 3 TLN / 4 TL · trần 18 / 4 / 6 / 8.'
    elif over_labs:
        miss = 'Vượt trần: ' + ', '.join(over_labs) + ' — soát câu gần trùng rồi xóa bớt.'
        heur_txt = kind_quota_line(counts)
    elif missing:
        miss = 'Còn thiếu loại: ' + ', '.join(missing)
        heur_txt = kind_quota_line(counts)
    else:
        miss = 'Đã có đủ 4 loại.'
        heur_txt = kind_quota_line(counts)
    tex_lab = '✏️ TEX dạng này' if dang else '✏️ TEX cả bài'
    hint = 'Máy chủ <b>không mở được ổ đĩa</b>: dán ảnh, Word .docx, TEX hoặc link http. Mỗi dạng cố gắng <b>9 TN · 2 ĐS · 3 TLN · 4 TL</b>, trần <b>18 · 4 · 6 · 8</b>.'
    return (
        "<details class='admindang-fold'>"
        "<summary class='admindang-sum'>▸ Công cụ ADMIN · TEX / AI / link</summary>"
        "<div class='admindang' data-path='"+html.escape(str(path or ''), quote=True)+"' data-dang='"+html.escape(dang, quote=True)+"'>"
        "<a class='btn' href='"+html.escape(href, quote=True)+"'>"+tex_lab+"</a>"
        "<span class='muted'>«"+html.escape(dang or 'Cả bài')+"»</span>"
        + kind_chips_html(counts)
        + "<span class='gapnote'>"+html.escape(miss)+"</span>"
        "<span class='muted'>"+html.escape(heur_txt)+"</span>"
        "<button type='button' class='btn' id='aiGap'>1. 🤖 Soát dạng · đếm thiếu</button>"
        "<button type='button' class='btn green' id='aiFill'>2. ✍️ AI viết các câu còn thiếu</button>"
        "<button type='button' class='btn' id='aiNb'>📋 Prompt NotebookLM</button>"
        "<details class='ai-intake-fold'><summary>📥 Nhập tài liệu · Word / PDF / TEX / Ảnh / link</summary>"
        "<div class='ai-intake' id='aiIntake' tabindex='0'>"
        "<div class='ai-intake-bar'>"
        "<strong>Nhận đề</strong>"
        "<span class='ai-hint'>Nhiều file một lúc · Word · PDF · TEX · ảnh</span>"
        "<label class='btn'>Ảnh<input id='aiImgFile' type='file' accept='image/png,image/jpeg,image/webp,image/gif' multiple></label>"
        "<button type='button' class='btn aiPhotoBtn'>📷 Chụp ảnh → prompt</button>"
        "<label class='btn'>Word / PDF / TEX<input id='aiSrcFile' type='file' multiple accept='.doc,.docx,.pdf,.tex,.ltx,.txt,text/plain,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document'></label>"
        "<button type='button' class='btn green' id='aiImport'>AI phân tích → TEX</button>"
        "</div>"
        "<div id='aiStatus' class='ai-status' hidden></div>"
        "<div class='ai-shots' id='aiShots'></div>"
        "<textarea id='aiPaste' rows='3' placeholder='Thả nhiều file Word, PDF, TEX cùng lúc (tối đa 6 Word/PDF). Ảnh trong Word hiện ngay, không cần Save As.'></textarea>"
        "<input id='aiSrcUrl' type='url' placeholder='"+html.escape('Link http tuỳ chọn — không dán ổ đĩa G:\\...', quote=True)+"'>"
        "</div></details>"
        "<span class='muted'>"+hint+"</span>"
        "<div id='aiGapOut'></div></div></details>"
    )

def lesson_switch_html(path, qs, dang='', kind='', guest=False, muc=''):
    """Compact lesson controls: question list first, filters available on demand."""
    scoped = questions_in_scope(qs, dang)
    muc = norm_muc(muc)
    try:
        m = member_current()
    except Exception:
        m = None
    practice = can_practice(m, path)
    lt_bar = ''
    try:
        import lythuyet as _lt
        lt_bar = _lt.companion_bar_html(path, guest=guest)
    except Exception:
        lt_bar = ''
    kind_normal = norm_kind_tab(kind)
    filtered = bool(dang or kind_normal or muc)
    filter_count = len(scoped)
    if kind_normal:
        filter_count = sum(1 for q in scoped if str(q.get('kind') or '') == kind_normal)
    filter_label = html.escape(dang if dang else 'Cả bài')
    filter_kind = html.escape(kind_normal or 'Tất cả')
    filter_level = html.escape(muc_label(muc) if muc else 'Mọi mức')
    filter_summary = (
        "<span class='lesson-filter-icon'>☷</span> "
        "<strong>Bộ lọc câu hỏi</strong> "
        "<span class='lesson-filter-state'>" + filter_label +
        " · " + filter_kind + " · " + filter_level + "</span>"
    )
    return (
        "<div class='lesson-workspace-controls'>"
        + lt_bar
        + "<details class='lesson-filter-fold'" + (" open" if filtered else "") + ">"
        + "<summary>" + filter_summary + "</summary>"
        + "<nav class='subnav'>"
        + dang_tabs_html(path, qs, current_dang=dang, kind=kind, guest=guest, practice=practice, muc=muc)
        + kind_tabs_html(path, dang=dang, current=kind, counts=kind_counts_for(scoped), guest=guest, practice=practice, muc=muc)
        + level_tabs_html(path, dang=dang, kind=kind, current=muc, counts=level_counts_for(scoped, kind), guest=guest, practice=practice)
        + "</nav></details>"
        + admin_dang_bar_html(path, qs, dang=dang)
        + "</div>"
    )

def _go_kind_href(path, dang, kind, guest=False, practice=None, muc=''):
    if practice is None:
        try:
            m = member_current()
        except Exception:
            m = None
        practice = can_practice(m, path)
    try:
        admin_browse = can_manage_bank() and not admin_student_preview()
    except Exception:
        admin_browse = False
    if admin_browse or not practice:
        return dang_view_url(path, dang, kind, muc)
    href = '/member/go-kind?path=' + urllib.parse.quote(str(path or ''), safe='') + '&kind=' + urllib.parse.quote(str(kind or ''), safe='')
    if dang:
        href += '&dang=' + urllib.parse.quote(str(dang), safe='')
    muc = norm_muc(muc)
    if muc:
        href += '&muc=' + urllib.parse.quote(muc, safe='')
    return href

def dang_tabs_html(path, qs, current_dang='', kind='', guest=False, practice=None, muc=''):
    names, counts = dang_names_of(qs)
    per, allc = dang_kind_counts_of(qs)
    current_dang = str(current_dang or '').strip()
    kind = norm_kind_tab(kind)
    total = sum(counts.values())
    bits = [
        f"<a class='dtab{' on' if not current_dang else ''}' href='{html.escape(_go_kind_href(path, '', kind, guest, practice, muc), quote=True)}' title='Mọi dạng trong bài'><span class='dname'>Cả bài · {total}</span>{kind_chips_html(allc)}</a>"
    ]
    for i, name in enumerate(names, 1):
        n = int(counts.get(name) or 0)
        short = name if len(name) <= 42 else name[:41] + '…'
        lab = f'{i}. {short} · {n}'
        on = ' on' if current_dang == name else ''
        bits.append(
            f"<a class='dtab{on}' href='{html.escape(_go_kind_href(path, name, kind, guest, practice, muc), quote=True)}' title='{html.escape(name, quote=True)}'><span class='dname'>{html.escape(lab)}</span>{kind_chips_html(per.get(name))}</a>"
        )
    return "<nav class='dangtabs' aria-label='Dạng bài tập'>" + ''.join(bits) + "</nav>"


def begin_kind_practice(path, kind='', dang=''):
    m = member_current()
    path = str(path or '').strip()
    dang = str(dang or '').strip()
    kind = norm_kind_tab(kind)
    muc = norm_muc(request.args.get('muc') or '')
    if not m:
        return redirect(dang_view_url(path, dang, kind) if path else login_url('/member'))
    if not path or not can_practice(m, path):
        return redirect(dang_view_url(path, dang, kind) if path else '/member')
    try:
        qs = load_lesson_questions(path)
    except Exception as e:
        return page('Lỗi', f"<div class='wrap'><div class='panel'><div class='body err'>{html.escape(str(e))}</div></div></div>")
    scoped = questions_in_scope(qs, dang)
    if muc:
        scoped = [q for q in scoped if (norm_muc(q.get('level')) or 'H') == muc]
    ids = ids_of_kind(scoped, kind)
    if not ids and kind:
        kind = ''
        ids = ids_of_kind(scoped, '')
    if not ids:
        return redirect(dang_view_url(path, dang, '', muc) if path else '/member')
    session.update(
        practice_path=path,
        practice_dang=dang,
        practice_kind=kind,
        practice_muc=muc,
        practice_ids=ids,
        practice_pos=0,
        practice_right=0,
        practice_streak=0,
        practice_best=max(int(session.get('practice_best') or 0), 0),
        practice_done=[],
        practice_started_at=time.time(),
        practice_attempt_id=secrets.token_hex(16),
        practice_ai=True,
        practice_game_level='',
        practice_game_count=0,
        practice_game_mix={},
    )
    return redirect('/member/practice')

def norm_answer(s):
    s=clean_latex_web(str(s or ''));s=re.sub(r'\$+','',s).strip().lower();s=s.replace(',','.').replace(' ','');s=re.sub(r'\\text\{([^}]*)\}',r'\1',s);return s
def answer_equal(a,b):
    na,nb=norm_answer(a),norm_answer(b)
    if na==nb:return True
    try:return abs(float(na)-float(nb))<1e-9
    except Exception:return False

def save_json_github(path,data,repo_path,message):
    raw=(json.dumps(data,ensure_ascii=False,indent=2)+'\n').encode()
    storage.atomic_write(path, raw)
    if storage.PRIVATE and repo_path in {'members.json', 'lesson_access.json'}:
        return  # Private member data must never be committed to public GitHub.
    if not TOKEN:
        return
    try:
        cur=gh_api(f'contents/{repo_path}?ref={urllib.parse.quote(BRANCH)}')
        gh_api(f'contents/{repo_path}','PUT',{'message':message,'content':base64.b64encode(raw).decode(),'branch':BRANCH,'sha':cur.get('sha')})
    except Exception:
        pass

@app.get('/health')
def health():return jsonify(ok=True,app='github-bank-clean',repo=REPO,branch=BRANCH,tikz=bool(pdflatex_bin()))

@app.get('/manifest.webmanifest')
def pwa_manifest():
    data = {
        "id": "/",
        "name": "Luyện Đề Toán Lý",
        "short_name": "Luyện Đề",
        "description": "Luyện đề Toán · Lý — Zalo thầy Minh 0946111107",
        "start_url": "/member",
        "scope": "/",
        "display": "standalone",
        "orientation": "any",
        "background_color": "#176bd3",
        "theme_color": "#176bd3",
        "lang": "vi",
        "icons": [
            {"src": "/static/pwa/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any"},
            {"src": "/static/pwa/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any"},
            {"src": "/static/pwa/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable"},
        ],
    }
    return Response(json.dumps(data, ensure_ascii=False), mimetype="application/manifest+json")

@app.get('/sw.js')
def pwa_sw():
    js = (
        "const C='ldvl-pwa-v1';"
        "self.addEventListener('install',e=>{self.skipWaiting()});"
        "self.addEventListener('activate',e=>{e.waitUntil(self.clients.claim())});"
        "self.addEventListener('fetch',e=>{"
        "const u=new URL(e.request.url);"
        "if(e.request.method!=='GET'||u.origin!==location.origin||!u.pathname.startsWith('/static/pwa/'))return;"
        "e.respondWith(caches.open(C).then(c=>c.match(e.request).then(r=>r||fetch(e.request).then(res=>{if(res.ok)c.put(e.request,res.clone());return res}))));"
        "});"
    )
    resp = Response(js, mimetype="application/javascript")
    resp.headers["Service-Worker-Allowed"] = "/"
    resp.headers["Cache-Control"] = "no-cache"
    return resp

@app.get('/static/pwa/<name>')
def pwa_icon(name):
    allowed = {"icon-192.png", "icon-512.png", "apple-touch-icon.png"}
    if name not in allowed:
        abort(404)
    p = ROOT / "static" / "pwa" / name
    if not p.is_file():
        abort(404)
    return send_file(p, mimetype="image/png")
@app.get('/tikz/<hid>.svg')
def tikz_cached(hid):
    if not re.fullmatch(r'[a-f0-9]{40}', hid or ''):
        return ('', 404)
    p=TIKZ_CACHE/f'{hid}.svg'
    if not p.is_file():
        return ('', 404)
    return Response(p.read_text(encoding='utf-8', errors='replace'), mimetype='image/svg+xml')
@app.get('/')
def home():return redirect('/member')
@app.get('/github/repo')
def repo_redirect():
    if not admin_current():
        return redirect('/member')
    return redirect(f'https://github.com/{REPO}')
@app.get('/github/ngan-hang')
def ngan_hang_redirect():
    if not admin_current():
        return redirect('/member')
    return redirect(github_folder_url('ngan-hang'))

@app.route('/member/login',methods=['GET','POST'])
def member_login():
    msg=''
    if request.method=='POST':
        u=request.form.get('username','').strip();p=request.form.get('password','')
        d=members_data();found=None;why=''
        for m in d.get('members',[]):
            if str(m.get('username') or '').strip().casefold()==u.casefold():
                if not password_matches(m, p):
                    why='badpass';break
                if str(m.get('status','ON')).upper()!='ON':
                    found=m;why='off';break
                found=m;why='ok';break
        if found and why=='ok':
            persist_member_password_on_login(d, found, p)
            session.clear();session.permanent=True
            role='admin' if is_admin_member(found) else 'member'
            session.update(role=role,username=found.get('username'),name=found.get('name') or found.get('username'))
            if role=='member':
                bind_member_device(found.get('username'))
            return redirect('/admin/members' if role=='admin' else safe_next_url())
        msg='Tài khoản đang khóa. Liên hệ ADMIN để mở lại.' if why=='off' else 'Sai tài khoản hoặc mật khẩu.'
    body=f"<div class='wrap'><div class='panel' style='max-width:430px;margin:60px auto'><div class='head'>👤 Đăng nhập học viên</div><div class='body'><form method='post' action='/member/login'><div class='field'><label>Tài khoản</label><input name='username' autocomplete='username' required></div><div class='field'><label>Mật khẩu</label><input name='password' type='password' autocomplete='current-password' required></div><button class='btn primary' type='submit'>Đăng nhập</button> <a class='btn' href='/member/register'>Đăng ký</a><div class='err'>{html.escape(msg)}</div></form></div></div></div>";return page('Đăng nhập',body)

@app.route('/member/register',methods=['GET','POST'])
def member_register():
    msg=''
    if request.method=='POST':
        u=request.form.get('username','').strip();n=request.form.get('name','').strip();p=request.form.get('password','');d=members_data()
        if not u or not p:msg='Nhập tài khoản và mật khẩu.'
        elif len(u)<3:msg='Tài khoản phải từ 3 ký tự.'
        elif len(p)<4:msg='Mật khẩu phải từ 4 ký tự.'
        elif any(str(x.get('username') or '').casefold()==u.casefold() for x in d.get('members',[])):msg='Tài khoản đã tồn tại. Hãy đăng nhập.'
        else:
            rec={'username':u,'name':n or u,'class':'','account_type':'FREE','status':'ON'}
            set_member_password(rec, p)
            d.setdefault('members',[]).append(rec)
            try:save_json_github(MEMBERS_FILE,d,'members.json','Add member')
            except Exception as e:msg='Không ghi được tài khoản: '+str(e)
            else:
                session.clear();session.permanent=True;session.update(role='member',username=u,name=n or u);bind_member_device(u);return redirect('/member')
    body=f"<div class='wrap'><div class='panel' style='max-width:430px;margin:60px auto'><div class='head'>📝 Đăng ký thành viên FREE</div><div class='body'><form method='post' action='/member/register'><div class='field'><label>Họ tên</label><input name='name' autocomplete='name'></div><div class='field'><label>Tài khoản</label><input name='username' autocomplete='username' required></div><div class='field'><label>Mật khẩu</label><input name='password' type='password' autocomplete='new-password' required></div><button class='btn primary' type='submit'>Tạo tài khoản</button> <a class='btn' href='/member/login'>Đã có tài khoản</a><div class='err'>{html.escape(msg)}</div></form></div></div></div>";return page('Đăng ký',body)

@app.get('/member/logout')
def member_logout():
    release_member_device()
    session.clear()
    return redirect('/member')

@app.get('/member/kicked')
def member_kicked():
    z = html.escape(ZALO_LOCK)
    body = (
        "<div class='wrap'><div class='panel' style='max-width:520px;margin:60px auto'>"
        "<div class='head'>⚠ Đăng nhập máy khác</div><div class='body'>"
        "<p style='font-size:16px;line-height:1.55;font-weight:700;color:#9a3412'>"
        "Thông tin bạn bị đăng nhập máy khác. Vui lòng liên hệ Zalo "
        f"<a href='https://zalo.me/{z}' target='_blank' rel='noopener'>{z}</a> "
        "để xin đổi mật khẩu.</p>"
        "<p><a class='btn primary' href='/member/login'>Đăng nhập lại</a> "
        f"<a class='btn' href='https://zalo.me/{z}' target='_blank' rel='noopener'>Mở Zalo</a></p>"
        "</div></div></div>"
    )
    return page('Đăng nhập máy khác', body)

@app.get('/member/ai')
def member_ai():
    if can_manage_bank():
        extra="<p class='muted'>Key lưu trên trình duyệt này, dùng cho viết lại đề, lọc câu, lý thuyết và phản biện.</p>"
        body=("<div class='wrap'><div class='panel'><div class='head'>🤖 Gemini — nạp key</div><div class='body'>"
              +gemini_panel_html(extra)+
              "<p><a class='btn' href='/member'>← Mục lục</a></p></div></div></div>")
        return page('Key Gemini',body)
    m=member_current()
    if not m:return redirect('/member/login')
    extra="<p class='muted'>Key dùng khi chọn chế độ <b>Làm bài + phản biện AI</b>. Sau khi xác nhận đáp án, màn hình chia đôi: bên trái là đề và lời giải, bên phải là Gemini (cuộn riêng).</p>"
    lock='' if can_practice(m) else "<div class='err'>Cần tài khoản VIP mới dùng Gemini phản biện khi làm bài.</div>"
    body=("<div class='wrap'><div class='panel'><div class='head'>🤖 Gemini — nạp key và phản biện</div><div class='body'>"
          +lock+(gemini_panel_html(extra) if can_practice(m) else '')+
          "<p><a class='btn' href='/member'>← Mục lục</a></p></div></div></div>")
    return page('Key Gemini',body)

@app.get('/member')
def member_index():
    m=member_current()
    idx=index_data();items=[x for x in idx.get('lessons',[]) if isinstance(x,dict) and str(x.get('path','')).startswith('ngan-hang/') and is_bank_question_tex(str(x.get('path') or ''))]
    if m:
        items=[x for x in items if can_view(m, str(x.get('path') or ''))]
    else:
        items=[x for x in items if str(lesson_level(str(x.get('path') or ''))).upper()!='VIP']
    q=request.args.get('q','').strip().lower();sm=request.args.get('mon','');cl=request.args.get('lop','')
    id_block=''
    if q:
        import dang_routes as _dang
        id_block=_dang.qid_results_html(q,m)
    def keep(x):
        t=' '.join(str(x.get(k) or '') for k in ('Mon','Lop','Chuong','BaiHoc','De')).lower();return (not q or q in t) and (not sm or str(x.get('Mon'))==sm) and (not cl or str(x.get('Lop'))==cl)
    items=[x for x in items if keep(x)]
    items=merge_catalog_lessons(items)
    groups={}
    for x in items:groups.setdefault((str(x.get('Mon') or 'Khác'),str(x.get('Lop') or ''),str(x.get('Chuong') or 'Chưa xác định')),[]).append(x)
    sections=[]
    for (mon,lop,chuong),arr in sorted(groups.items()):
        sections.append(catalog_chapter_html(mon,lop,chuong,arr))
    subjopts=''.join("<option value='"+html.escape(s,quote=True)+"'"+(" selected" if sm==s else "")+">"+html.escape(s)+"</option>" for s in subjects);classopts=''.join("<option value='"+html.escape(c,quote=True)+"'"+(" selected" if cl==c else "")+">"+html.escape(c)+"</option>" for c in classes)
    if m:
        extra=(' · 👁 Chỉ xem đề (chưa VIP)' if not can_practice(m) else ' · ✅ VIP: xem đáp án và làm bài')
        try:
            import membership as _pkg
            extra=' · '+html.escape(_pkg.vip_remaining_label(m))+extra
        except Exception:
            pass
        who="<div class='notice'>👤 <b>"+html.escape(str(m.get('name') or m.get('username')))+"</b> · Tài khoản <b>"+html.escape(str(m.get('username')))+"</b> · Quyền <b>"+html.escape(str(m.get('account_type','FREE')))+"</b>"+extra+"</div>"
    else:
        who="<div class='notice'>👁 <b>Xem đề không cần đăng nhập.</b> Cần VIP (ADMIN cấp gói) để làm bài. <a href='/member/login'>Đăng nhập</a> hoặc <a href='/member/register'>Đăng ký</a>.</div>"
    catalog = ("<div class='panel'><div class='head'>📚 NGÂN HÀNG CÂU HỎI <span class='tag'>"+str(len(items))+" bài</span><span class='tag'>"+str(idx.get('total_questions',0))+" câu</span></div><div class='body'>"+who+"<form method='get' class='catsearch'><input name='q' placeholder='Tìm ID câu, bài, chương...' value='"+html.escape(q)+"'><select name='mon'><option value=''>Tất cả môn</option>"+subjopts+"</select><select name='lop'><option value=''>Tất cả lớp</option>"+classopts+"</select><button class='btn'>Tìm</button></form></div></div>"+id_block+(''.join(sections) or ('' if id_block else "<div class='panel' style='margin-top:10px'><div class='body muted'>Không có bài phù hợp.</div></div>")))
    if can_manage_bank():
        sidebar = (
            "<aside class='teacher-side'><div class='teacher-logo'>🎓 Lớp Học Thầy Minh</div>"
            "<div class='teacher-side-label'>QUẢN LÝ</div>"
            "<a href='/admin'>▦ Tổng quan</a>"
            "<a class='active' href='/member'>▤ Ngân hàng câu hỏi</a>"
            "<a href='/member/exams/saved'>▣ Đề của tôi · Kho đề</a>"
            "<a href='/member/exam'>✎ Soạn đề / Trộn đề</a>"
            "<div class='teacher-side-label'>HỌC LIỆU</div>"
            "<a href='/member/html-menu'>▧ HTML đổi số</a>"
            "<a href='/member/race'>🏁 Thi đua luyện đề</a>"
            "<div class='teacher-side-label'>CÔNG CỤ</div>"
            "<a href='/member/ai'>✦ Gemini</a>"
            "<a href='/admin/ly-thuyet'>▤ Lý thuyết & dạng mẫu</a>"
            "<a href='/admin/members'>♙ Học viên</a></aside>"
        )
        style = """<style>
        .teacher-layout{display:grid;grid-template-columns:240px minmax(0,1fr);gap:16px;align-items:start}
        .teacher-side{position:sticky;top:82px;background:#fff;border:1px solid #e1e8f2;border-radius:15px;padding:14px 10px;display:flex;flex-direction:column;gap:3px;max-height:calc(100vh - 96px);overflow-y:auto}
        .teacher-logo{font-size:16px;font-weight:900;color:#1757a2;padding:10px 12px 15px;border-bottom:1px solid #e8eef6}
        .teacher-side-label{color:#8597b2;font-size:11px;letter-spacing:1px;font-weight:800;margin:15px 12px 5px}
        .teacher-side a{display:block;text-decoration:none;color:#294463;border-radius:9px;padding:11px 12px;font-size:14px;font-weight:600}
        .teacher-side a:hover{background:#f2f6fd}.teacher-side a.active{background:#e9effe;color:#2455ca}
        .teacher-content{min-width:0}.teacher-content .panel{margin-bottom:12px}
        .teacher-content .catsearch{padding:10px 0}
        @media(max-width:900px){.teacher-layout{grid-template-columns:1fr}.teacher-side{position:static;display:flex;flex-direction:row;gap:7px;overflow-x:auto;max-height:none;white-space:nowrap;padding:7px}.teacher-side .teacher-logo,.teacher-side .teacher-side-label{display:none}.teacher-side a{flex:0 0 auto;padding:9px 11px}}
        </style>"""
        body = style + "<div class='wrap teacher-layout'>" + sidebar + "<main class='teacher-content'>" + catalog + "</main></div>"
    else:
        body = "<div class='wrap'>" + catalog + "</div>"
    return page('Mục lục',body)

@app.get('/member/select')
def select_page():
    m=member_current()
    p=request.args.get('path','')
    if not can_view(m,p):
        if not m: return redirect(login_url(request.full_path if request.query_string else '/member/select?path='+urllib.parse.quote(p,safe='')))
        return page('Bài VIP',"<div class='wrap'><div class='panel'><div class='body'><div class='err'>🔒 Bài này dành cho VIP.</div><a class='btn' href='/member'>← Mục lục</a></div></div></div>")
    try:
        qs=parse_lesson_questions(p)
        if not qs:
            _,tex=read_tex(p); qs=nest_developments(parse_questions(tex))
    except Exception as e:return page('Lỗi',f"<div class='wrap'><div class='panel'><div class='body err'>{html.escape(str(e))}</div></div></div>")
    guest = not m
    admin_pick = can_manage_bank()
    pick_html=''
    if admin_pick:
        from exam_paper import exam_matrix_html
        pick_html=exam_matrix_html(p, qs, dang='', include_practice=True)
    admin_box=''
    if admin_pick:
        import admin_classify as _ac
        names_one=[];seen_one=set()
        for q in qs:
            if q['dang'] not in seen_one:seen_one.add(q['dang']);names_one.append(q['dang'])
        admin_box=admin_tex_select_html(p)+_ac.select_admin_panel(p, qs, names_one)
    guest_note=view_only_notice_html(m, '/member/select?path='+urllib.parse.quote(p,safe=''))
    chap=chapter_nav_html(p)
    _, cur_lesson = chapter_lessons_for(p)
    bai_name=html.escape(str((cur_lesson or {}).get('BaiHoc') or Path(p).parent.name))
    tabs=lesson_switch_html(p, qs, dang='', kind='', guest=guest)
    body=f"<div class='wrap'>{tabs}<div class='panel'><div class='head'>🧩 {bai_name} <span class='tag'>{len(qs)} câu trong bài</span></div><div class='body'>{chap}{admin_box}{guest_note}{pick_html}<p><a class='btn' href='/member'>← Mục lục</a></p></div></div></div>"
    extra=''
    if admin_pick:
        from admin_rewrite import REWRITE_CLIENT_JS
        extra=REWRITE_CLIENT_JS
    return page('Chọn câu',body+extra)

@app.post('/member/start')
def start_practice():
    m=member_current();
    if not m:return redirect(login_url('/member/practice'))
    if request.form.getlist('qid'):
        import dang_routes as _dang
        return _dang.start_selected_questions()
    p=request.form.get('path','')
    if not can_practice(m,p):return redirect(dang_view_url(p) if p else '/member')
    try:
        qs=parse_lesson_questions(p)
        if not qs:
            _,tex=read_tex(p); qs=nest_developments(parse_questions(tex))
    except Exception as e:return page('Lỗi',f"<div class='wrap'><div class='panel'><div class='body err'>{html.escape(str(e))}</div></div></div>")
    picks={}
    for k,v in request.form.items():
        if not k.startswith('pick:'):continue
        try:picks[k]=max(0,int(v or 0))
        except Exception:picks[k]=0
    wanted=[]
    dang_names=[];seen=set()
    for q in qs:
        if q['dang'] not in seen:seen.add(q['dang']);dang_names.append(q['dang'])
    for key,n in picks.items():
        if n<=0:continue
        _,di_s,kind,lev=key.split(':',3);di=int(di_s)
        if 0<=di<len(dang_names):
            pool=[q for q in qs if q['dang']==dang_names[di] and q['kind']==kind and q['level']==lev];wanted.extend(q['idx'] for q in random.sample(pool,min(n,len(pool))))
    if not wanted:return redirect('/member/select?path='+urllib.parse.quote(p,safe=''))
    wanted=sort_ids_for_practice(qs, wanted)
    kinds=set(str((next((q for q in qs if q.get('idx')==i),{}) or {}).get('kind') or '') for i in wanted)
    kinds={k for k in kinds if k}
    session.update(practice_path=p,practice_dang='',practice_kind=(next(iter(kinds)) if len(kinds)==1 else ''),practice_muc='',practice_ids=wanted,practice_pos=0,practice_right=0,practice_streak=0,practice_best=0,practice_done=[],practice_started_at=time.time(),practice_attempt_id=secrets.token_hex(16),practice_ai=True,practice_game_level='',practice_game_count=0,practice_game_mix={});return redirect('/member/practice')

@app.get('/member/go-kind')
def go_kind():
    path = (request.args.get('path') or '').strip() or str(session.get('practice_path') or '')
    if 'path' in request.args:
        dang = request.args.get('dang') or ''
    else:
        dang = str(session.get('practice_dang') or '')
    return begin_kind_practice(path, request.args.get('kind') or '', dang)

def question_payload(q):
    """Toàn bộ dữ liệu một câu cho trang làm bài và cho AI phản biện."""
    try:
        fi=int(q.get('file_idx') if q.get('file_idx') is not None else q.get('idx') or 0)
    except (TypeError, ValueError):
        fi=0
    src=str(q.get('src') or '')
    p={'kind':q['kind'],'id':q.get('id') or '','cau':q.get('cau') or '','nguon':q.get('nguon') or '','text':html_question(q['text'], src),'solution':html_question(q['solution'], src),'dang':q['dang'],'level':q['level'],'src':src,'file_idx':fi,'line':int(q.get('line') or 0),'develop_html':develop_reference_html(q, src)}
    if q['kind']=='TN':p['options']=[{'text':html_question(o.get('text',''), src),'correct':bool(o.get('correct'))} for o in (q.get('options') or [])]
    elif q['kind']=='DS':p['statements']=[{'text':html_question(o.get('text','') if isinstance(o,dict) else o, src),'correct':bool((o or {}).get('correct') if isinstance(o,dict) else False)} for o in (q.get('statements') or [])]
    elif q['kind']=='TLN':p['answer']=q.get('answer','')
    return p

def review_payload(q,entry):
    """Ghép câu gốc trong ngân hàng với bài làm đã lưu để AI có đủ dữ kiện."""
    entry=entry or {}
    p=question_payload(q) if q else {'kind':str(entry.get('kind') or ''),'dang':str(entry.get('dang') or ''),'text':str(entry.get('text') or ''),'solution':str(entry.get('solution') or '')}
    p.update(question=entry.get('question'),student=str(entry.get('student') or ''),ok=bool(entry.get('ok')))
    return p

@app.get('/member/practice')
def practice():
    m=member_current();
    if not m:return redirect(login_url('/member/practice'))
    p=str(session.get('practice_path') or '');ids=list(session.get('practice_ids') or []);pos=int(session.get('practice_pos') or 0);right=int(session.get('practice_right') or 0);streak=int(session.get('practice_streak') or 0);best=int(session.get('practice_best') or 0);done=list(session.get('practice_done') or [])
    # Question statuses are keyed by question number, never by submission order.
    done_by_num={}
    for item in done:
        try:
            number=int(item.get('question') or 0)
        except (ValueError, TypeError, AttributeError):
            continue
        if 1 <= number <= len(ids):
            done_by_num[number]=item
    right=sum(1 for item in done_by_num.values() if item.get('ok'))
    if int(session.get('practice_right') or 0)!=right:
        session['practice_right']=right
    if ids and pos>=len(ids) and len(done_by_num)<len(ids):
        pos=next(i for i in range(len(ids)) if (i+1) not in done_by_num)
        session['practice_pos']=pos
    ai=True
    if not p or not ids:return redirect('/member')
    if session.get('practice_game_level'):
        from exam_game import guard
        if guard(session): return redirect('/member/game/ended')
    if not session.get('practice_started_at'):
        session['practice_started_at']=time.time()
    elapsed=max(0,int(time.time()-float(session.get('practice_started_at') or time.time())))
    game_level=str(session.get('practice_game_level') or '')
    if game_level not in {'easy','medium','hard'}:
        game_level=''
    game_name={'easy':'Dễ','medium':'Trung bình','hard':'Khó'}.get(game_level,'')
    record_variant=('|game='+game_level+'|n='+str(len(ids))) if game_level else ''
    record_key=hashlib.sha256(((str((m or {}).get('username') or ''))+'|'+p+record_variant).encode('utf-8')).hexdigest()[:24]
    record_name='ldvl_practice_record_v1_'+record_key
    if not can_practice(m,p):
        return redirect(dang_view_url(p, str(session.get('practice_dang') or ''), str(session.get('practice_kind') or '')))
    try:
        if game_level:
            from exam_game import game_question_map
            allq=game_question_map(session)
        else:
            allq={q['idx']:q for q in parse_lesson_questions(p)}
            if not allq:
                _,tex=read_tex(p); allq={q['idx']:q for q in nest_developments(parse_questions(tex))}
    except Exception as e:return page('Lỗi',f"<div class='wrap'><div class='panel'><div class='body err'>{html.escape(str(e))}</div></div></div>")
    if pos>=len(ids):
        score=right/len(ids)*10 if ids else 0
        server_record = None
        try:
            from practice_records import finish_current
            server_record = finish_current(m,session)
        except Exception:
            pass  # Local fallback does not interrupt results.
        complete_record = f"""<section class='practice-record-done'><h3>🏆 Kỷ lục của tôi</h3><p id='practiceRecordStorage'>Đang kiểm tra nơi lưu...</p><div id='practiceRecordSummary'>Đang cập nhật...</div></section>
<script>(function(){{
const key={json.dumps('KEY_PLACEHOLDER')}.replace('KEY_PLACEHOLDER',{json.dumps(record_name)});
const attempt={{total:{len(ids)},correct:{right},score:{score:.6f},seconds:{elapsed},streak:{best}}};
let prev={{}};try{{prev=JSON.parse(localStorage.getItem(key)||'{{}}')||{{}}}}catch(e){{}}
const bestScore=Math.max(Number(prev.bestScore)||0,attempt.score);
const bestStreak=Math.max(Number(prev.bestStreak)||0,attempt.streak);
const bestSeconds=Number(prev.bestSeconds)||0;
const faster=bestSeconds===0||attempt.seconds<bestSeconds;
const record={{bestScore:bestScore,bestStreak:bestStreak,bestSeconds:(faster?attempt.seconds:bestSeconds),last:attempt,attempts:(Number(prev.attempts)||0)+1}};
try{{if(sessionStorage.getItem(key+'_completed')!==String({json.dumps(str(session.get('practice_started_at') or ''))})){{localStorage.setItem(key,JSON.stringify(record));sessionStorage.setItem(key+'_completed',String({json.dumps(str(session.get('practice_started_at') or ''))}));}}}}catch(e){{}}
function duration(t){{const x=Math.max(0,Math.floor(t||0));return Math.floor(x/60)+' phút '+String(x%60).padStart(2,'0')+' giây'}}
const target=document.getElementById('practiceRecordSummary');if(target)target.textContent='Lần này: '+attempt.correct+'/'+attempt.total+' câu · '+attempt.score.toFixed(2)+'/10 · '+duration(attempt.seconds)+' | Điểm cao nhất: '+bestScore.toFixed(2)+'/10 · Chuỗi đúng: '+bestStreak+' · Hoàn thành nhanh nhất: '+duration(record.bestSeconds);
const remote={json.dumps(server_record,ensure_ascii=False)};
const storage=document.getElementById('practiceRecordStorage');
if(remote){{if(storage)storage.textContent='☁️ Đã đồng bộ với tài khoản';if(target)target.textContent='Lần này: '+attempt.correct+'/'+attempt.total+' · '+attempt.score.toFixed(2)+'/10 · '+duration(attempt.seconds)+' | Điểm cao nhất: '+Number(remote.best_score).toFixed(2)+'/10 · Chuỗi đúng: '+remote.best_streak+' · Nhanh nhất: '+(remote.fastest_seconds==null?'—':duration(remote.fastest_seconds));}}
else if(storage)storage.textContent='📱 Đang lưu trên trình duyệt, chưa đồng bộ máy chủ';
}})();</script>"""

        gem=''
        if ai:
            opts=''.join(f"<option value='{i}'>Câu {d.get('question') or i+1} · {'Đúng' if d.get('ok') else 'Sai'}</option>" for i,d in enumerate(done))
            review=[review_payload(allq.get(ids[int(d.get('question') or 0)-1]) if 0<int(d.get('question') or 0)<=len(ids) else None,d) for d in done]
            gem=(gemini_panel_html()
                 + f"<div class='review'><b>🤖 Gemini phản biện 1 câu</b><div class='gkeyrow'><select id='pick'>{opts}</select> <button type='button' class='btn primary' onclick='rv()'>🤖 Phản biện</button></div><div id='out' class='reviewout'></div></div>"
                 + f"<script>const D={json.dumps(review,ensure_ascii=False)};function rv(){{ldvlGeminiReview(D[+document.getElementById('pick').value],document.getElementById('out'))}}</script>")
        result_tabs='' if game_level else lesson_switch_html(p, list(allq.values()), dang=str(session.get('practice_dang') or ''), kind=session.get('practice_kind') or '', guest=False, muc=session.get('practice_muc') or '')
        replay_btn=("<form method='post' action='/member/game/retry'><button class='btn primary' type='submit'>↻ Chơi lại · đề mới</button></form>" if game_level else '')
        body=(
            f"<div class='wrap'>{result_tabs}<div class='panel'><div class='head'>🎉 Kết quả <span class='tag'>Đúng {right}/{len(ids)}</span> <span class='tag'>{score:.2f}/10</span>"
            f"<span class='tag'>{'🤖 Có phản biện' if ai else 'Không phản biện'}</span></div>"
            f"<div class='body'><div class='result good'>Chuỗi tốt nhất: {best}</div>"
            + gem + complete_record + replay_btn
            + "<p><a class='btn' href='/member'>← Mục lục</a></p></div></div></div>"
        )
        extra_js=''
        if has_full_bank_access(m):
            from live_present import PRESENT_TTS_JS
            extra_js=PRESENT_TTS_JS
        return page('Kết quả',body+extra_js)
    q=allq.get(ids[pos]);
    if not q:return redirect('/member')
    pal_bits=[]
    prev_lv=None
    for j,qid in enumerate(ids):
        qq=allq.get(qid) or {}
        lv=norm_muc(qq.get('level')) or 'H'
        if lv!=prev_lv:
            pal_bits.append(f"<span class='plab muc-{lv}'>{muc_label(lv)}</span>")
            prev_lv=lv
        previous=done_by_num.get(j+1)
        cls=('pdone' if previous.get('ok') else 'pwrong') if previous else ''
        if j==pos: cls=(cls+' pcur').strip()
        pal_bits.append(f"<a class='pitem {cls} muc-{lv}' href='/practice/jump/{j}' title='Câu {j+1} · {html.escape(str(qq.get('id') or ''), quote=True)}'>Câu {j+1}</a>")
    palette=''.join(pal_bits)
    payload=question_payload(q)
    saved_answer=done_by_num.get(pos+1)
    next_open=next((i for i in range(len(ids)) if (i+1) not in done_by_num),len(ids))
    is_admin=has_full_bank_access(m) and not admin_student_preview()
    mode_tag='🤖 Có phản biện AI' if ai else 'Không phản biện'
    if is_admin: mode_tag='🔐 ADMIN · xem lời giải không cần làm bài'+((' · '+mode_tag) if ai else '')
    dang=str(session.get('practice_dang') or '')
    muc_now=muc_label(q.get('level'))
    tabs=lesson_switch_html(p, list(allq.values()), dang=dang, kind=session.get('practice_kind') or '', guest=False, muc=session.get('practice_muc') or '')
    admin_ai_actions = ''
    if can_manage_bank() and not admin_student_preview():
        ai_back = '/member/dang?path=' + urllib.parse.quote(p, safe='') + '&dang=' + urllib.parse.quote(dang, safe='')
        ai_back += '&kind=' + urllib.parse.quote(str(session.get('practice_kind') or ''), safe='')
        admin_ai_actions = (
            "<nav class='practice-admin-ai' aria-label='Công cụ soạn bài ADMIN'>"
            "<a href='" + html.escape(ai_back + '&admin_action=gap', quote=True) + "'>🤖 AI cập nhật / soát dạng</a>"
            "<a href='" + html.escape(ai_back + '&admin_action=fill', quote=True) + "'>➕ AI viết thêm câu trong dạng</a>"
            "<a href='" + html.escape(ai_back + '&admin_action=rewrite', quote=True) + "'>✍️ AI viết lại câu trong dạng</a>"
            "</nav>"
        )
    body=(f"<div class='wrap vip-practice-wrap' data-game-level='{game_level}'><div class='panel'><div class='head quiztop'><span>📝 Câu {pos+1}/{len(ids)} · <span class='qid'>{html.escape(str(q.get('id') or '—'))}</span><span class='quizdang'> · {html.escape(q['dang'])} · {q['kind']} · Mức {html.escape(muc_now)}</span></span>"
          f"<span class='qzoombar'><button type='button' class='btn' id='qZmOut' title='Thu nhỏ chữ'>A−</button>"
          f"<button type='button' class='btn' id='qZmFit' title='Chữ to tối đa, vẫn vừa màn hình'>Vừa màn</button>"
          f"<b id='qzoomlab'>100%</b>"
          f"<button type='button' class='btn' id='qZmIn' title='Phóng to chữ'>A+</button></span>"
          f"<span class='quizstat'>✓ {right} · 🔥 {streak}</span><div class='vip-inline-nav'><details class='practice-filters'><summary>☰ Dạng / độ khó</summary><div class='vip-filter-panel'>{tabs}</div></details><details class='practice-questions'><summary>☷ Câu {pos+1}/{len(ids)}</summary><div class='palette'><div class='pdang'>{html.escape(str(q.get('dang') or session.get('practice_dang') or ''))}</div><div class='pitems'>{palette}</div></div></details></div></div><div class='body'>{admin_ai_actions}<div id='praise'></div>"
          f"<div class='practice-split' id='psplit'><div class='practice-q'><div id='q' class='qbox'></div></div><aside class='practice-ai' id='aipane' hidden></aside></div></div></div></div>")
    js=r'''<script>
let Q=__DATA__;const AI=__AI__;const IS_ADMIN=__ADMIN__;const IS_GAME=__IS_GAME__;let checked=false;window.practiceSavedAnswer=__SAVED__;window.practiceNextOpen=__NEXT_OPEN__;window.practiceKind=Q.kind;
window.practicePath=__PATH__;window.practiceIds=__IDS__;window.practicePos=__QPOS__;window.__ldvlQuizPos=__QPOS__;
function E(s){return String(s??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}
function typeset(el){if(window.ldvlTypeset)return window.ldvlTypeset(el||document.getElementById('q'));el=el||document.getElementById('q');if(window.MathJax&&MathJax.typesetPromise){try{if(MathJax.typesetClear)MathJax.typesetClear([el]);}catch(e){}MathJax.typesetPromise([el]).catch(function(){});}}
const QZKEY='ldvlQZoom';
let qZoom=(function(){
 try{
   // Older builds auto-shrank long questions on tablets. Reset that shrink once.
   if(window.innerWidth>=700 && window.innerWidth<=1280 && localStorage.getItem('ldvlTabletMathReset202611')!=='1'){
     const previous=parseFloat(localStorage.getItem(QZKEY)||'1');
     if(previous<1)localStorage.setItem(QZKEY,'1');
     localStorage.setItem('ldvlTabletMathReset202611','1');
   }
   var v=parseFloat(localStorage.getItem(QZKEY)||'1');
   return (v>=0.8&&v<=1.7)?v:1;
 }catch(e){return 1}
})();
function ldvlApplyQZoom(skipTypeset){
  const box=document.getElementById('q');
  if(box) box.style.setProperty('--qzoom', String(qZoom));
  const lab=document.getElementById('qzoomlab');
  if(lab) lab.textContent=Math.round(qZoom*100)+'%';
  try{localStorage.setItem(QZKEY,String(qZoom))}catch(e){}
  if(!skipTypeset)typeset(document.getElementById('q'));
}
function ldvlQZoom(dir){
  qZoom=Math.round((qZoom+dir*0.1)*10)/10;
  qZoom=Math.max(0.8,Math.min(1.7,qZoom));
  ldvlApplyQZoom();
}
function ldvlQFit(){
  const box=document.getElementById('q');
  if(!box) return;
  const top=box.getBoundingClientRect().top;
  const availH=Math.max(180, window.innerHeight-top-18);
  const host=document.querySelector('.practice-q')||box.parentElement;
  const availW=Math.max(280,(host&&host.clientWidth)||box.clientWidth);
  let lo=0.8, hi=1.7, best=0.8;
  for(let i=0;i<14;i++){
    const mid=(lo+hi)/2;
    box.style.setProperty('--qzoom', String(mid));
    void box.offsetHeight;
    if(box.scrollHeight<=availH+2 && box.scrollWidth<=availW+2){best=mid;lo=mid;}
    else hi=mid;
  }
  qZoom=Math.max(0.8, Math.min(1.7, Math.round(best*0.97*10)/10));
  ldvlApplyQZoom();
}
function ldvlBindQZoom(){
  const a=document.getElementById('qZmOut'), b=document.getElementById('qZmIn'), f=document.getElementById('qZmFit');
  if(a) a.onclick=function(){ldvlQZoom(-1)};
  if(b) b.onclick=function(){ldvlQZoom(1)};
  if(f) f.onclick=ldvlQFit;
}
document.addEventListener('keydown',function(e){
  const t=e.target;
  if(t&&(t.tagName==='INPUT'||t.tagName==='TEXTAREA'||t.isContentEditable)) return;
  if(e.key==='-'||e.key==='_'){e.preventDefault();ldvlQZoom(-1)}
  else if(e.key==='='||e.key==='+'){e.preventDefault();ldvlQZoom(1)}
  else if(e.key==='0'&&!e.ctrlKey){e.preventDefault();ldvlQFit()}
});
function lockInputs(){document.querySelectorAll('#q input,#q textarea').forEach(function(el){el.disabled=true});let b=document.getElementById('chkbtn');if(b)b.style.display='none';let hint=document.getElementById('hint');if(hint)hint.remove()}
function ldvlPlaceFigs(root){
  root=root||document.getElementById('q');
  if(!root) return;
  const stem=root.querySelector('.qstem');
  const fig=root.querySelector('.qfig');
  const body=root.querySelector('.qbody.ds');
  if(stem&&fig&&body){
    const bits=[];
    stem.querySelectorAll('.immini,.tikz-row,.tikzfig,.tikz-live,.ytbox,table.tex-table').forEach(function(el){
      if(el.closest('.immini,.tikz-row')&&!el.matches('.immini,.tikz-row')) return;
      bits.push(el);
    });
    if(!bits.length) fig.remove();
    else {bits.forEach(function(el){fig.appendChild(el)});fig.hidden=false;body.classList.add('hassplit');}
  }
  if(window.ldvlSplitPics) ldvlSplitPics(root);
}
function draw(){let q=Q,h=(q.nguon?'<div class="nguonrow"><span class="nguon">Nguồn: '+E(q.nguon)+'</span></div>':'')+'<div class="qheadline"><span class="qbadge">Câu __POS__</span>'+(q.id?'<span class="qid">'+E(q.id)+'</span> ':'')+(function(){const d=String(q.dang||'').trim();const k={TN:'Trắc nghiệm',DS:'Đúng sai',TLN:'Trả lời ngắn',TL:'Tự luận'}[String(q.kind||'').toUpperCase()]||'';let s=d.replace(/\s*[-–]\s*\b(TN|DS|TLN|TL)\b\s*$/i,function(_,x){return ' '+({TN:'Trắc nghiệm',DS:'Đúng sai',TLN:'Trả lời ngắn',TL:'Tự luận'}[String(x).toUpperCase()]||x)});if(k&&s.toLowerCase().indexOf(k.toLowerCase())<0)s=(s?s+' ':'')+k;return s?'<div class="qdang">Dạng '+E(s)+'</div>':(k?'<div class="qdang">Dạng '+E(k)+'</div>':'')})()+'<div class="qstem">'+q.text+'</div></div>';
if(q.kind==='TN')q.options.forEach((o,i)=>h+='<label class="opt" id="o'+i+'"><input type="radio" name="a" value="'+i+'"> <span class="tflab">'+String.fromCharCode(65+i)+'</span> '+o.text+'</label>');
else if(q.kind==='DS'){h+='<div class="qbody ds"><div class="qfig" hidden></div><div class="qtf"><div class="tfgrid"><div class="tf-colhead"><span></span><span></span><span class="tf-h yes">Đúng</span><span class="tf-h no">Sai</span></div>';q.statements.forEach((s,i)=>{const lab='ABCD'.charAt(i)||(i+1);h+='<div class="tf" id="t'+i+'"><span class="tflab">'+lab+'</span><div class="tf-text">'+s.text+'</div><label class="tf-box yes"><input type="radio" name="t'+i+'" value="1"></label><label class="tf-box no"><input type="radio" name="t'+i+'" value="0"></label></div>'});h+='</div></div></div>'}
else if(q.kind==='TLN')h+='<input id="ans" class="answerbox" style="width:100%;padding:10px;border:1px solid #cbd8e6;border-radius:7px" placeholder="Nhập đáp án rồi bấm Xác nhận (hoặc Enter)">';
else h+='<textarea id="ans" class="answerbox" style="width:100%;height:190px;padding:10px;border:1px solid #cbd8e6;border-radius:7px" placeholder="Nhập bài làm"></textarea>';
h+=(q.develop_html||'');
h+='<div class="quizacts"><button type="button" class="btn" id="reshuf" onclick="reshuffleQ()">🎲 Đổi đề bài mới</button><button class="btn primary" id="chkbtn" onclick="check()" disabled>✅ Xác nhận</button>'+(IS_ADMIN?'<button type="button" class="btn" id="hintbtn" onclick="toggleHint()">💡 Gợi ý đáp án</button>':'')+'<button id="solbtn" class="btn" style="display:'+(IS_ADMIN?'inline-block':'none')+'" onclick="openSolution()">📖 '+(IS_ADMIN?'Lời giải':'Xem lời giải')+'</button>'+(IS_ADMIN?'<button type="button" class="btn aiPhotoBtn">📷 Chụp ảnh → prompt</button>':'')+'<button id="next" class="btn" style="display:none" onclick="location.href=\'/member/practice\'">→ Câu tiếp</button></div><div id="hint" class="hintline">'+(IS_ADMIN?'ADMIN: gợi ý/lời giải chỉ trên máy này — bấm 📖 Đáp án trên màn chiếu mới cho lớp xem.':'Chọn đáp án rồi bấm <b>Xác nhận</b> — lời giải chỉ mở sau khi xác nhận.')+'</div><div id="r">'+(IS_ADMIN?'<div id="hintbox" class="adminhint" style="display:none"></div><div id="solbox" class="solution" style="display:none"><b>📖 Lời giải</b><div>'+(q.solution||'Chưa có lời giải trong file TEX.')+'</div></div>':'')+'</div>';document.getElementById('q').innerHTML=h;ldvlPlaceFigs();ldvlBindQZoom();ldvlApplyQZoom(true);bind();if(IS_ADMIN)ldvlMountPracticeRewrite();typeset(document.getElementById('q'));setTimeout(function(){if(window.ldvlMathLayoutRefresh)window.ldvlMathLayoutRefresh()},650)}
function bind(){let q=Q;
if(q.kind==='TN')document.querySelectorAll('input[name=a]').forEach(function(el){el.addEventListener('change',syncReady)});
else if(q.kind==='DS')document.querySelectorAll('.tf input[type=radio]').forEach(function(el){el.addEventListener('change',syncReady)});
else{let z=document.getElementById('ans');if(z){z.addEventListener('input',syncReady);if(q.kind==='TLN')z.addEventListener('keydown',function(e){if(e.key==='Enter'){e.preventDefault();check()}})}}
syncReady()}
function answered(){let q=Q;
if(q.kind==='TN')return !!document.querySelector('input[name=a]:checked');
if(q.kind==='DS'){for(let i=0;i<q.statements.length;i++){if(!document.querySelector('input[name=t'+i+']:checked'))return false}return true}
let z=document.getElementById('ans');return !!(z&&z.value.trim())}
function syncReady(){if(checked)return;let b=document.getElementById('chkbtn');if(!b)return;let ready=answered();b.disabled=!ready;b.title=ready?'':'Hãy chọn/nhập đáp án trước khi xác nhận.'}
function ldvlRemountSpeak(){if(!(window.ldvlSpeak&&window.ldvlSpeak.mountChunks))return;window.ldvlSpeak.mountChunks(document.getElementById('q'));let pane=document.getElementById('aipane');if(pane)window.ldvlSpeak.mountChunks(pane)}
function keyHint(q){
  const labs='ABCDEFGH';
  if(q.kind==='TN') return (q.options||[]).map(function(o,i){return o.correct?labs.charAt(i):''}).filter(Boolean).join('')||'—';
  if(q.kind==='DS') return (q.statements||[]).map(function(s,i){return labs.charAt(i)+(s.correct?'Đ':'S')}).join(' ')||'—';
  if(q.kind==='TLN') return q.answer||'—';
  const t=String(q.solution||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim();
  return t?t.slice(0,180):'—';
}
function toggleHint(){
  if(!IS_ADMIN) return;
  let box=document.getElementById('hintbox');
  const r=document.getElementById('r');
  if(!box){
    if(!r) return;
    r.insertAdjacentHTML('afterbegin','<div id="hintbox" class="adminhint" style="display:none"></div>');
    box=document.getElementById('hintbox');
  }
  if(box.style.display==='block'){box.style.display='none';return;}
  box.innerHTML='<b>💡 Gợi ý (chỉ thầy — lớp chưa thấy)</b>'+E(keyHint(Q));
  box.style.display='block';
  typeset(box);
}
function openSolution(){if(!IS_ADMIN && !checked)return alert('Hãy chọn đáp án và bấm Xác nhận trước.');let box=document.getElementById('solbox');if(!box){let r=document.getElementById('r');if(!r)return;r.insertAdjacentHTML('beforeend','<div id="solbox" class="solution" style="display:none"><b>📖 Lời giải</b><div>'+(Q.solution||'Chưa có lời giải trong file TEX.')+'</div></div>');box=document.getElementById('solbox')}box.style.display=box.style.display==='block'?'none':'block';if(box.style.display==='block') typeset(box);let b=document.getElementById('solbtn');if(b&&!IS_ADMIN)b.style.display='none';if(IS_ADMIN)ldvlMountPracticeRewrite();ldvlRemountSpeak()}
function ldvlMountPracticeRewrite(){if(!IS_ADMIN||!Q.src||Q.file_idx==null)return;if(document.getElementById('rwPractice'))return;let r=document.getElementById('r');if(!r)return;let texHref='/admin/edit?path='+encodeURIComponent(Q.src)+(Q.line?('&line='+Q.line):'');if(location.pathname.indexOf('/member/')===0)texHref+='&back='+encodeURIComponent(location.pathname+location.search);r.insertAdjacentHTML('afterend','<details class="rwfold" id="rwPractice"><summary>▸ Công cụ câu này · TEX / AI / sửa</summary><div class="rwbar"><a class="btn mini" href="'+texHref+'">✏️ TEX câu này</a> <button type="button" class="btn mini" id="rwPrSim">🔁 Phát triển từ câu</button> <button type="button" class="btn mini" id="rwPrGo">✍️ AI viết lại đề + lời giải</button> <button type="button" class="btn mini" id="rwPrEdit">✏️ Sửa đề / lời giải</button> <button type="button" class="btn mini rwimgs" data-drop="'+Q.src+'||'+Q.file_idx+'">🖼 Ảnh thư mục</button> <button type="button" class="btn mini rwtikzbtn" data-drop="'+Q.src+'||'+Q.file_idx+'">📐 Mã TikZ</button> <button type="button" class="btn mini rwnbprompt" data-drop="'+Q.src+'||'+Q.file_idx+'">✨ Prompt ảnh vở + Phiếu</button> <button type="button" class="btn mini rwcanva" data-drop="'+Q.src+'||'+Q.file_idx+'">🎲 Luyện đổi số</button><div class="rwout" id="rwPrOut"></div></div></details>');document.getElementById('rwPrGo').onclick=function(){if(window.ldvlAdminRewrite)ldvlAdminRewrite(Q.src,Q.file_idx,document.getElementById('rwPrOut'))};document.getElementById('rwPrSim').onclick=function(){if(window.ldvlAdminSimilar)ldvlAdminSimilar(Q.src,Q.file_idx,document.getElementById('rwPrOut'))};document.getElementById('rwPrEdit').onclick=function(){if(window.ldvlAdminEdit)ldvlAdminEdit(Q.src,Q.file_idx,document.getElementById('rwPrOut'))}}
function showAiPane(){let pane=document.getElementById('aipane'),split=document.getElementById('psplit');if(!pane||!split)return;split.classList.add('is-ai');pane.hidden=false;
pane.innerHTML=ldvlGeminiMiniHtml('🤖 Phản biện AI')+'<div class="aispeak"><button type="button" class="btn spk-f">Nữ</button><button type="button" class="btn spk-m">Nam</button><button type="button" class="btn primary spk-play">▶ Đọc</button><button type="button" class="btn spk-pause">⏸ Dừng</button><span class="spkmsg">Bấm mục cần đọc</span></div><p style="margin-top:8px"><button type="button" class="btn primary" onclick="reviewNow()">🤖 Phản biện câu này</button></p><div id="aiout" class="reviewout"></div>';
if(window.ldvlFillGeminiInputs)ldvlFillGeminiInputs();if(window.ldvlSpeak&&window.ldvlSpeak.bind)window.ldvlSpeak.bind();pane.scrollTop=0;if(window.LAST_REVIEW&&typeof ldvlFilledKeys==='function'&&ldvlFilledKeys().length)reviewNow()}
function verdictHtml(q, student, ok){
  const labs='ABCD';
  let head=q.kind==='TL'?'Đã nộp bài tự luận — chờ chấm.':(ok?'Đúng':'Sai');
  function circ(letter, cls){return '<span class="keycell '+(cls||'')+'"><span class="kcirc tn">'+letter+'</span></span>';}
  function row(label, items){
    const cells=items.map(function(it){
      const ds=it.mark||'';
      if(!ds) return circ(it.letter, it.cls);
      const kind=ds==='Đ'?'d':(ds==='S'?'s':'');
      return '<span class="keycell '+(it.cls||'')+'"><span class="klet">'+it.letter+'</span><span class="kcirc '+kind+'">'+ds+'</span></span>';
    }).join('');
    return '<span class="keyrow"><span class="keylab">'+label+'</span>'+cells+'</span>';
  }
  if(q.kind==='TN'){
    const key=(q.options||[]).map(function(o,i){return o.correct?labs.charAt(i):''}).filter(Boolean).join('')||'?';
    const pick=student||'?';
    const same=pick===key;
    return '<span class="vres">'+head+'</span><span class="keygrid">'+row('Đáp án đúng',[{letter:key,mark:'',cls:'ok'}])+row('Bạn chọn',[{letter:pick,mark:'',cls:same?'ok':'bad'}])+'</span>';
  }
  if(q.kind==='DS'){
    const keys=(q.statements||[]).map(function(s){return s.correct?'Đ':'S'});
    const marks=String(student||'').split('').filter(function(c){return c==='Đ'||c==='S'});
    const ans=keys.map(function(m,i){return {letter:labs.charAt(i),mark:m,cls:'ok'}});
    const you=keys.map(function(m,i){const p=marks[i]||'?';return {letter:labs.charAt(i),mark:p,cls:p===m?'ok':'bad'}});
    return '<span class="vres">'+head+'</span><span class="keygrid">'+row('Đáp án đúng',ans)+row('Bạn chọn',you)+'</span>';
  }
  if(q.kind==='TLN'){
    return '<span class="vres">'+head+' · Đáp án đúng: '+(q.answer||'—')+' · Bạn chọn: '+(student||'—')+'</span>';
  }
  return head;
}
async function ldvlReshuffleWait(body){
  const r=await fetch('/api/practice/reshuffle',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify(body)});
  let d=await r.json().catch(function(){return {}});
  if(!d||!d.ok||!d.job) return d||{ok:false,error:'Chưa đổi được số.'};
  const job=d.job;
  for(let i=0;i<40;i++){
    await new Promise(function(res){setTimeout(res,1000)});
    const pr=await fetch('/api/practice/reshuffle?job='+encodeURIComponent(job),{credentials:'same-origin',cache:'no-store'});
    d=await pr.json().catch(function(){return {}});
    if(d&&d.state==='run') continue;
    return d||{ok:false,error:'Chưa đổi được số.'};
  }
  return {ok:false,error:'Đổi số hơi lâu. Bấm lại.'};
}
async function reshuffleQ(){
  if(!Q||Q.file_idx==null||!Q.src){alert('Câu này không đổi số được.');return;}
  const btn=document.getElementById('reshuf');
  if(btn){btn.disabled=true;btn.textContent='Đang đổi số…';}
  window.__ldvlReshuffling=true;
  let present=null;
  try{present=JSON.parse(localStorage.getItem('ldvlPresent')||'null')}catch(e){}
  const keys=(window.ldvlFilledKeys&&ldvlFilledKeys())||[];
  try{
    const d=await ldvlReshuffleWait({src:Q.src,file_idx:Q.file_idx,api_keys:keys,code:present&&present.code,token:present&&present.token,pos:window.practicePos,path:window.practicePath});
    if(!d.ok||!d.q){alert((d&&d.error)||'Chưa đổi được số. Bấm lại.');if(btn){btn.disabled=false;btn.textContent='🎲 Đổi đề bài mới';}return;}
    checked=false;
    Q=d.q;
    const praise=document.getElementById('praise'); if(praise) praise.innerHTML='';
    draw();
  }catch(e){
    alert('Chưa đổi được số. '+(e&&e.message?e.message:'Bấm lại.'));
    if(btn){btn.disabled=false;btn.textContent='🎲 Đổi đề bài mới';}
  }finally{window.__ldvlReshuffling=false;}
}
function check(){if(checked)return;let q=Q,ok=false,student='';
if(q.kind==='TN'){let z=document.querySelector('input[name=a]:checked');if(!z)return alert('Hãy chọn đáp án.');let i=+z.value;student=String.fromCharCode(65+i);q.options.forEach((o,j)=>{if(o.correct)document.getElementById('o'+j).classList.add('correct');if(j===i&&!o.correct)document.getElementById('o'+j).classList.add('wrong')});ok=!!q.options[i].correct}
else if(q.kind==='DS'){ok=true;let a=[];for(let i=0;i<q.statements.length;i++){let z=document.querySelector('input[name=t'+i+']:checked');if(!z)return alert('Chọn đủ Đúng/Sai.');let v=z.value==='1';a.push(v?'Đ':'S');document.getElementById('t'+i).classList.add(v===q.statements[i].correct?'correct':'wrong');if(v!==q.statements[i].correct)ok=false}student=a.join('')}
else{let z=document.getElementById('ans');if(!z||!z.value.trim())return alert('Hãy nhập câu trả lời.');student=z.value.trim();ok=q.kind==='TLN'&&norm(student)===norm(q.answer);}
let note=verdictHtml(q,student,ok);let sol=q.solution||'Chưa có lời giải trong file TEX.';document.getElementById('r').innerHTML='<div class="result '+(ok?'good':'bad')+'">'+note+'</div>'+(IS_ADMIN?'<div id="hintbox" class="adminhint" style="display:none"></div>':'')+'<div id="solbox" class="solution" style="display:none"><b>📖 Lời giải</b><div>'+sol+'</div></div>';typeset(document.getElementById('q'));checked=true;lockInputs();document.getElementById('next').style.display='inline-block';window.LAST_REVIEW=Object.assign({},q,{student:student,ok:ok});
let sb=document.getElementById('solbtn');if(sb)sb.style.display='inline-block';
if(!window.__slotPosted){window.__slotPosted=true;fetch('/member/answer',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ok:ok,student:student,text:q.text,solution:sol,kind:q.kind,dang:q.dang})}).then(r=>r.json()).then(d=>{if(d.ok){if(window.practiceMarkAnswered)window.practiceMarkAnswered(d.answered_ok===undefined?ok:!!d.answered_ok);if(d.praise)document.getElementById('praise').innerHTML='<div class="praise">'+E(d.praise)+'</div>';const nb=document.getElementById('next');if(nb)nb.textContent=d.complete?'🏁 Xem kết quả':'→ Câu tiếp'}else{if(d.ended){location.replace('/member/game/ended');return;}const p=document.getElementById('praise');if(p)p.textContent=(d&&d.error)||'Chưa lưu được kết quả. Tải lại trang để kiểm tra.'}})}}
function reviewNow(){ldvlGeminiReview(window.LAST_REVIEW,document.getElementById('aiout'))}
function norm(s){return String(s??'').replace(/\$+/g,'').replace(/\s+/g,'').replace(/,/g,'.').toLowerCase()}
function restoreCompletedAnswer(){
 const saved=window.practiceSavedAnswer;
 if(!saved)return;
 const text=String(saved.student||'').trim();
 if(Q.kind==='TN'){
   const pick=text.charCodeAt(0)-65;
   const radio=document.querySelector('input[name="a"][value="'+pick+'"]');
   if(radio)radio.checked=true;
   (Q.options||[]).forEach((o,i)=>{const box=document.getElementById('o'+i);if(box&&o.correct)box.classList.add('correct');if(box&&i===pick&&!o.correct)box.classList.add('wrong');});
 }else if(Q.kind==='DS'){
   for(let i=0;i<(Q.statements||[]).length;i++){
     const yes=text.charAt(i)==='Đ';
     const radio=document.querySelector('input[name="t'+i+'"][value="'+(yes?'1':'0')+'"]');
     if(radio)radio.checked=true;
     const row=document.getElementById('t'+i);
     if(row)row.classList.add(yes===!!Q.statements[i].correct?'correct':'wrong');
   }
 }else{
   const box=document.getElementById('ans');if(box)box.value=text;
 }
 checked=true;lockInputs();
 const result=document.getElementById('r');
 if(result)result.innerHTML='<div class="result '+(saved.ok?'good':'bad')+'">Câu này đã xác nhận · '+(saved.ok?'Đúng':'Sai')+'</div><div id="solbox" class="solution" style="display:none"><b>📖 Lời giải</b><div>'+(Q.solution||'Chưa có lời giải trong file TEX.')+'</div></div>';
 const solution=document.getElementById('solbtn');if(solution)solution.style.display='inline-flex';
 const next=document.getElementById('next');
 if(next){next.style.display='inline-flex';next.textContent=window.practiceNextOpen>=window.practiceIds.length?'🏁 Xem kết quả':'→ Câu chưa làm';next.onclick=function(){location.href='/practice/jump/'+window.practiceNextOpen};}
 const actions=document.querySelector('#q .quizacts');
 if(actions&&!IS_GAME){const redo=document.createElement('a');redo.className='btn';redo.href='/practice/redo/'+window.practicePos;redo.textContent='↻ Làm lại câu';redo.title='Xóa kết quả câu này rồi làm lại';actions.appendChild(redo);}
 window.LAST_REVIEW=Object.assign({},Q,{student:text,ok:!!saved.ok});
}
draw();restoreCompletedAnswer();</script>'''.replace('__DATA__',json.dumps(payload,ensure_ascii=False)).replace('__PATH__',json.dumps(p,ensure_ascii=False)).replace('__IDS__',json.dumps(ids)).replace('__QPOS__',str(int(pos))).replace('__SAVED__',json.dumps(saved_answer,ensure_ascii=False).replace('<','\\u003c').replace('>','\\u003e')).replace('__NEXT_OPEN__',str(int(next_open))).replace('__POS__',str(pos+1)).replace('__AI__','true').replace('__ADMIN__','true' if is_admin else 'false').replace('__IS_GAME__','true' if game_level else 'false')
    extra=''
    if is_admin:
        from admin_rewrite import REWRITE_CLIENT_JS
        from live_present import PRESENT_HOST_JS, PRESENT_TTS_JS
        extra=REWRITE_CLIENT_JS + PRESENT_TTS_JS + PRESENT_HOST_JS
    # Phone-focused practice layout: keep the established scoring/session flow unchanged.
    mobile_controls = f"""
<style>
@media(max-width:1024px){{
 body:has(.vip-practice-wrap) .topin{{min-height:40px!important;height:auto!important;padding:3px 8px!important}}
 body:has(.vip-practice-wrap) .topin .brandbox{{min-height:33px!important}}
 body:has(.vip-practice-wrap) .topin .brand{{font-size:13px!important}}
 body:has(.vip-practice-wrap) .topin .brandbai{{display:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap{{padding:3px 5px 92px!important;max-width:100%!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap>.panel{{border:0!important;box-shadow:none!important;background:transparent!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop{{display:flex!important;flex-wrap:wrap!important;gap:5px!important;min-height:40px!important;padding:5px 8px!important;background:#e7f2ff!important;border-radius:10px!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop>span:first-child{{flex:1 1 auto!important;font-size:15px!important;font-weight:800!important;max-width:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop .qzoombar{{display:flex!important;gap:4px!important;align-items:center!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop .qzoombar #qZmFit,
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop .qzoombar #qzoomlab{{display:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .vip-inline-nav{{width:100%!important;justify-content:flex-end!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .vip-inline-nav summary{{font-size:11px!important;min-height:29px!important;padding:4px 8px!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .body{{padding:4px 0!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap #q{{font-size:calc(18px * var(--qzoom,1))!important;line-height:1.6!important;padding:13px 11px!important;background:#edf5ff!important;border:1px solid #bed9f8!important;border-radius:13px!important;overflow-x:hidden!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qstem{{font-size:1em!important;line-height:1.7!important;overflow-wrap:break-word!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qheadline{{overflow:visible!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qfig,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikzfig,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikz-live{{max-width:100%!important;height:auto!important;min-height:0!important;overflow:visible!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap img,
 body:has(.vip-practice-wrap) .vip-practice-wrap svg{{max-width:100%!important;height:auto!important;object-fit:contain}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qstem img,
 body:has(.vip-practice-wrap) .vip-practice-wrap .qfig img,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikzfig svg{{cursor:zoom-in}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .opt{{display:flex!important;align-items:flex-start!important;gap:8px!important;background:#fff!important;border:1px solid #bad6f4!important;border-radius:10px!important;min-height:53px!important;padding:12px!important;font-size:1em!important;line-height:1.55!important;margin:9px 0!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .opt input{{flex-shrink:0;margin-top:6px!important;min-width:19px;min-height:19px}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quizacts{{position:static!important;display:flex!important;gap:7px!important;flex-wrap:wrap!important;background:transparent!important;padding:12px 0!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quizacts #reshuf{{display:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quizacts .btn{{flex:1 1 115px!important;min-height:46px!important;font-size:14px!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .practice-admin-ai{{display:none!important}}
 /* One compact question index; no duplicate bottom navigation. */
 .practice-mini-stats{{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin:4px 0 7px!important;font:700 12px/1.2 Arial;color:#294e70}}
 .practice-mini-stats span,.practice-mini-stats button{{background:#edf5ff;border:1px solid #c7ddf5;padding:5px 8px;border-radius:8px;color:#285078;font:700 12px Arial}}
 .practice-mini-stats button{{cursor:pointer}}
 .practice-mini-stats .practice-time{{font-variant-numeric:tabular-nums;color:#1158a6}}
 .practice-record-dialog{{width:min(90vw,420px);max-height:80dvh;border:1px solid #cadcf0;border-radius:14px;padding:18px;box-shadow:0 16px 50px #0c284a4d}}
 .practice-record-dialog::backdrop{{background:#0b274b99}}
 .practice-record-dialog button{{min-height:42px;border:1px solid #c3d5e9;border-radius:9px;background:#eff6ff;color:#164c85;padding:7px 14px;font-weight:700}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop{{display:flex!important;flex-wrap:nowrap!important;align-items:center!important;justify-content:flex-end!important;min-height:40px!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop>span:first-child{{display:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop>.quizstat{{display:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .vip-inline-nav{{display:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quiztop .qzoombar{{display:flex!important;margin-left:auto!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qheadline .qbadge{{display:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qheadline .qid,
 body:has(.vip-practice-wrap) .vip-practice-wrap .qheadline .qdang{{display:none!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qstem img,
 body:has(.vip-practice-wrap) .vip-practice-wrap .qfig img,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikzfig img,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikzfig svg,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikz-live svg,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikz-live img{{display:block!important;max-width:100%!important;max-height:min(42dvh,360px)!important;width:auto!important;height:auto!important;margin:0 auto!important;object-fit:contain!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qfig,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikzfig,
 body:has(.vip-practice-wrap) .vip-practice-wrap .tikz-live{{height:auto!important;min-height:0!important;max-height:min(45dvh,385px)!important;overflow:hidden!important;margin:8px auto!important;padding:4px!important;box-sizing:border-box!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .qheadline{{margin:0!important;padding:0!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap #q{{padding-top:9px!important}}
 body:has(.vip-practice-wrap) .vip-practice-wrap .quizacts #reshuf{{display:none!important}}

 .practice-figure-dialog{{max-width:96vw;width:96vw;max-height:85dvh;border:1px solid #bbcee4;border-radius:12px;padding:10px;background:#fff}}
 .practice-figure-dialog::backdrop{{background:#061c36cb}}
 .practice-figure-dialog .pf-buttons{{display:flex;justify-content:space-between;gap:8px;position:sticky;top:0;background:#fff;padding:5px 0;z-index:2}}
 .practice-figure-dialog button{{padding:10px 14px;border:1px solid #b9d3f0;background:#eaf4ff;color:#164f89;border-radius:8px;font-weight:800}}
 .practice-figure-dialog .pf-image{{overflow:auto;max-height:72dvh;text-align:center;touch-action:pan-x pan-y}}
 .practice-figure-dialog .pf-image>img,.practice-figure-dialog .pf-image>svg{{max-width:none!important;width:100%;height:auto;transform-origin:top left}}
}}
@media(min-width:1025px){{.practice-figure-dialog{{display:none!important}}}}
</style>
<div class="practice-mini-stats" role="group" aria-label="Thời gian và thành tích">
<span>⏱ <b id="practiceElapsed" class="practice-time">00:00</b></span>
<button type="button" id="practiceRecordBtn">🏆 Kỷ lục</button>
</div>
<dialog class="practice-record-dialog" id="practiceRecordDialog"><h3>🏆 Thành tích của tôi</h3>
<p id="practiceRecordInfo">Chưa có lần hoàn thành trên thiết bị này.</p>
<button type="button" id="practiceRecordClose">Đóng</button></dialog>
<script>(function(){{
 const stats=document.querySelector('.practice-mini-stats');
 const header=document.querySelector('.vip-practice-wrap .quiztop');
 if(stats&&header)header.insertAdjacentElement('afterend',stats);
 const began=Date.now()-({elapsed}*1000);
 const key={json.dumps(record_name)};
 function fmt(s){{const x=Math.max(0,Math.floor(s));return String(Math.floor(x/60)).padStart(2,'0')+':'+String(x%60).padStart(2,'0')}}
 function refresh(){{const el=document.getElementById('practiceElapsed');if(el)el.textContent=fmt((Date.now()-began)/1000)}}
 refresh();const tick=setInterval(refresh,1000);
 const btn=document.getElementById('practiceRecordBtn'),dlg=document.getElementById('practiceRecordDialog');
 const close=document.getElementById('practiceRecordClose');
 btn.onclick=async()=>{{let r={{}};try{{r=JSON.parse(localStorage.getItem(key)||'{{}}')||{{}}}}catch(e){{}}
 const out=document.getElementById('practiceRecordInfo');
 if(!r.attempts)out.textContent='Chưa có lượt hoàn thành trên thiết bị này.';
 else out.textContent='📱 Trên thiết bị: '+r.attempts+' lượt · Điểm cao nhất '+Number(r.bestScore||0).toFixed(2)+'/10 · Chuỗi đúng '+(r.bestStreak||0)+' · Nhanh nhất '+fmt(r.bestSeconds||0);
 dlg.showModal();
 try{{const resp=await fetch('/member/practice/records',{{credentials:'same-origin',cache:'no-store'}});const data=await resp.json();
 if(data.ok){{const z=data.record;out.textContent='☁️ Đồng bộ tài khoản · '+z.attempts+' lượt · Điểm cao nhất '+Number(z.best_score||0).toFixed(2)+'/10 · Chuỗi đúng '+z.best_streak+' · Nhanh nhất '+(z.fastest_seconds==null?'—':fmt(z.fastest_seconds))+' (cùng số câu và điểm).';}}
 else out.textContent+=' | ☁️ Chưa kết nối máy chủ.';
 }}catch(e){{out.textContent+=' | ☁️ Chưa kết nối máy chủ.';}}
 }};
 close.onclick=()=>dlg.close();
}})();</script>
<dialog class="practice-figure-dialog" id="practiceFigureDialog" aria-label="Phóng to hình minh họa">
<div class="pf-buttons"><strong>🔎 Hình minh họa</strong><div><button type="button" id="pfZoomOut">−</button> <button type="button" id="pfZoomIn">+</button> <button type="button" id="pfClose">✕</button></div></div>
<div class="pf-image" id="pfImage"></div>
</dialog>
<script>
(function(){{
 const dialog=document.getElementById('practiceFigureDialog'),box=document.getElementById('pfImage');
 let zoom=1;
 document.addEventListener('click',e=>{{
  const target=e.target.closest('.vip-practice-wrap .qstem img,.vip-practice-wrap .qfig img,.vip-practice-wrap .tikzfig svg,.vip-practice-wrap .tikz-live svg');
  if(!target||!dialog||window.innerWidth>1024||target.closest('.fig-inline-frame'))return;
  e.preventDefault();box.replaceChildren();zoom=1;
  const fig=target.cloneNode(true);fig.style.width='100%';fig.style.height='auto';box.appendChild(fig);dialog.showModal();
 }});
 function setZoom(step){{zoom=Math.max(.7,Math.min(3,zoom+step));const child=box.firstElementChild;if(child)child.style.width=(zoom*100)+'%'}}
 document.getElementById('pfZoomIn').onclick=()=>setZoom(.25);
 document.getElementById('pfZoomOut').onclick=()=>setZoom(-.25);
 document.getElementById('pfClose').onclick=()=>dialog.close();
 dialog.addEventListener('click',e=>{{if(e.target===dialog)dialog.close()}});
}})();
</script>
"""

    # Correct oversized/clipped TikZ/SVG in the exercise page and offer independent image zoom.
    figure_zoom_assets = """<style id="practice-figure-repair">
.vip-practice-wrap #q .qstem .tikzfig,
.vip-practice-wrap #q .qstem .tikz-live,
.vip-practice-wrap #q .qstem .tikz-row,
.vip-practice-wrap #q .qfig .tikzfig,
.vip-practice-wrap #q .qfig .tikz-live,
.vip-practice-wrap #q .qfig .tikz-row {
 height:auto!important;max-height:none!important;overflow:visible!important;
 max-width:100%!important;box-sizing:border-box!important;
}
.vip-practice-wrap #q .qstem .tikzfig svg,
.vip-practice-wrap #q .qstem .tikz-live svg,
.vip-practice-wrap #q .qfig .tikzfig svg,
.vip-practice-wrap #q .qfig .tikz-live svg,
.vip-practice-wrap #q .qstem img,
.vip-practice-wrap #q .qfig img {
 max-width:100%!important;max-height:min(62vh,680px)!important;
 width:auto!important;height:auto!important;object-fit:contain!important;
}
@media(max-width:1024px){
 .vip-practice-wrap #q .qfig,.vip-practice-wrap #q .tikzfig,.vip-practice-wrap #q .tikz-live {
  max-height:none!important;overflow:visible!important;
 }
}
</style><link rel="stylesheet" href="/static/practice-workspace.css?v=20261121gameexam2"><script defer src="/static/practice-workspace.js?v=20261121gameexam1"></script><script defer src="/static/figure-zoom.js"></script><script defer src="/static/practice-screen-ink.js"></script>"""
    game_assets=(
        "<script>window.__ldvlGameConfig="+json.dumps({
            "attempt":str(session.get("practice_attempt_id") or ""),
            "deadline":float(session.get("practice_game_deadline") or 0),
        },ensure_ascii=False)+";</script>"
        '<script defer src="/static/game-monitor.js?v=20261121gamefix3"></script>'
        if game_level else ''
    )
    return page('Làm bài',body+mobile_controls+js+extra+figure_zoom_assets+game_assets+"<style>.practice-mini-stats{display:flex;align-items:center;gap:8px;padding:5px 8px;font:700 12px Arial}.practice-mini-stats span,.practice-mini-stats button{background:#f0f6ff;border:1px solid #c4d9ee;border-radius:8px;padding:6px 9px;color:#204e80;font:700 12px Arial}.practice-record-dialog{border:1px solid #c2d7ee;border-radius:14px;padding:16px;max-width:92vw}.practice-record-done{margin:14px 0;padding:14px;border:1px solid #bfdbed;border-radius:12px;background:#f3faff}</style>")

_RESHUFFLE_JOBS = {}
_RESHUFFLE_LOCK = threading.Lock()


def _reshuffle_who(m):
    return str((m or {}).get('username') or (m or {}).get('name') or '')


def _reshuffle_put(job, **fields):
    with _RESHUFFLE_LOCK:
        rec = dict(_RESHUFFLE_JOBS.get(job) or {})
        rec.update(fields)
        rec['ts'] = time.time()
        _RESHUFFLE_JOBS[job] = rec
        now = rec['ts']
        for key, val in list(_RESHUFFLE_JOBS.items()):
            if now - float(val.get('ts') or now) > 900:
                _RESHUFFLE_JOBS.pop(key, None)


def _reshuffle_payload(src, fi, keys, code, token, pub_path, pub_pos, requirements=''):
    from admin_rewrite import live_number_variant
    from live_present import publish_number_variant

    got, err = live_number_variant(src, fi, keys, requirements=requirements)
    if not got:
        return None, err or 'Chưa đổi được số.'
    orig = got['orig']
    kind = str(got.get('kind') or 'TL')
    payload = {
        'kind': kind,
        'id': orig.get('id') or '',
        'cau': orig.get('cau') or '',
        'nguon': 'Đã đổi số — cùng câu, đáp án tính lại',
        'text': html_question(got.get('stem') or '', src),
        'solution': html_question(got.get('solution') or '', src),
        'dang': orig.get('dang') or '',
        'level': orig.get('level') or '',
        'src': src,
        'file_idx': fi,
        'line': int(orig.get('line') or 0),
        'develop_html': '',
        'reshuffle': True,
    }
    opts = got.get('options') or []
    if kind == 'TN':
        payload['options'] = [{'text': html_question(o.get('text') or '', src), 'correct': bool(o.get('correct'))} for o in opts]
    elif kind == 'DS':
        payload['statements'] = [{'text': html_question(o.get('text') or '', src), 'correct': bool(o.get('correct'))} for o in opts]
    elif kind == 'TLN':
        payload['answer'] = got.get('answer') or ''
    if code and token and pub_path:
        publish_number_variant(code, token, payload, pub_path, pub_pos)
    return payload, ''


def _reshuffle_work(job, src, fi, keys, code, token, pub_path, pub_pos, requirements=''):
    try:
        with app.app_context():
            payload, err = _reshuffle_payload(src, fi, keys, code, token, pub_path, pub_pos, requirements)
        if not payload:
            _reshuffle_put(job, state='error', error=err or 'Chưa đổi được số.', q=None)
            return
        _reshuffle_put(job, state='done', error='', q=payload)
    except Exception as exc:
        _reshuffle_put(job, state='error', error=str(exc)[:240] or 'Chưa đổi được số.', q=None)


@app.route('/api/practice/reshuffle', methods=['GET', 'POST'])
def practice_reshuffle():
    """Đổi số câu đang làm hoặc đang chiếu. Trả về ngay, tính đáp án ở nền để Render không cắt kết nối."""
    if session.get('practice_game_level') and session.get('practice_game_status')=='active':
        return jsonify(ok=False,error='Game thi không cho đổi đề khi đang làm.'),403
    m = member_current()
    if not m:
        return jsonify(ok=False, error='Hãy đăng nhập.'), 401
    if request.method == 'GET':
        job = str(request.args.get('job') or '').strip()
        with _RESHUFFLE_LOCK:
            rec = dict(_RESHUFFLE_JOBS.get(job) or {})
        if not rec or rec.get('who') != _reshuffle_who(m):
            return jsonify(ok=False, error='Không thấy lượt đổi số này.'), 404
        state = str(rec.get('state') or 'run')
        if state == 'run':
            return jsonify(ok=True, state='run', job=job)
        if state == 'done' and rec.get('q'):
            return jsonify(ok=True, state='done', job=job, q=rec.get('q'))
        return jsonify(ok=False, state='error', error=rec.get('error') or 'Chưa đổi được số.')
    if not (can_practice(m, str(session.get('practice_path') or '') or None) or has_full_bank_access(m)):
        return jsonify(ok=False, error='Cần VIP để đổi số luyện tập.'), 403
    data = request.get_json(silent=True) or {}
    src = str(data.get('src') or '').replace('\\', '/').strip()
    try:
        fi = int(data.get('file_idx'))
    except (TypeError, ValueError):
        return jsonify(ok=False, error='Thiếu câu.'), 400
    if not src.startswith('ngan-hang/'):
        return jsonify(ok=False, error='File không hợp lệ.'), 400
    from student_gemini import _keys_from_payload
    from live_present import room_matches_question

    keys = _keys_from_payload(data)
    if GEMINI_KEY and GEMINI_KEY not in keys:
        keys.append(GEMINI_KEY)
    if not keys:
        return jsonify(ok=False, error='Chưa có key Gemini. Nạp key ở mục Gemini, hoặc đặt GEMINI_API_KEY trên máy chủ.'), 400
    code = str(data.get('code') or session.get('present_code') or '')
    token = str(data.get('token') or session.get('present_token') or '')
    pub_path = ''
    pub_pos = 0
    allowed = False
    path = str(session.get('practice_path') or '')
    ids = list(session.get('practice_ids') or [])
    try:
        pos = int(data.get('pos') if data.get('pos') is not None else session.get('practice_pos') or 0)
    except (TypeError, ValueError):
        pos = 0
    if path and ids and 0 <= pos < len(ids):
        try:
            qs = {q['idx']: q for q in parse_lesson_questions(path)}
        except Exception:
            qs = {}
        q0 = qs.get(ids[pos]) if qs else None
        if q0:
            try:
                qfi = int(q0.get('file_idx') if q0.get('file_idx') is not None else q0.get('idx') or 0)
            except (TypeError, ValueError):
                qfi = -1
            if str(q0.get('src') or '') == src and qfi == fi:
                allowed = True
                pub_path, pub_pos = path, pos
    room_hit = room_matches_question(code, token, src, fi) if code and token and has_full_bank_access(m) else None
    if room_hit:
        allowed = True
        pub_path, pub_pos = room_hit['path'], room_hit['pos']
    if has_full_bank_access(m):
        allowed = True
    if not allowed:
        return jsonify(ok=False, error='Chỉ đổi số câu đang làm hoặc câu đang chiếu.'), 403
    job = secrets.token_hex(8)
    _reshuffle_put(job, state='run', who=_reshuffle_who(m), error='', q=None)
    threading.Thread(
        target=_reshuffle_work,
        args=(job, src, fi, keys, code, token, pub_path, pub_pos, str(data.get('requirements') or '')[:1600]),
        daemon=True,
    ).start()
    return jsonify(ok=True, job=job, state='run')


@app.post('/member/answer')
def answer():
    m=member_current();
    if not m:return jsonify(ok=False),401
    if not can_practice(m, str(session.get('practice_path') or '') or None):
        return jsonify(ok=False,error='Cần VIP để làm bài'),403
    if session.get('practice_game_level'):
        from exam_game import guard
        why=guard(session)
        if why:return jsonify(ok=False,ended=True,error=why),409
    d=request.get_json(silent=True) or {}
    ids=list(session.get('practice_ids') or [])
    pos=int(session.get('practice_pos') or 0)
    if not ids or not 0<=pos<len(ids):
        return jsonify(ok=False,error='Không tìm thấy câu hỏi đang làm.'),409
    done=list(session.get('practice_done') or [])
    completed={}
    for item in done:
        try: number=int(item.get('question') or 0)
        except (ValueError,TypeError,AttributeError): continue
        if 1<=number<=len(ids): completed[number]=item
    if pos+1 in completed:
        return jsonify(ok=False,error='Câu này đã được ghi nhận. Chọn Làm lại để làm lại câu.'),409
    ok=bool(d.get('ok'))
    if session.get('practice_game_level'):
        # Grade the game on the server; never trust the student's submitted ok flag.
        from exam_game import game_question_map
        actual=game_question_map(session).get(ids[pos])
        if not actual:
            return jsonify(ok=False,error='Không tìm thấy câu hỏi trong bộ đề game.'),409
        student=str(d.get('student') or '').strip()
        kind=str(actual.get('kind') or '')
        if kind=='TN':
            correct_options=[chr(65+i) for i,opt in enumerate(actual.get('options') or []) if opt.get('correct')]
            ok=(student in correct_options and len(correct_options)==1)
        elif kind=='DS':
            statements=actual.get('statements') or []
            expected=''.join('Đ' if st.get('correct') else 'S' for st in statements)
            ok=(len(expected)>0 and student==expected)
        elif kind=='TLN':
            ok=answer_equal(student,actual.get('answer') or '')
        else:
            return jsonify(ok=False,error='Loại câu không thuộc cấu trúc game.'),409
    st=int(session.get('practice_streak') or 0)
    st=st+1 if ok else 0
    best=max(int(session.get('practice_best') or 0),st)
    praise=''
    right=sum(1 for item in completed.values() if item.get('ok'))+(1 if ok else 0)
    if ok:
        if st==3:praise='🎉 Đúng 3 câu liên tiếp! Rất tốt!'
        elif st==5:praise='👏 Đúng 5 câu liên tiếp! Tuyệt vời!'
        elif st==10:praise='🏆 Đúng 10 câu liên tiếp! Xuất sắc!'
    entry={'question':pos+1,'ok':ok,'student':str(d.get('student') or ''),'kind':str(d.get('kind') or ''),'dang':str(d.get('dang') or '')}
    done.append(entry)
    completed[pos+1]=entry
    nxt=next((j for j in range(len(ids)) if j+1 not in completed),len(ids))
    finished=(nxt>=len(ids))
    session.update(practice_streak=st,practice_best=best,practice_right=right,practice_pos=nxt,practice_done=done)
    if finished and session.get('practice_game_level'):
        session['practice_game_status']='done'
    return jsonify(ok=True,praise=praise,streak=st,right=right,answered_ok=ok,complete=finished,answered=len(completed),total=len(ids))

@app.post('/api/gemini/review')
def gemini_review():
    m=member_current()
    if not m:return jsonify(ok=False,error='Chưa đăng nhập'),401
    if not can_practice(m, str(session.get('practice_path') or '') or None):
        return jsonify(ok=False,error='Cần VIP để dùng Gemini phản biện'),403
    d=request.get_json(silent=True) or {}
    key=str(d.get('api_key') or '').strip() or GEMINI_KEY
    if not key:return jsonify(ok=False,error='Chưa có key Gemini. Vào mục 🤖 Gemini để nạp key.'),400
    prompt=("Bạn là giáo viên Toán/Vật lý THPT. Phản biện đúng MỘT câu học sinh vừa làm. Trình bày bằng tiếng Việt: câu hỏi, học sinh trả lời gì, đúng/sai, lỗi cụ thể, lời giải đúng từng bước, và kết luận ngắn. Giữ nguyên công thức LaTeX trong $...$.\n\n"+json.dumps(d,ensure_ascii=False))
    url='https://generativelanguage.googleapis.com/v1beta/models/'+urllib.parse.quote(GEMINI_MODEL,safe='')+':generateContent?key='+urllib.parse.quote(key,safe='')
    try:
        req=urllib.request.Request(url,data=json.dumps({'contents':[{'parts':[{'text':prompt}]}]}).encode(),headers={'Content-Type':'application/json'})
        with urllib.request.urlopen(req,timeout=40) as r:x=json.loads(r.read().decode())
        return jsonify(ok=True,text=x['candidates'][0]['content']['parts'][0]['text'])
    except Exception as e:return jsonify(ok=False,error=str(e)),500

@app.route('/admin/login',methods=['GET','POST'])
def admin_login():
    if can_manage_bank():
        return redirect('/admin/members')
    return redirect('/member/login')

def list_bank_tex():
    items=[];seen=set()
    for x in index_data().get('lessons',[]) or []:
        if not isinstance(x,dict):continue
        p=str(x.get('path') or '').replace('\\','/')
        if not p.startswith('ngan-hang/') or not p.lower().endswith('.tex') or p in seen:continue
        seen.add(p);items.append(x)
    bank=ROOT/'ngan-hang'
    if bank.is_dir():
        for f in sorted(bank.rglob('*.tex')):
            rel=str(f.relative_to(ROOT)).replace('\\','/')
            if rel in seen:continue
            seen.add(rel);items.append({'path':rel,'Mon':'','Lop':'','Chuong':'','BaiHoc':f.parent.name,'De':f.name})
    items.sort(key=lambda z:str(z.get('path') or ''))
    return items

@app.get('/admin')
def admin_home():
    if not admin_current():return redirect('/admin/login')
    gh=github_folder_url('ngan-hang')
    tok='✅ Có GITHUB_TOKEN — có thể commit TEX từ trang này.' if TOKEN else '⚠️ Chưa có GITHUB_TOKEN trên Render. Vẫn mở/sửa được trên GitHub.com; commit từ web sẽ lỗi cho đến khi gắn token.'
    flash=request.args.get('ok') or ''; err=request.args.get('err') or ''
    notice_extra=("<div class='success'>"+html.escape(flash)+"</div>" if flash else "")+("<div class='err'>"+html.escape(err)+"</div>" if err else "")
    lrows=[]
    for x in list_bank_tex():
        p=str(x.get('path') or '')
        qp=urllib.parse.quote(p,safe='')
        title=str(x.get('BaiHoc') or x.get('De') or Path(p).name)
        lrows.append(
            "<tr><td>"+html.escape(str(x.get('Mon') or ''))+"</td><td>"+html.escape(str(x.get('Lop') or ''))+"</td>"
            "<td>"+html.escape(str(x.get('Chuong') or ''))+"</td><td>"+html.escape(title)+"</td>"
            "<td><code>"+html.escape(p)+"</code></td><td style='white-space:nowrap'>"
            "<a class='btn primary' href='/admin/edit?path="+qp+"'>✏️ Sửa</a> "
            "<a class='btn' href='/admin/dups?path="+qp+"'>🧹 Lọc trùng</a> "
            "<details class='bank-more'><summary>⋯ Thêm</summary><div class='bank-more-links'>"
            "<a class='btn' href='"+html.escape(github_web_edit_url(p),quote=True)+"' target='_blank' rel='noopener'>🐙 Sửa trên GitHub</a> "
            "<a class='btn' href='"+html.escape(github_blob_url(p),quote=True)+"' target='_blank' rel='noopener'>👁 Xem</a> "
            "<form method='post' action='/admin/bank/delete' style='display:inline' onsubmit=\"return confirm('Xóa vĩnh viễn file này trên GitHub?')\">"
            "<input type='hidden' name='path' value='"+html.escape(p,quote=True)+"'>"
            "<button class='btn red' type='submit'>🗑 Xóa</button></form>"
            "</div></details></td></tr>"
        )
    body=(
        "<div class='wrap'><div class='panel'><div class='head'>📂 ADMIN · Ngân hàng <code>ngan-hang</code></div><div class='body'>"
        "<details class='bank-help'><summary>ℹ️ Hướng dẫn sửa và lưu file TEX</summary><div class='notice'><b>Sửa TEX trên GitHub:</b> mở file → tab Edit → sửa → bấm nút xanh <b>Commit changes...</b> → Confirm. "
        "Phải đăng nhập GitHub đúng tài khoản <b>pythonminh</b> (chủ repo). Chỉ mở Edit mà không Commit thì chưa lưu.<br>"
        +html.escape(tok)+" Sau khi Commit, app trên Render đọc bản GitHub ngay (Ctrl+F5), không cần đợi deploy.</div></details>"
        +notice_extra+
        "<p style='margin:12px 0;display:flex;gap:8px;flex-wrap:wrap'>"
        "<a class='btn primary' href='"+html.escape(gh,quote=True)+"' target='_blank' rel='noopener'>🐙 Mở thư mục ngan-hang trên GitHub</a>"
        "<a class='btn' href='https://github.com/"+html.escape(REPO)+"' target='_blank' rel='noopener'>📦 Repo</a>"
        "<a class='btn' href='/admin/members'>👥 Thành viên</a>"
        "<a class='btn' href='/admin/ly-thuyet'>📖 Lý thuyết / dạng mẫu</a>"
        "<a class='btn' href='/member'>📚 Mục lục học viên</a>"
        "</p>"
        "<details class='bank-create'><summary>➕ Tạo bài mới (file de.tex)</summary>"
        "<form method='post' action='/admin/bank/add' class='addbank'>"
        "<div class='field'><label>Môn</label><input name='mon' required placeholder='Toán hoặc Vật lý'></div>"
        "<div class='field'><label>Lớp</label><select name='lop'><option>10</option><option>11</option><option>12</option></select></div>"
        "<div class='field'><label>Chương</label><input name='chuong' required placeholder='Chương I. ...'></div>"
        "<div class='field'><label>Bài</label><input name='bai' required placeholder='Bài 1. ...'></div>"
        "<button class='btn green' type='submit'>➕ Thêm bài</button></form></details>"
        "<div class='bank-list-head'><h3>📚 Danh sách file TEX ("+str(len(lrows))+")</h3><input id='bankSearch' type='search' aria-label='Tìm file' placeholder='🔎 Tìm môn, lớp, chương, bài...' autocomplete='off'></div><div id='bankCount' class='muted'></div>"
        "<div class='bankwrap'><table class='selectgrid'><thead><tr><th>Môn</th><th>Lớp</th><th>Chương</th><th>Bài</th><th>Đường dẫn</th><th>Sửa</th></tr></thead><tbody>"
        +(''.join(lrows) or "<tr><td colspan='6' class='muted'>Chưa thấy file .tex trong ngan-hang.</td></tr>")
        +"</tbody></table></div>"+"<style id='bank-admin-clean'>\n.bank-help,.bank-create{margin:9px 0;border:1px solid #d7e2ee;border-radius:10px;background:#fff;overflow:visible}\n.bank-help>summary,.bank-create>summary{cursor:pointer;list-style:none;padding:12px 14px;font-weight:750;color:#174675}\n.bank-help>summary::-webkit-details-marker,.bank-create>summary::-webkit-details-marker{display:none}\n.bank-help .notice{margin:0 9px 9px}.bank-create .addbank{margin:0 9px 9px}\n.bank-list-head{display:flex;gap:12px;justify-content:space-between;align-items:center;margin:16px 0 7px;flex-wrap:wrap}\n.bank-list-head h3{margin:0}.bank-list-head input{flex:1 1 240px;max-width:440px;min-height:42px;border-radius:10px;border:1px solid #b7c9dc;padding:8px 12px;font:16px/1.3 inherit}\n.bankwrap{max-height:none!important;border-radius:12px!important}\n.bankwrap .selectgrid{width:100%;table-layout:auto}\n.bankwrap .selectgrid th{position:sticky;top:0;background:#e9f1fb;z-index:1}\n.bankwrap .selectgrid td{vertical-align:middle;padding:9px 10px}\n.bankwrap .selectgrid td:nth-child(5) code{display:block;max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11px}\n.bankwrap .selectgrid td:nth-child(6){white-space:normal!important;min-width:155px}\n.bank-more{display:inline-block;position:relative;vertical-align:middle}\n.bank-more summary{cursor:pointer;display:inline-flex;align-items:center;justify-content:center;border:1px solid #bfd2e6;border-radius:8px;min-height:36px;padding:6px 10px;background:#f2f7fd;color:#174675;font-weight:700;list-style:none}\n.bank-more summary::-webkit-details-marker{display:none}\n.bank-more-links{display:flex;flex-wrap:wrap;gap:6px;padding:7px;background:white;border:1px solid #cbd8e6;border-radius:10px;box-shadow:0 4px 12px #0001;margin-top:5px}\n.bank-more-links form{display:inline-flex!important}\n.bank-more-links .btn{white-space:nowrap}\n.bankwrap tr[hidden]{display:none!important}\n#bankCount{font-size:12px;margin-bottom:7px}\n@media(max-width:760px){\n .bankwrap{border:none!important;overflow:visible!important}\n .bankwrap .selectgrid,.bankwrap tbody{display:block;width:100%}\n .bankwrap thead{display:none}\n .bankwrap tr{display:grid;grid-template-columns:1fr 1fr;gap:4px 8px;margin:8px 0;padding:11px;border:1px solid #d7e2ee;border-radius:12px;background:#fff;box-shadow:0 2px 6px #14304c0b}\n .bankwrap .selectgrid td{display:block;border:0!important;padding:1px 0!important;min-width:0!important;font-size:12px;overflow-wrap:anywhere}\n .bankwrap td:nth-child(1):before{content:'Môn: ';color:#64748b}\n .bankwrap td:nth-child(2):before{content:'Lớp: ';color:#64748b}\n .bankwrap td:nth-child(3){grid-column:1/-1;color:#64748b}\n .bankwrap td:nth-child(4){grid-column:1/-1;font-size:15px;font-weight:800;color:#133e6e}\n .bankwrap td:nth-child(5){grid-column:1/-1}\n .bankwrap td:nth-child(5) code{max-width:100%;font-size:10px}\n .bankwrap td:nth-child(6){grid-column:1/-1;padding-top:7px!important;display:flex;flex-wrap:wrap;gap:6px;align-items:flex-start}\n .bankwrap td:nth-child(6)>a.btn{min-height:40px;display:inline-flex;align-items:center}\n .bank-more summary{min-height:40px}\n .bank-more-links{display:flex;flex-direction:column}\n .bank-more-links .btn{width:100%;text-align:center}\n .bank-list-head input{max-width:none;width:100%}\n .bank-create .addbank{display:grid;grid-template-columns:1fr 1fr}\n .bank-create .addbank .field{min-width:0}\n .bank-create .addbank .field:nth-child(n+3){grid-column:1/-1}\n .bank-create .addbank button{grid-column:1/-1;min-height:44px}\n}\n</style>"+"<script id='bank-admin-filter'>(function(){\nconst q=document.getElementById('bankSearch'),table=document.querySelector('.bankwrap tbody'),counter=document.getElementById('bankCount');\nif(!q||!table)return;\nconst rows=[...table.querySelectorAll('tr')];let limit=50;\nconst more=document.createElement('button');more.type='button';more.className='btn';more.textContent='Xem thêm 50 file';more.style.margin='10px 0';table.closest('.bankwrap').after(more);\nfunction update(){const term=q.value.trim().toLocaleLowerCase('vi');let matched=0,shown=0;rows.forEach(r=>{const ok=r.textContent.toLocaleLowerCase('vi').includes(term);if(ok)matched++;r.hidden=!ok||shown>=limit;if(ok&&shown<limit)shown++;});counter.textContent='Đang hiển thị '+shown+' / '+matched+' file phù hợp';more.hidden=shown>=matched;}\nq.addEventListener('input',()=>{limit=50;update()});more.addEventListener('click',()=>{limit+=50;update()});update();\ndocument.addEventListener('click',e=>{document.querySelectorAll('details.bank-more[open]').forEach(d=>{if(!d.contains(e.target))d.open=false})});\n})();</script>"+"</div></div></div>"
    )
    return page('ADMIN · ngan-hang',body)

@app.post('/admin/bank/add')
def admin_bank_add():
    if not admin_current():return redirect('/admin/login')
    try:
        mon=request.form.get('mon',''); lop=request.form.get('lop',''); chuong=request.form.get('chuong',''); bai=request.form.get('bai','')
        p=bank_new_tex_path(mon,lop,chuong,bai)
        text=(
            f"% Môn: {mon.strip()}\n% Lớp: {str(lop).strip()}\n% Chương: {chuong.strip()}\n% Bài: {bai.strip()}\n% Số câu: 0\n"
            "% App đọc file này trực tiếp — sửa rồi Commit trên GitHub\n"
            "% Ghi nguồn từng câu: \\nguon{SGK} hoặc \\nguon{Bài 1.2 SBT VL 12 KNTT} trong \\begin{ex}...\\end{ex}\n\n"
        )
        _, local=_safe_repo_file(p)
        if local.is_file() or any(str(x.get('path'))==p for x in list_bank_tex()):
            raise ValueError('Bài này đã có: '+p)
        local.parent.mkdir(parents=True, exist_ok=True)
        local.write_text(text, encoding='utf-8')
        if TOKEN:
            github_put_text(p, text, 'ADMIN thêm bài '+p)
        index_upsert_lesson(p, _bank_seg(mon), str(lop).strip(), _bank_seg(chuong), _bank_seg(bai))
        return redirect('/admin?ok='+urllib.parse.quote('Đã thêm '+p))
    except Exception as e:
        return redirect('/admin?err='+urllib.parse.quote(str(e)))

@app.post('/admin/bank/delete')
def admin_bank_delete():
    if not admin_current():return redirect('/admin/login')
    try:
        p=str(request.form.get('path') or '').replace('\\','/')
        _, local=_safe_repo_file(p)
        if TOKEN:
            try: github_delete_path(p, 'ADMIN xóa bài '+p)
            except Exception:
                pass
        try:
            if local.is_file(): local.unlink()
        except Exception:
            pass
        index_remove_lesson(p)
        return redirect('/admin?ok='+urllib.parse.quote('Đã xóa '+p))
    except Exception as e:
        return redirect('/admin?err='+urllib.parse.quote(str(e)))

def _dup_after(p, next_url, key, msg):
    nxt=str(next_url or '')
    if nxt.startswith('/member/dang?'):
        sep='&' if '?' in nxt else '?'
        return redirect(nxt+sep+key+'='+urllib.parse.quote(msg))
    return redirect('/admin/dups?path='+urllib.parse.quote(p,safe='')+'&'+key+'='+urllib.parse.quote(msg))

@app.route('/admin/dups', methods=['GET','POST'])
def admin_dups():
    if not can_manage_bank():return redirect('/admin/login')
    p=str(request.values.get('path') or '').replace('\\','/')
    nxt=str(request.values.get('next') or '')
    try:
        qs=parse_lesson_questions(p)
        if not qs:
            sha,tex=read_tex(p, need_sha=True); qs=parse_questions(tex)
            for q in qs:
                q['src']=p; q['file_idx']=int(q.get('idx') or 0)
        else:
            sha=''
    except Exception as e:return page('Lỗi',f"<div class='wrap'><div class='panel'><div class='body err'>{html.escape(str(e))}</div></div></div>")
    groups=find_duplicate_groups(qs)
    extra_keys=set()
    for g in groups:
        extras=set(g.get('extras') or [])
        for q in g.get('members') or []:
            if q.get('idx') not in extras:
                continue
            src=str(q.get('src') or p).replace('\\','/')
            try: fi=int(q.get('file_idx') if q.get('file_idx') is not None else q.get('idx') or 0)
            except (TypeError, ValueError):
                continue
            extra_keys.add((src, fi))
    if request.method=='POST':
        if request.form.get('confirm')!='yes':
            return _dup_after(p, nxt, 'err', 'Phải xác nhận trước khi xóa trùng.')
        drops_by={}
        for raw in request.form.getlist('drop'):
            raw=str(raw or '').strip()
            src, fi = p, None
            if '||' in raw:
                src, _, idx_s = raw.replace('\\','/').rpartition('||')
                try: fi=int(idx_s)
                except Exception: continue
            else:
                try: fi=int(raw)
                except Exception: continue
                src=p
            src=src.replace('\\','/')
            if (src, fi) not in extra_keys:
                continue
            drops_by.setdefault(src, []).append(fi)
        if not drops_by:
            return _dup_after(p, nxt, 'err', 'Chưa chọn câu trùng để xóa.')
        selected_keys={(src,fi) for src,idxs in drops_by.items() for fi in set(idxs)}
        for g in groups:
            protected=set()
            for q in g.get('members') or []:
                src=str(q.get('src') or p).replace(chr(92),'/')
                fi=int(q.get('file_idx') if q.get('file_idx') is not None else q.get('idx') or 0)
                protected.add((src,fi))
            if protected and protected.issubset(selected_keys):
                return _dup_after(p,nxt,'err','Mỗi nhóm phải giữ ít nhất một câu. Hãy bỏ tick một bản cần giữ.')
        if len(selected_keys)>=len(qs):
            return _dup_after(p,nxt,'err','Không thể xóa hết câu trong bài.')
        if not github_token():
            return _dup_after(p,nxt,'err','Thiếu GitHub token: đã dừng, không xóa tạm trên Render.')
        total=0
        plans=[]
        try:
            # Preflight every original TEX before writing anything. GitHub
            # returns content and blob SHA from one consistent revision.
            question_by={(str(q.get('src') or p).replace(chr(92),'/'),
                          int(q.get('file_idx') if q.get('file_idx') is not None else q.get('idx') or 0)):q
                         for q in qs}
            for src, idxs in drops_by.items():
                idxs=sorted(set(idxs))
                info=gh_api('contents/'+urllib.parse.quote(src,safe='/')+'?ref='+urllib.parse.quote(BRANCH))
                fsha=str(info.get('sha') or '')
                if not fsha or not info.get('content'):
                    raise ValueError('Không đọc được phiên bản GitHub hiện tại: '+src)
                tex=base64.b64decode(str(info['content']).replace('\n','')).decode('utf-8')
                existing=parse_questions(tex)
                for fi in idxs:
                    earlier=question_by.get((src,fi))
                    if not earlier or fi<0 or fi>=len(existing):
                        raise ValueError('Vị trí câu đã thay đổi, cần quét lại: '+src)
                    if question_dup_keys(earlier)[1]!=question_dup_keys(existing[fi])[1]:
                        raise ValueError('Câu trong GitHub vừa thay đổi; hãy tải lại màn hình soát trùng trước khi xóa: '+src)
                new=tex_without_questions(tex,idxs)
                if len(parse_questions(new))!=len(existing)-len(idxs):
                    raise ValueError('Số câu sau xóa không khớp, thao tác đã dừng: '+src)
                plans.append((src,fsha,new,len(idxs)))
            for src,fsha,new,count in plans:
                github_put_text(src,new,'ADMIN lọc trùng: xóa '+str(count)+' câu sau khi đối chiếu trong '+src,fsha)
                total+=count
                local=_safe_repo_file(src)[1]
                try:
                    local.parent.mkdir(parents=True, exist_ok=True)
                    local.write_text(new,encoding='utf-8')
                except OSError:
                    pass
            try:
                from dang_routes import _STATS_CACHE, _QID_CACHE
                _STATS_CACHE.clear();_QID_CACHE.clear()
            except Exception:
                pass
            return _dup_after(p,nxt,'ok','Đã xóa '+str(total)+' bản trùng. Đã giữ câu đại diện và lưu các phiên bản trước trong lịch sử GitHub.')
        except Exception as e:
            return _dup_after(p,nxt,'err','Đã xóa '+str(total)+' câu trước khi gặp lỗi. '+str(e))
    flash=request.args.get('ok') or ''; err=request.args.get('err') or ''
    blocks=[]; marked=set()
    safe_n=len({(str(q.get('src') or p), int(q.get('file_idx') if q.get('file_idx') is not None else q.get('idx') or 0))
                for g in groups if g.get('type')=='dao' for q in g['members'] if q.get('idx') in set(g.get('extras') or [])})
    extra_n=len(extra_keys)
    review_n=max(0,extra_n-safe_n)
    for gi,g in enumerate(groups,1):
        category='dao' if g.get('type')=='dao' else 'cungde'
        rows=[]
        for q in g['members']:
            keep=q['idx']==g['keep']
            src=str(q.get('src') or p).replace(chr(92),'/')
            try: fi=int(q.get('file_idx') if q.get('file_idx') is not None else q.get('idx') or 0)
            except (TypeError,ValueError): fi=int(q.get('idx') or 0)
            key=src+'||'+str(fi)
            if keep:
                chk="<span class='tag' style='background:#dcfce7;color:#166534'>✔ GIỮ bản tốt</span>"
            elif key in marked:
                chk="<small>Đã liệt kê trong nhóm trước</small>"
            else:
                marked.add(key)
                selected=' checked' if category=='dao' else ''
                chk=("<label><input type='checkbox' name='drop' data-cat='"+category+
                     "' value='"+html.escape(key,quote=True)+"'"+selected+"> Xóa bản này</label>")
            fn=html.escape(src.rsplit('/',1)[-1])
            desc=html.escape(str(q.get('text') or '')[:260])
            sid=html.escape(str(q.get('id') or '—'))
            kind=html.escape(str(q.get('kind') or ''))
            level=html.escape(str(q.get('level') or ''))
            explen=len(str(q.get('solution') or '').strip())
            answer=html.escape(str(q.get('answer') or '')[:60])
            rows.append(
                "<tr><td>"+chk+"</td><td>"+str(q.get('stt') or '')+"</td><td><code>"+sid+"</code></td>"
                "<td>"+kind+"</td><td>"+fn+" · dòng "+str(q.get('line') or '')+"</td>"
                "<td>"+desc+"<div class='muted' style='font-size:12px;margin-top:5px'>"
                "Mức "+level+" · Lời giải "+str(explen)+" ký tự"
                +(" · Đáp án: "+answer if answer else "")+"</div></td></tr>"
            )
        blocks.append(
            "<details class='dup-group review' data-type='"+category+"'"+(" open" if gi<=3 else "")+">"
            "<summary style='cursor:pointer;font-weight:800'>Nhóm "+str(gi)+" · "+
            html.escape(g['title'])+" · "+str(len(g['members']))+" câu</summary>"
            "<div style='overflow-x:auto'><table class='selectgrid' style='margin-top:8px'>"
            "<tr><th>Chọn</th><th>STT</th><th>ID</th><th>Loại</th><th>Vị trí</th><th>Nội dung để đối chiếu</th></tr>"
            +''.join(rows)+"</table></div></details>"
        )
    form_open=("<form id='dupBatch' method='post' action='/admin/dups' "
               "onsubmit='return window.bulkDupConfirm()'>") if extra_n else "<div>"
    form_close=(
        "<input type='hidden' name='path' value='"+html.escape(p,quote=True)+"'>"
        +(f"<input type='hidden' name='next' value='{html.escape(nxt,quote=True)}'>" if nxt else "")
        +"<p><label class='dup-confirm'><input type='checkbox' name='confirm' value='yes' required> "
        "Tôi đã đối chiếu và xác nhận xóa những câu được chọn; luôn giữ ít nhất một bản tốt.</label></p>"
        "<button class='btn red' type='submit'>🗑 Xóa hàng loạt (<span id='dupCountButton'>"+str(safe_n)+
        "</span>) câu đã chọn</button></form>"
        ) if extra_n else "</div>"
    toolbar=(
        "<div class='dup-batch-tools'>"
        "<label>Tìm ID, nội dung <input id='dupFind' type='search' placeholder='Tìm câu hoặc nhóm'></label>"
        "<label>Hiện nhóm <select id='dupFilter'>"
        "<option value='all'>Tất cả</option><option value='dao'>Trùng đúng đề + đáp án</option>"
        "<option value='cungde'>Cùng đề / khác đáp án</option></select></label>"
        "<button type='button' class='btn primary' id='dupSelectSafe'>☑ Chọn trùng chắc chắn</button>"
        "<button type='button' class='btn' id='dupSelectNone'>☐ Bỏ chọn hết</button>"
        "<button type='button' class='btn' id='dupOpenAll'>Mở tất cả nhóm</button>"
        "<span class='muted'>Đang tick <b id='dupCount'>"+str(safe_n)+"</b> / "+str(extra_n)+" câu</span>"
        "</div>"
        ) if extra_n else ""
    enhancement=r"""
<style>
.dup-batch-tools{display:flex;gap:9px;align-items:center;flex-wrap:wrap;padding:12px;margin:10px 0 14px;background:#eff6ff;border:1px solid #bfd8f8;border-radius:12px}
.dup-batch-tools label{display:flex;gap:6px;align-items:center;font-size:13px;font-weight:750}
.dup-batch-tools input,.dup-batch-tools select{border:1px solid #abc2dd;border-radius:8px;padding:8px;min-height:38px;min-width:145px;background:white}
.dup-group{border:1px solid #d7e4f1;border-radius:12px;margin:10px 0;padding:9px;background:white}
.dup-group summary{padding:7px;color:#173f71}
.dup-group[data-type="cungde"]{border-left:4px solid #f59e0b}
.dup-group[data-type="dao"]{border-left:4px solid #22c55e}
.dup-group[hidden]{display:none!important}
.dup-group td{vertical-align:top}
.dup-confirm{display:inline-flex;align-items:center;gap:7px;margin-top:10px;font-weight:650}
@media(max-width:640px){.dup-batch-tools{align-items:stretch}.dup-batch-tools label{width:100%}.dup-batch-tools input{flex:1;min-width:0}}
</style>
<script>
(function(){
 const form=document.getElementById('dupBatch');
 if(!form)return;
 const checks=Array.from(form.querySelectorAll('input[name="drop"]'));
 const groups=Array.from(form.querySelectorAll('.dup-group'));
 const find=document.getElementById('dupFind'),filter=document.getElementById('dupFilter');
 const selected=document.getElementById('dupCount'),submitCount=document.getElementById('dupCountButton');
 function update(){
   const n=checks.filter(c=>c.checked).length;
   selected.textContent=String(n);submitCount.textContent=String(n);
 }
 function visible(){
   const q=(find.value||'').trim().toLocaleLowerCase();
   for(const g of groups){
     const cat=filter.value,matchCat=(cat==='all'||g.dataset.type===cat);
     const matchText=(!q||(g.textContent||'').toLocaleLowerCase().includes(q));
     g.hidden=!(matchCat&&matchText);
     if(q&&!g.hidden)g.open=true;
   }
 }
 document.getElementById('dupSelectSafe').addEventListener('click',()=>{
   checks.forEach(x=>x.checked=x.dataset.cat==='dao');update();
 });
 document.getElementById('dupSelectNone').addEventListener('click',()=>{
   checks.forEach(x=>x.checked=false);update();
 });
 document.getElementById('dupOpenAll').addEventListener('click',()=>{
   groups.filter(g=>!g.hidden).forEach(g=>g.open=true);
 });
 find.addEventListener('input',visible);filter.addEventListener('change',visible);
 checks.forEach(x=>x.addEventListener('change',update));
 window.bulkDupConfirm=function(){
   const picked=checks.filter(x=>x.checked);
   if(!picked.length){alert('Hãy chọn ít nhất một câu cần xóa.');return false;}
   const risk=picked.filter(x=>x.dataset.cat!=='dao').length;
   const msg='Sẽ xóa '+picked.length+' câu khỏi các file TEX. '+
     (risk?risk+' câu cùng đề/khác đáp án đã được chọn thủ công. ':'')+
     'Mọi phiên bản cũ vẫn có trong lịch sử GitHub. Xác nhận xóa?';
   return confirm(msg);
 };
 update();visible();
})();
</script>
"""
    body=(
        "<div class='wrap'><div class='panel'><div class='head'>🧹 Lọc & xóa câu trùng hàng loạt · trong bài</div><div class='body'>"
        +(f"<div class='success'>{html.escape(flash)}</div>" if flash else "")
        +(f"<div class='err'>{html.escape(err)}</div>" if err else "")
        +"<div class='notice'><b>"+str(len(qs))+" câu</b> · <b>"+str(len(groups))+" nhóm trùng</b> · "
        "<b>"+str(safe_n)+" bản trùng đề + đáp án</b> · <b>"+str(review_n)+" bản cần kiểm tra thủ công</b>."
        "<p style='margin:8px 0 0'>🟢 Trùng hoàn toàn: chỉ các bản cùng công thức, dữ kiện, lựa chọn và đáp án mới được tick sẵn. "
        "🟠 Cùng đề nhưng khác đáp án: không tick sẵn. Câu giống dạng nhưng <b>đổi số</b> phải giữ để luyện tập. "
        "Bản được GIỮ ưu tiên lời giải đầy đủ. Mỗi lần xóa có lịch sử phiên bản GitHub để khôi phục.</p></div>"
        +form_open+toolbar+''.join(blocks or ["<p class='success'>Không phát hiện nhóm trùng chắc chắn.</p>"])+form_close
        +enhancement
        +"<p><a class='btn' href='/admin'>← Ngân hàng</a> <a class='btn' href='/admin/edit?path="+urllib.parse.quote(p,safe='')+"'>✏️ Sửa TEX</a></p>"
        "</div></div></div>"
    )
    return page('Xóa trùng',body)

@app.get('/admin/logout')
def admin_logout():session.clear();return redirect('/member/login')

@app.route('/bank-img/<path:rel>')
def bank_img(rel):
    """Ảnh trong thư mục images/ (hoặc ImagesGPT/) của từng bài."""
    p = 'ngan-hang/' + str(rel or '').replace('\\', '/').lstrip('/')
    if Path(p).suffix.lower() not in IMG_EXTS:
        abort(404)
    try:
        p, local = _safe_repo_file(p)
    except Exception:
        abort(404)
    if not local.is_file():
        try:
            blob = _fetch_bytes_remote(p)
            if blob and len(blob) > 20:
                local.parent.mkdir(parents=True, exist_ok=True)
                local.write_bytes(blob)
        except Exception:
            pass
    if not local.is_file():
        abort(404)
    mime = mimetypes.guess_type(str(local))[0] or 'image/png'
    resp = send_file(local, mimetype=mime, conditional=True)
    resp.headers['Cache-Control'] = 'public, max-age=86400'
    return resp

@app.route('/tikz/<hid>.png')
def tikz_png(hid):
    """Ảnh theo hash: có cache thì trả ngay, chưa có thì vẽ rồi cache vĩnh viễn."""
    hid=str(hid or '')
    if not re.fullmatch(r'[a-f0-9]{40}', hid):
        abort(404)
    png=tikz_png_path(hid)
    if png.is_file() and png.stat().st_size>80:
        resp=send_file(png, mimetype='image/png', conditional=True)
        resp.headers['Cache-Control']='public, max-age=31536000, immutable'
        return resp
    with _TIKZ_LOCKS_GUARD:
        err=_TIKZ_ERR.get(hid)
    if err:
        return Response(tikz_error_svg(err), mimetype='image/svg+xml', headers={'Cache-Control':'no-store'})
    _spawn_tikz(hid)
    return Response('', status=202, headers={'Cache-Control':'no-store', 'X-Tikz-Pending':'1'})


@app.route('/admin/edit', methods=['GET', 'POST'])
def admin_edit():
    if not can_manage_bank():return redirect('/admin/login')
    def _edit_path(raw):
        p=str(raw or '').replace('\\','/').strip().lstrip('/')
        if not p: raise ValueError('Thiếu đường dẫn file .tex')
        if p.lower().endswith('.tex'): return p
        folder=p.rstrip('/')
        for name in ('de.tex','lt.tex','pp.tex'):
            cand=folder+'/'+name
            try:
                _, local=_safe_repo_file(cand)
                if local.is_file(): return cand
            except Exception:
                continue
        return folder+'/de.tex'
    p=request.args.get('path','')
    if request.method=='POST':
        p=request.form.get('path','')
    try:
        p=_edit_path(p)
    except Exception as e:
        return page('Lỗi',f"<div class='wrap'><div class='panel'><div class='body err'>{html.escape(str(e))}</div></div></div>")
    if request.method=='POST':
        new=request.form.get('content','')
        msg=(request.form.get('message') or 'ADMIN cập nhật TEX').strip() or 'ADMIN cập nhật TEX'
        try:
            _, local=_safe_repo_file(p)
            local.parent.mkdir(parents=True, exist_ok=True)
            local.write_text(new, encoding='utf-8')
        except Exception as e:
            return page('Lỗi',f"<div class='wrap'><div class='panel'><div class='body err'>Không ghi được máy: {html.escape(str(e))}</div></div></div>")
        gh_err=''
        if TOKEN:
            try:
                sha=str(request.form.get('sha') or '').strip() or github_file_sha(p)
                github_put_text(p, new, msg, sha=sha or None)
            except Exception as e:
                try:
                    github_put_text(p, new, msg, sha=github_file_sha(p) or None)
                except Exception as e2:
                    gh_err=str(e2 or e)
        try:
            import lythuyet as _lt
            kn=str(p or '').replace('\\','/').rsplit('/',1)[-1].lower()
            if kn in ('lt.tex','pp.tex'):
                _lt.set_status(p, _lt._kind_of_file(p), False)
        except Exception:
            pass
        q='saved=1' if not gh_err else 'saved=1&gher='+urllib.parse.quote(gh_err[:180])
        if not TOKEN:
            q='saved=1&gher='+urllib.parse.quote('Chưa có GITHUB_TOKEN trên Render — đã lưu máy, chưa lên GitHub.')
        back_keep=safe_member_back(request.form.get('back'))
        if back_keep:
            q += '&back='+urllib.parse.quote(back_keep, safe='')
        try:
            line_keep=int(request.form.get('line') or 0)
        except (TypeError, ValueError):
            line_keep=0
        if line_keep>0:
            q += '&line='+str(line_keep)
        return redirect('/admin/edit?path='+urllib.parse.quote(p,safe='')+'&'+q)
    try:sha,txt=read_tex(p, need_sha=True)
    except Exception as e:return page('Lỗi',f"<div class='wrap'><div class='panel'><div class='body err'>{html.escape(str(e))}</div></div></div>")
    saved=request.args.get('saved')=='1';gher=request.args.get('gher') or ''
    try: jump=int(request.args.get('line') or 0)
    except (TypeError, ValueError): jump=0
    if jump<1: jump=0
    notice="<div class='success'>✅ Đã lưu. Sửa tiếp trong ô bên dưới rồi bấm <b>Lưu</b>.</div>" if saved else ''
    if gher: notice += "<div class='err'>"+html.escape(gher)+"</div>"
    if jump: notice += "<div class='notice'>Đang mở <b>dòng "+str(jump)+"</b> trong file (từ thẻ câu ngân hàng).</div>"
    companion_bar=''
    try:
        import lythuyet as _lt
        kn=str(p or '').replace('\\','/').rsplit('/',1)[-1].lower()
        if kn in ('lt.tex','pp.tex'):
            kind=_lt._kind_of_file(p)
            ok=_lt.is_approved(p, kind)
            st='Đã duyệt — học viên thấy' if ok else 'Chưa duyệt — học viên không thấy'
            notice += "<div class='notice'><b>Lý thuyết / dạng mẫu:</b> "+html.escape(st)+". Bấm <b>Lưu</b> sẽ gỡ duyệt; xong thì Duyệt lại.</div>"
            companion_bar=(
                "<form method='post' action='/admin/companion/status' style='display:flex;gap:8px;flex-wrap:wrap;margin:8px 0'>"
                "<input type='hidden' name='path' value='"+html.escape(p,quote=True)+"'>"
                "<input type='hidden' name='kind' value='"+html.escape(kind)+"'>"
                "<input type='hidden' name='next' value='/admin/edit?path="+urllib.parse.quote(p,safe='')+"'>"
                +("<button class='btn green' name='status' value='approved' type='submit'>✅ Duyệt cho học viên</button>" if not ok else "")
                +("<button class='btn red' name='status' value='pending' type='submit'>↩ Gỡ duyệt</button>" if ok else "")
                +"<a class='btn' href='/admin/ly-thuyet'>📋 Danh sách duyệt</a></form>"
                + _lt.companion_ai_panel_html(p, kind)
                + _lt.companion_section_editor_html(p, kind, txt)
            )
        elif kn=='de.tex' or is_bank_question_tex(p):
            companion_bar=_lt.companion_ai_panel_html(p, 'lt')
    except Exception as e:
        companion_bar="<div class='err'>Không mở được sửa từng mục: "+html.escape(str(e)[:240])+"</div>"
    kn=str(p or '').replace('\\','/').rsplit('/',1)[-1].lower()
    back_here=safe_member_back(request.args.get('back'))
    if kn=='lt.tex':
        back_btn="<a class='btn' href='/admin/ly-thuyet'>← Duyệt LT</a>"
    elif kn=='pp.tex':
        back_btn="<a class='btn' href='/admin/ly-thuyet'>← Duyệt dạng mẫu</a>"
    else:
        back_dest=back_here or dang_view_url(p)
        back_btn="<a class='btn' href='"+html.escape(back_dest, quote=True)+"'>← Về đúng bài</a>"
    body=(
        "<div class='wrap'><div class='panel'><div class='head'>✏️ ADMIN · Sửa TEX ngay trên trang này</div><div class='body'>"
        "<div class='meta'><code>"+html.escape(p)+"</code></div>"+notice+companion_bar
        +"<p class='notice'><b>Gõ sửa trong ô đen dưới đây</b> (không cần sang GitHub), rồi bấm <b>💾 Lưu</b>.</p>"
        "<form method='post' class='edittex'>"
        "<input type='hidden' name='path' value='"+html.escape(p,quote=True)+"'>"
        "<input type='hidden' name='sha' value='"+html.escape(sha,quote=True)+"'>"
        "<input type='hidden' name='back' value='"+html.escape(back_here,quote=True)+"'>"
        "<input type='hidden' name='line' value='"+html.escape(str(jump or ''),quote=True)+"'>"
        "<div class='editbar'><input name='message' value='ADMIN cập nhật TEX' style='flex:1;min-width:12rem;padding:9px;border:1px solid #cbd8e6;border-radius:7px'>"
        "<button class='btn green' type='submit'>💾 Lưu</button> "
        + back_btn + "</div>"
        "<label class='muted' style='display:block;margin:8px 0 4px'>Nội dung file</label>"
        "<textarea name='content' class='code' id='texsrc' spellcheck='false' autocomplete='off'>"+html.escape(txt)+"</textarea>"
        "</form>"
        "<p class='muted' style='margin-top:10px'><a href='"+html.escape(github_web_edit_url(p),quote=True)+"' target='_blank' rel='noopener'>Sửa trên github.com</a> · "
        "<a href='"+html.escape(github_blob_url(p),quote=True)+"' target='_blank' rel='noopener'>Xem GitHub</a></p>"
        "</div></div></div>"
        "<style>.editbar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;position:sticky;top:calc(76px + env(safe-area-inset-top,0px));z-index:8;background:#fff;padding:8px 0 10px}"
        ".code{display:block;width:100%;min-height:min(62vh,720px);height:62vh;padding:12px;border:2px solid #145bb0;border-radius:8px;background:#fffef8;font:13px/1.45 Consolas,ui-monospace,monospace;color:#19324d}</style>"
        + ("" if not jump else (
            "<script>(function(){var ta=document.getElementById('texsrc');if(!ta)return;var line="+str(jump)+";"
            "var lines=(ta.value||'').split('\\n');var n=Math.min(Math.max(1,line),Math.max(1,lines.length));"
            "var pos=0;for(var i=0;i<n-1;i++)pos+=lines[i].length+1;"
            "var end=pos+((lines[n-1]||'').length);"
            "try{ta.focus();ta.setSelectionRange(pos,end);}catch(e){}"
            "var cs=getComputedStyle(ta);var lh=parseFloat(cs.lineHeight);if(!lh||lh!==lh)lh=parseFloat(cs.fontSize)*1.45||20;"
            "ta.scrollTop=Math.max(0,(n-4)*lh);})();</script>"
        ))
    )
    return page('Sửa TEX',body)

@app.errorhandler(Exception)
def server_error(exc):
    from werkzeug.exceptions import HTTPException
    if isinstance(exc, HTTPException):
        return exc
    return page('Lỗi máy chủ',f"<div class='wrap'><div class='panel'><div class='body'><div class='err'>{html.escape(str(exc))}</div><p><a class='btn' href='/health'>Kiểm tra /health</a></p></div></div></div>"),500

# Always register chọn câu / làm bài, regardless of gunicorn target.
import dang_routes  # noqa: E402,F401
import exam_paper  # noqa: E402,F401
import lythuyet  # noqa: E402,F401
import student_gemini  # noqa: E402,F401
import admin_classify  # noqa: E402,F401
import admin_slim  # noqa: E402,F401
import admin_rewrite  # noqa: E402,F401
import live_present  # noqa: E402,F401
import practice_race  # noqa: E402,F401
import practice_records  # noqa: E402,F401
import game_levels  # noqa: E402,F401
import exam_game  # noqa: E402,F401
try:
    import membership as _membership  # noqa: F401
    _membership.attach_routes()
    import admin_manager as _admin_manager  # noqa: F401
    import admin_overrides as _admin_overrides  # noqa: F401
    import student_overrides as _student_overrides  # noqa: F401
    import security_patch as _security_patch  # noqa: F401
except Exception:
    pass

import admin_duplicates  # noqa: E402,F401
import navigation_polish  # noqa: E402,F401
import game_bank_stats  # noqa: E402,F401
import chapter_breakdown  # noqa: E402,F401
import bilingual_learning  # noqa: E402,F401

if __name__=='__main__':app.run(host='0.0.0.0',port=int(os.getenv('PORT','5000')))
