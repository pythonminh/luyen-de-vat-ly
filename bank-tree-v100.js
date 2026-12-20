/* bank-tree-v100.js — Danh mục ngân hàng gọn: tab Môn, chip Lớp, khu Đề ôn tập GK1/HK1/GK2/HK2, chương → bài.
   Nạp SAU bank-app-v59.js. Ghi đè treeRender() và bọc openFile(); không sửa file gốc. */
"use strict";
(() => {
  const STORE = "lhm-tree-v100";
  const TERMS = [
    ["GK1", "Giữa kì I"], ["HK1", "Cuối kì I"],
    ["GK2", "Giữa kì II"], ["HK2", "Cuối kì II"]
  ];
  const ROLE_ORDER = ["Lý thuyết", "Phương pháp", "Bài tập", "Hình TikZ nguồn", "Mẫu lệnh LaTeX"];
  const ROLE_TAG = { "Lý thuyết": "LT", "Phương pháp": "PP", "Bài tập": "BT", "Hình TikZ nguồn": "Hình", "Mẫu lệnh LaTeX": "Lệnh" };

  let tv = { subject: "", grade: "", term: "" };
  try { Object.assign(tv, JSON.parse(localStorage.getItem(STORE) || "{}")); } catch {}
  const save = () => { try { localStorage.setItem(STORE, JSON.stringify(tv)); } catch {} };
  let lastAdmin = null;

  const isAdmin = () => { try { return !!canEdit(); } catch { return false; } };
  const gradeOf = f => String(f.grade || "").replace(/\s+/g, " ").trim();
  const subjectOf = f => String(f.subject || "Khác").trim();

  function termOf(f) {
    for (const s of f.path.split("/").slice(3, -1)) {
      const m = /^(GK|HK)\s*([12])$/i.exec(s.trim());
      if (m) return m[1].toUpperCase() + m[2];
    }
    if (f.chapter === "Đề kiểm tra") {
      const m = /(GK|HK)\s*([12])/i.exec(f.lesson || "");
      if (m) return m[1].toUpperCase() + m[2];
    }
    return "";
  }

  function examLabel(f) {
    const segs = f.path.split("/");
    const i = segs.findIndex(s => /^(GK|HK)\s*[12]$/i.test(s.trim()));
    const extra = i >= 0 ? segs.slice(i + 1, -1) : [];
    let n = f.name.replace(/\.tex$/i, "");
    n = n.replace(/^deon(\d*)$/i, (_, d) => "Đề ôn" + (d ? " " + d : ""))
         .replace(/^de(\d*)$/i, (_, d) => "Đề" + (d ? " " + d : ""));
    return f.importTitle || [...extra, n].join(" · ");
  }

  function visibleFiles() {
    const admin = isAdmin();
    return manifest.files.filter(f => admin || (subjectOf(f) !== "Khác" && !f.path.split("/").includes("_lenh")));
  }

  function prettyName(t) {
    // "dang-giai-thich-hien-tuong" → "Dạng: giai thich hien tuong"
    return String(t).replace(/(^|\/ )([a-z0-9]+(?:-[a-z0-9]*)+)$/i, (_, pre, slug) => {
      let x = slug.replace(/-+/g, " ").trim();
      x = /^dang /i.test(x) ? "Dạng: " + x.slice(5) : x.charAt(0).toUpperCase() + x.slice(1);
      return pre + x;
    });
  }

  function fileButton(f, label, parent, tag) {
    label = prettyName(label);
    const b = el("button", undefined, parent);
    b.className = "tvFile";
    if (tag) { const t = el("span", tag, b); t.className = "tvTag tvTag" + tag; }
    el("span", label, b).className = "tvName";
    b.title = f.path;
    b.dataset.file = f.id;
    if (active && active.id === f.id) b.classList.add("active");
    b.onclick = () => { setBankDrawer(false); openFile(f); };
    return b;
  }

  function chip(text, count, on, parent, onclick, cls) {
    const b = el("button", undefined, parent);
    b.type = "button";
    b.className = cls + (on ? " on" : "");
    el("span", text, b);
    if (count !== undefined) el("small", String(count), b);
    b.setAttribute("aria-pressed", String(!!on));
    b.onclick = onclick;
    return b;
  }

  function renderSearch(host, term, list) {
    const hits = list.filter(f => [f.path, displayChapter(f), displayLesson(f), f.importTitle || ""]
      .join(" ").toLocaleLowerCase("vi").includes(term));
    const box = el("div", undefined, host); box.className = "tvSearch";
    if (!hits.length) { el("p", "Không có tệp phù hợp.", box).className = "tvEmpty"; return; }
    el("p", hits.length + " kết quả", box).className = "tvHint";
    for (const f of hits.slice(0, 120)) {
      const t = termOf(f);
      const b = fileButton(f, t ? examLabel(f) : displayFile(f), box, t || ROLE_TAG[role(f)]);
      const path = el("small", [subjectOf(f), gradeOf(f), t ? "Đề ôn tập " + t : displayLesson(f)].join(" › "), b);
      path.className = "tvPath";
    }
  }

  function newTreeRender() {
    const host = $("tree");
    host.replaceChildren();
    host.classList.add("tv");
    if (!manifest) return;
    lastAdmin = isAdmin();
    const term = $("treeSearch").value.trim().toLocaleLowerCase("vi");
    const list = visibleFiles();
    if (term) { renderSearch(host, term, list); return; }

    // Môn
    const subjects = [...new Set(list.map(subjectOf))]
      .sort((a, b) => (a === "Khác") - (b === "Khác") || (b === "Vật lý") - (a === "Vật lý") || sorter.compare(a, b));
    if (!subjects.includes(tv.subject)) tv.subject = subjects[0] || "";
    const tabs = el("div", undefined, host); tabs.className = "tvTabs";
    for (const s of subjects)
      chip(s, undefined, s === tv.subject, tabs, () => { tv.subject = s; tv.term = ""; save(); newTreeRender(); }, "tvTab");

    // Lớp
    const inSub = list.filter(f => subjectOf(f) === tv.subject);
    const grades = [...new Set(inSub.map(gradeOf))].sort(sorter.compare);
    if (!grades.includes(tv.grade)) tv.grade = grades.find(g => /12/.test(g)) || grades[0] || "";
    const gbox = el("div", undefined, host); gbox.className = "tvGrades";
    for (const g of grades)
      chip(g, undefined, g === tv.grade, gbox,
        () => { tv.grade = g; tv.term = ""; save(); newTreeRender(); }, "tvGrade")
        .title = inSub.filter(f => gradeOf(f) === g).length + " tệp";

    const inGrade = inSub.filter(f => gradeOf(f) === tv.grade);
    const exams = inGrade.filter(termOf), lessons = inGrade.filter(f => !termOf(f));

    // Đề ôn tập
    const ex = el("section", undefined, host); ex.className = "tvExam";
    el("h3", "Đề ôn tập", ex);
    const grid = el("div", undefined, ex); grid.className = "tvTerms";
    for (const [code, name] of TERMS) {
      const n = exams.filter(f => termOf(f) === code).length;
      const b = chip(code, undefined, tv.term === code, grid, () => {
        tv.term = tv.term === code ? "" : code; save(); newTreeRender();
      }, "tvTerm" + (n ? "" : " empty"));
      el("em", n ? n + " đề" : "chưa có", b);
      b.title = name;
      b.disabled = !n;
    }
    if (tv.term) {
      const files = exams.filter(f => termOf(f) === tv.term).sort((a, b) => sorter.compare(a.path, b.path));
      const lb = el("div", undefined, ex); lb.className = "tvTermList";
      for (const f of files) fileButton(f, examLabel(f), lb);
    }

    // Theo chương
    el("h3", "Theo chương", host).className = "tvHead";
    const chapters = new Map();
    for (const f of lessons) {
      const c = displayChapter(f), l = displayLesson(f);
      if (!chapters.has(c)) chapters.set(c, new Map());
      const m = chapters.get(c);
      if (!m.has(l)) m.set(l, []);
      m.get(l).push(f);
    }
    if (!chapters.size) el("p", "Chưa có bài.", host).className = "tvEmpty";
    for (const [c, ls] of [...chapters].sort((a, b) => sorter.compare(a[0], b[0]))) {
      const d = el("details", undefined, host); d.className = "tvChapter";
      const s = el("summary", undefined, d);
      el("span", c.replace(/^Chương\s+/i, "Ch. "), s).title = c;
      el("small", String([...ls.values()].reduce((n, x) => n + x.length, 0)), s);
      for (const [l, fs] of [...ls].sort((a, b) => sorter.compare(a[0], b[0]))) {
        const ld = el("details", undefined, d); ld.className = "tvLesson";
        const ls2 = el("summary", undefined, ld);
        el("span", l, ls2);
        el("small", String(fs.length), ls2);
        const row = el("div", undefined, ld); row.className = "tvFiles";
        fs.sort((a, b) => (ROLE_ORDER.indexOf(role(a)) - ROLE_ORDER.indexOf(role(b))) || sorter.compare(displayFile(a), displayFile(b)));
        for (const f of fs) fileButton(f, displayFile(f), row, ROLE_TAG[role(f)]);
      }
    }
  }

  function revealActive(id) {
    const b = [...$("tree").querySelectorAll("button[data-file]")].find(x => x.dataset.file === id);
    for (let n = b?.parentElement; n && n.id !== "tree"; n = n.parentElement) if (n.tagName === "DETAILS") n.open = true;
  }

  // Ghi đè
  treeRender = newTreeRender;
  $("treeSearch").oninput = newTreeRender;
  $("treeSearch").placeholder = "Tìm bài, chương, đề…";

  const origOpen = openFile;
  openFile = async function (f) {
    if (f && manifest && !$("treeSearch").value.trim()) {
      const t = termOf(f);
      const want = { subject: subjectOf(f), grade: gradeOf(f), term: t || tv.term };
      if (want.subject !== tv.subject || want.grade !== tv.grade || (t && t !== tv.term)) {
        Object.assign(tv, want); save(); newTreeRender();
      }
      revealActive(f.id);
    }
    return origOpen.apply(this, arguments);
  };

  if (typeof refreshAdminUI === "function") {
    const origAdmin = refreshAdminUI;
    refreshAdminUI = function () {
      const r = origAdmin.apply(this, arguments);
      if (manifest && lastAdmin !== null && lastAdmin !== isAdmin()) newTreeRender();
      return r;
    };
  }

  if (manifest) newTreeRender();
})();
