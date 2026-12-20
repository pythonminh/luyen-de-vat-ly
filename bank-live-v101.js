/* bank-live-v101.js — Đề vừa tải lên GitHub (nhánh main) hiện ngay trên web, không cần chờ đồng bộ.
   Nạp TRƯỚC bank-app-v59.js. Chặn fetch("bank-manifest.json"): ghép thêm các .tex mới/sửa/xóa
   đọc trực tiếp từ GitHub; chặn fetch("bank-src/<sha>.tex") của tệp mới để đọc từ GitHub.
   Lỗi mạng / hết lượt API -> dùng nguyên danh mục cũ, không ảnh hưởng gì. */
(() => {
  "use strict";
  const REPO = "pythonminh/luyen-de-vat-ly", BRANCH = "main", ROOT = "ngan-hang";
  const TREE_URL = `https://api.github.com/repos/${REPO}/git/trees/${BRANCH}:${ROOT}?recursive=1`;
  const CACHE_KEY = "lhm-live-tree-v101", FRESH_MS = 90 * 1000, TIMEOUT_MS = 5000;
  const IMG = /\.(png|jpe?g|gif|webp|bmp|svg)$/i;
  const TERM = { GK1: "GK1 – Giữa học kì I", HK1: "HK1 – Cuối học kì I", GK2: "GK2 – Giữa học kì II", HK2: "HK2 – Cuối học kì II" };
  const liveSrc = new Map(); // sha -> path
  const origFetch = window.fetch.bind(window);

  const rawUrl = p => `https://raw.githubusercontent.com/${REPO}/${BRANCH}/` + p.split("/").map(encodeURIComponent).join("/");

  function fnv(path) { // giống worker.js
    let h = 2166136261;
    for (let i = 0; i < path.length; i++) h = Math.imul(h ^ path.charCodeAt(i), 16777619);
    return (h >>> 0).toString(16).padStart(8, "0");
  }

  function location(path) { // giống scripts/sync_bank_pages.py
    const s = path.split("/");
    const subject = s.length > 2 ? s[1] : "Khác";
    const grade = s.length > 3 ? s[2].replace(/\s+/g, " ").trim() : "Chưa phân loại";
    if (subject.startsWith("_")) return ["Khác", "Chưa phân loại", "Khác", "Tệp nguồn"];
    if (s.length > 4) {
      const t = /^(GK|HK)\s*([12])$/i.exec(s[3].trim());
      if (t) return [subject, grade, "Đề kiểm tra", TERM[t[1].toUpperCase() + t[2]]];
    }
    return [subject, grade, s.length > 4 ? s[3] : "Khác", s.length > 5 ? s[4] : "Tệp nguồn"];
  }

  async function getTree() {
    let c = null;
    try { c = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch {}
    if (c && Date.now() - c.t < FRESH_MS) return c.tree;
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
    try {
      const r = await origFetch(TREE_URL, {
        signal: ctl.signal, cache: "no-store",
        headers: c?.etag ? { "If-None-Match": c.etag } : {}
      });
      if (r.status === 304 && c) { c.t = Date.now(); save(c); return c.tree; }
      if (!r.ok) return c?.tree || null; // hết lượt API -> dùng bản cũ nếu có
      const d = await r.json();
      if (d.truncated || !Array.isArray(d.tree)) return c?.tree || null;
      const tree = d.tree.filter(x => x.type === "blob" && (/\.tex$/i.test(x.path) || IMG.test(x.path)))
                         .map(x => [ROOT + "/" + x.path, x.sha]);
      save({ t: Date.now(), etag: r.headers.get("ETag"), tree });
      return tree;
    } catch { return c?.tree || null; } finally { clearTimeout(timer); }
  }
  function save(c) { try { localStorage.setItem(CACHE_KEY, JSON.stringify(c)); } catch {} }

  async function merge(m) {
    const tree = await getTree();
    if (!tree || !Array.isArray(m.files)) return m;
    const tex = new Map(tree.filter(([p]) => /\.tex$/i.test(p)));
    if (!tex.size) return m;
    m.archive = Array.isArray(m.archive) ? m.archive : [];
    m.images = m.images || {};
    const byPath = new Map(m.files.map(f => [f.path, f]));
    let n = 0;
    for (const [path, sha] of tex) {
      const old = byPath.get(path);
      if (old && old.sha === sha) continue;
      liveSrc.set(sha, path);
      if (old) {
        if (!m.archive.some(a => a.id === old.id)) m.archive.push({ ...old });
        Object.assign(old, { id: sha.slice(0, 16) + "-" + old.id.slice(-8), sha, live: true });
      } else {
        const [subject, grade, chapter, lesson] = location(path);
        m.files.push({ id: sha.slice(0, 16) + "-" + fnv(path), sha, path, name: path.split("/").pop(),
          subject, grade, chapter, lesson, size: 0, live: true });
      }
      n++;
    }
    const gone = m.files.filter(f => f.path.startsWith(ROOT + "/") && !tex.has(f.path));
    if (gone.length && gone.length <= Math.max(10, m.files.length / 5)) {
      for (const f of gone) if (!m.archive.some(a => a.id === f.id)) m.archive.push(f);
      m.files = m.files.filter(f => !gone.includes(f));
      n += gone.length;
    }
    for (const [path] of tree) if (IMG.test(path) && !m.images[path]) m.images[path] = rawUrl(path);
    if (n) console.info("[bank-live] Đã ghép", n, "thay đổi chưa đồng bộ từ GitHub.");
    return m;
  }

  window.fetch = async function (input, init) {
    const url = typeof input === "string" ? input : input?.url || "";
    if (/(^|\/)bank-manifest\.json(\?|$)/.test(url)) {
      const r = await origFetch(input, init);
      if (!r.ok) return r;
      try {
        const m = await merge(await r.clone().json());
        return new Response(JSON.stringify(m), { status: 200, headers: { "Content-Type": "application/json" } });
      } catch { return r; }
    }
    const src = /(^|\/)bank-src\/([a-f0-9]{40})\.tex(\?|$)/.exec(url);
    if (src && liveSrc.has(src[2])) {
      const path = liveSrc.get(src[2]);
      try {
        const r = await origFetch(`https://api.github.com/repos/${REPO}/git/blobs/${src[2]}`,
          { headers: { Accept: "application/vnd.github.raw" } });
        if (r.ok) return r;
      } catch {}
      return origFetch(rawUrl(path), { cache: "no-store" });
    }
    return origFetch(input, init);
  };
})();
