import { GitHub } from "./github.js";
import { Store } from "./store.js";
import { parseNote, titleOf, FOLDER } from "./notes-format.js";
import { buildModel, suggest } from "./suggest.js";

const TYPES = ["kayeda", "rela", "tukada", "peshkar", "chakradar", "gat", "gat-rela", "other"];
const TYPE_LABEL = { kayeda: "Kayeda", rela: "Rela", tukada: "Tukada", peshkar: "Peshkar / Uthan", chakradar: "Chakradar", gat: "Gat", "gat-rela": "Gat-rela", other: "Other" };
const TAALS = ["Teentaal", "Jhaptaal", "Ektaal", "Rupak", "Dadra", "Keherwa", "Dhamar", "Pancham Sawari", "Chaar Taal ki Sawari", "Other"];
const GHARANAS = ["Ajrara", "Benares", "Delhi", "Farrukhabad", "Lucknow", "Punjab"];
const COMPOSERS = ["Abid Hussain Khan", "Ahmed Jan Thirakwa", "Amir Hussain Khan", "Anindo Chatterjee", "Gami Khan", "Gyan Prakash Ghosh", "Habibuddin Khan", "Latif Khan", "Rashid Khan", "Shankar Ghosh"];
const KINDS = ["main", "palta", "tihai"];
const KLABEL = { main: "Main", palta: "Palta", tihai: "Tihai" };

const $app = document.getElementById("app");
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ICON = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  fwd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>',
  more: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
};

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.classList.add("show");
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 2600);
}

// ---------------- settings + device storage ----------------
const CFG_KEY = "tabla-notes-config";
function loadCfg() { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || null; } catch { return null; } }
function saveCfg(c) { localStorage.setItem(CFG_KEY, JSON.stringify(c)); }
const DEFAULT_REPO = "swmittal/tabla-notes-data";

function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("tabla-notes", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
function persistFor(key) {
  return {
    async load() { const db = await idb(); return new Promise(res => { const q = db.transaction("kv").objectStore("kv").get(key); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); },
    async save(v) { const db = await idb(); return new Promise((res, rej) => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").put(v, key); t.oncomplete = res; t.onerror = () => rej(t.error); }); },
    async clear() { const db = await idb(); return new Promise(res => { const t = db.transaction("kv", "readwrite"); t.objectStore("kv").delete(key); t.oncomplete = res; }); },
  };
}

let store = null, gh = null, cfg = loadCfg();
function deviceName() {
  const ua = navigator.userAgent;
  return /iPhone/.test(ua) ? "iPhone" : /iPad/.test(ua) ? "iPad" : /Mac/.test(ua) ? "Mac" : "browser";
}
async function connect() {
  const [owner, repo] = cfg.repo.split("/");
  gh = new GitHub({ owner, repo, branch: cfg.branch || "main", token: cfg.token, api: cfg.api || "https://api.github.com" });
  store = new Store({ gh, persist: persistFor(`state:${cfg.repo}`), device: deviceName() });
  store.on(() => {
    renderStatus();
    if (route().name !== "edit") return scheduleRender();
    // the open composition changed underneath us (sync from the other device): show the new text
    if (ed && !ed.saving && store.files[ed.path]?.text !== ed.lastWritten) {
      const t = store.files[ed.path]?.text;
      if (t == null) return scheduleRender();
      ed.c = parseNote(t); ed.lastWritten = t; drawEditor(); toast("Updated from your other device");
    }
  });
  await store.init();
  store.sync();
  setInterval(() => { if (document.visibilityState === "visible") store.sync(); }, 30000);
  document.addEventListener("visibilitychange", () => store.sync());   // upload when leaving, refresh when back
  window.addEventListener("online", () => store.sync());
}

// ---------------- routing ----------------
function route() {
  const h = decodeURIComponent(location.hash.slice(1) || "/");
  const [p, qs] = h.split("?");
  const q = new URLSearchParams(qs || "");
  const seg = p.split("/").filter(Boolean);
  if (!seg.length) return { name: "home" };
  if (seg[0] === "cat") return { name: "list", key: "cat:" + seg[1] };
  if (["cleanup", "conflicts", "trash", "loose", "settings"].includes(seg[0])) return { name: seg[0] === "settings" ? "settings" : seg[0] === "trash" || seg[0] === "loose" ? "files" : "list", key: seg[0] };
  if (seg[0] === "c") return { name: "edit", path: seg.slice(1).join("/"), list: q.get("list") || "" };
  if (seg[0] === "raw") return { name: "raw", path: seg.slice(1).join("/") };
  if (seg[0] === "search") return { name: "list", key: "search:" + (q.get("q") || "") };
  return { name: "home" };
}
const go = h => { location.hash = h; };
const enc = p => p.split("/").map(encodeURIComponent).join("/");
window.addEventListener("hashchange", () => { leaveEditor(); render(); });

let renderQueued = false;
function scheduleRender() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); } }

// ---------------- status pill ----------------
function statusInfo() {
  if (!store) return { cls: "", text: "" };
  const n = store.unsyncedCount(), s = store.status;
  if (s.phase === "loading") return { cls: "warn", text: `Loading ${s.progress || ""}` };
  if (s.phase === "syncing") return { cls: "", text: "Saving…" };
  if (s.phase === "offline") return { cls: "warn", text: n ? `Offline · ${n} on device` : "Offline" };
  if (s.phase === "error") return { cls: "err", text: "Sync problem" };
  if (n) return { cls: "warn", text: `${n} waiting` };
  return { cls: "ok", text: "✓ Saved" };
}
function renderStatus() {
  const el = document.getElementById("status"); if (!el) return;
  const i = statusInfo(); el.className = "pill " + i.cls; el.textContent = i.text;
  if (store?.newConflicts.length) { toast("Edited on two devices: both versions kept, see Conflicts"); store.newConflicts = []; }
}
function statusPill() { const i = statusInfo(); return `<button class="pill ${i.cls}" id="status" style="border:1px solid var(--line)">${esc(i.text)}</button>`; }
document.addEventListener("click", e => {
  if (e.target.id === "status" && store) {
    const s = store.status;
    if (s.phase === "error") sheet("Sync problem", `<p>${esc(s.error)}</p><p class="muted small">Your edits are safe on this device and will upload once this is fixed. Check the access key in Settings.</p>`);
    else { store.sync(); toast(store.unsyncedCount() ? "Uploading…" : "Up to date with GitHub"); }
  }
});

// ---------------- lists ----------------
function listFor(key) {
  const all = store.compositions();
  if (key.startsWith("cat:")) { const t = key.slice(4); return { title: TYPE_LABEL[t] || t, items: all.filter(c => c.folderType === t), newType: t }; }
  if (key === "cleanup") return { title: "Needs cleanup", items: all.filter(c => c.extra.trim()), hint: "Compositions that still have extra words to sort out." };
  if (key === "conflicts") return { title: "Conflicts", items: all.filter(c => c.conflict), hint: "Saved because the same composition was edited on two devices. Merge what you want into the original, then move the copy to Trash." };
  if (key.startsWith("search:")) {
    const q = key.slice(7).toLowerCase().trim();
    return { title: `“${key.slice(7)}”`, items: q ? all.filter(c => [c.notes, c.gharana, c.composer, c.type, c.taal, c.extra, ...c.parts.map(p => p.text)].some(s => s.toLowerCase().includes(q))) : [] };
  }
  return { title: "", items: [] };
}

function rowHTML(c, n, listKey) {
  const t = titleOf(c), isBols = !c.notes.trim();
  const sub = [c.taal, c.gharana, c.composer].filter(Boolean).join(" · ");
  const cnt = k => c.parts.filter(p => p.kind === k).length;
  const tags = KINDS.map(k => cnt(k) ? `<span class="tag-${k}">${KLABEL[k][0]}${cnt(k)}</span>` : "").join("");
  return `<a class="row" href="#/c/${enc(c.path)}?list=${encodeURIComponent(listKey)}">
    ${n ? `<span class="n">${n}</span>` : ""}
    <div class="main"><div class="t ${isBols ? "bols" : ""}">${esc(t)}</div>${sub ? `<div class="s">${esc(sub)}</div>` : ""}</div>
    <div class="tags">${tags}${c.extra.trim() ? '<span class="dot" title="extra words"></span>' : ""}${c.conflict ? '<span class="dot red" title="conflict copy"></span>' : ""}</div>
  </a>`;
}

function topbar({ left = "", title = "", right = "" }) {
  return `<div class="bar"><div class="side">${left}</div><h1>${esc(title)}</h1><div class="side r">${right}</div></div>`;
}
const backBtn = (href, label = "Back") => `<a class="iconbtn" href="${href}">${ICON.back}<span>${esc(label)}</span></a>`;

function renderHome() {
  const all = store.compositions();
  const cleanup = all.filter(c => c.extra.trim()).length, conflicts = all.filter(c => c.conflict).length;
  const trash = store.trash().length, loose = store.looseNotes().length;
  const cats = TYPES.filter(t => t !== "gat-rela" || all.some(c => c.folderType === t));
  $app.innerHTML = topbar({ left: statusPill(), title: "Tabla Notes", right: `<a class="iconbtn" href="#/settings" aria-label="Settings">${ICON.gear}</a>` }) + `
  <main>
    <form id="sf"><input class="search" id="q" type="search" placeholder="Search bols, notes, gharana, composer" autocomplete="off"></form>
    <div class="group">
      ${conflicts ? `<a class="row" href="#/conflicts"><div class="main">Conflicts</div><span class="badge red">${conflicts}</span><span class="chev">›</span></a>` : ""}
      <a class="row" href="#/cleanup"><div class="main">Needs cleanup</div><span class="badge ${cleanup ? "" : "zero"}">${cleanup}</span><span class="chev">›</span></a>
    </div>
    <div class="group-title">Categories</div>
    <div class="group">
      ${cats.map(t => `<a class="row" href="#/cat/${t}"><div class="main">${TYPE_LABEL[t]}</div><span class="count">${all.filter(c => c.folderType === t).length}</span><span class="chev">›</span></a>`).join("")}
    </div>
    <div class="group">
      <a class="row" href="#/loose"><div class="main">Loose notes</div><span class="count">${loose}</span><span class="chev">›</span></a>
      <a class="row" href="#/trash"><div class="main">Trash</div><span class="count">${trash}</span><span class="chev">›</span></a>
    </div>
    <p class="muted small" style="text-align:center">${all.length} compositions</p>
  </main>
  <button class="fab" id="fab" aria-label="New composition">+</button>`;
  document.getElementById("sf").onsubmit = e => { e.preventDefault(); const v = document.getElementById("q").value.trim(); if (v) go(`#/search?q=${encodeURIComponent(v)}`); };
  document.getElementById("fab").onclick = () => chooseType(t => { const p = store.newComposition(t); go(`#/c/${enc(p)}?list=${encodeURIComponent("cat:" + t)}`); });
}

function chooseType(cb) {
  sheet("New composition", `<div class="group">${TYPES.map(t => `<button class="row" style="width:100%;border:0;background:none;text-align:left" data-t="${t}"><div class="main">${TYPE_LABEL[t]}</div><span class="chev">›</span></button>`).join("")}</div>`,
    el => el.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { closeSheet(); cb(b.dataset.t); }));
}

function renderList(key) {
  const L = listFor(key);
  $app.innerHTML = topbar({ left: backBtn("#/", "Home"), title: L.title, right: L.newType ? `<button class="iconbtn" id="add" style="font-size:26px">+</button>` : statusPill() }) + `
  <main>
    ${L.hint ? `<p class="muted small" style="margin:0 4px 10px">${esc(L.hint)}</p>` : ""}
    ${L.items.length ? `<div class="group">${L.items.map((c, i) => rowHTML(c, i + 1, key)).join("")}</div>` : `<div class="empty">${key === "cleanup" ? "All clean ✓" : key === "conflicts" ? "No conflicts ✓" : "Nothing here yet."}</div>`}
  </main>`;
  const add = document.getElementById("add");
  if (add) add.onclick = () => { const p = store.newComposition(L.newType); go(`#/c/${enc(p)}?list=${encodeURIComponent(key)}`); };
}

function renderFiles(key) {
  const paths = key === "trash" ? store.trash() : store.looseNotes();
  const title = key === "trash" ? "Trash" : "Loose notes";
  $app.innerHTML = topbar({ left: backBtn("#/", "Home"), title, right: statusPill() }) + `
  <main>
    <p class="muted small" style="margin:0 4px 10px">${key === "trash" ? "Deleted compositions are kept here. Open one to restore it." : "Notes outside the categories (e.g. lines from the Google Doc that weren't in any composition)."}</p>
    ${paths.length ? `<div class="group">${paths.map(p => {
      const text = store.files[p].text, c = key === "trash" ? parseNote(text) : null;
      return `<a class="row" href="#/raw/${enc(p)}"><div class="main"><div class="t">${esc(c ? titleOf(c) : p.replace(/\.md$/, ""))}</div><div class="s">${esc(key === "trash" ? p.replace(/^Trash\//, "").split("/")[0] : text.split("\n").length + " lines")}</div></div><span class="chev">›</span></a>`;
    }).join("")}</div>` : `<div class="empty">Empty</div>`}
  </main>`;
}

function renderRaw(path) {
  const f = store.files[path];
  if (!f || f.text === null) { go("#/"); return; }
  const inTrash = path.startsWith("Trash/");
  $app.innerHTML = topbar({ left: backBtn(inTrash ? "#/trash" : "#/loose"), title: path.split("/").pop().replace(/\.md$/, ""), right: statusPill() }) + `
  <main>
    ${inTrash ? `<div class="card"><p style="margin:0 0 10px">In Trash. Restoring puts it back in <b>${esc(path.split("/")[1])}</b>.</p><button class="btn" id="restore">Restore</button></div>` : ""}
    <textarea class="inp raw" id="raw" ${inTrash ? "readonly" : ""}>${esc(f.text)}</textarea>
  </main>`;
  const raw = document.getElementById("raw");
  if (!inTrash) raw.oninput = () => store.updateRaw(path, raw.value);
  const r = document.getElementById("restore");
  if (r) r.onclick = () => { const p = store.restoreFromTrash(path); toast("Restored"); go(`#/c/${enc(p)}`); };
}

// ---------------- bol suggestions (bar above the keyboard) ----------------
let sugModel = null, sugKey = "";
function model() {
  const key = (store.state?.head || "") + ":" + Object.keys(store.files).length;
  if (!sugModel || key !== sugKey) { sugModel = buildModel(store.compositions()); sugKey = key; }
  return sugModel;
}
function sugBar() {
  let bar = document.getElementById("sugbar");
  if (!bar) {
    bar = document.createElement("div"); bar.id = "sugbar"; bar.className = "sugbar"; bar.hidden = true;
    bar.addEventListener("pointerdown", e => e.preventDefault());       // keep the keyboard up
    bar.addEventListener("mousedown", e => e.preventDefault());
    document.body.appendChild(bar);
    const place = () => { const v = window.visualViewport; bar.style.bottom = v ? Math.max(0, window.innerHeight - v.height - v.offsetTop) + "px" : "0px"; };
    window.visualViewport?.addEventListener("resize", place); window.visualViewport?.addEventListener("scroll", place);
    bar.place = place;
  }
  return bar;
}
function updateSuggest(ta) {
  const bar = sugBar();
  if (!ed || document.activeElement !== ta || ta.selectionStart !== ta.selectionEnd) { bar.hidden = true; return; }
  const pos = ta.selectionStart, v = ta.value;
  const lineStart = v.lastIndexOf("\n", pos - 1) + 1, lineEnd = (v.indexOf("\n", pos) + 1 || v.length + 1) - 1;
  const i = +ta.dataset.part;
  const own = ed.c.parts.map((p, j) => j === i ? v.slice(0, lineStart) + v.slice(lineEnd) : p.text).join("\n");
  const list = suggest(model(), { before: v.slice(lineStart, pos), own, cat: ed.c.type });
  bar.replaceChildren(...list.map(sg => {
    const b = document.createElement("button");
    b.className = sg.phrase ? "phrase" : ""; b.textContent = sg.label;
    b.onclick = () => {
      const at = ta.selectionStart, ins = v[at] === " " ? sg.insert.trimEnd() : sg.insert;
      ta.setRangeText(ins, at - sg.replace, at, "end");
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    };
    return b;
  }));
  bar.hidden = !list.length; bar.place();
}
function wireSuggest(ta) {
  const up = () => updateSuggest(ta);
  ta.addEventListener("focus", up); ta.addEventListener("input", up);
  ta.addEventListener("keyup", up); ta.addEventListener("click", up);
  ta.addEventListener("blur", () => setTimeout(() => { if (!document.activeElement?.dataset?.part) sugBar().hidden = true; }, 50));
}

// ---------------- editor ----------------
let ed = null;     // {path, c, siblings, listKey}

function leaveEditor() {
  const r = route();
  if (ed && (r.name !== "edit" || r.path !== ed.path)) {
    store.renameIfPlaceholder(ed.path);     // "072 New kayeda" -> "072 <first bols>"
    ed = null;
  }
}

function renderEditor(r) {
  const f = store.files[r.path];
  if (!f || f.text === null) {
    $app.innerHTML = topbar({ left: backBtn("#/", "Home"), title: "" }) + `<main><div class="empty">This composition was moved or deleted.</div></main>`;
    return;
  }
  if (!ed || ed.path !== r.path) {
    const L = r.list ? listFor(r.list) : { items: [] };
    let siblings = L.items.map(c => c.path);
    if (ed && ed.listKey === r.list && ed.siblings.includes(r.path)) siblings = ed.siblings;   // keep order while stepping
    ed = { path: r.path, c: parseNote(f.text), siblings, listKey: r.list, lastWritten: f.text };
  }
  drawEditor();
}

function save() {
  ed.saving = true;                       // our own write: the change listener must not redraw
  let np;
  try { np = store.updateComposition(ed.path, ed.c); } finally { ed.saving = false; }
  ed.lastWritten = store.files[np].text;
  if (np !== ed.path) {                         // type changed -> file moved to another folder
    ed.siblings = ed.siblings.map(p => p === ed.path ? np : p);
    ed.path = np;
    history.replaceState(null, "", `#/c/${enc(np)}?list=${encodeURIComponent(ed.listKey)}`);
  }
}

function drawEditor(focusKey) {
  const c = ed.c, pos = ed.siblings.indexOf(ed.path);
  const listHref = ed.listKey ? (ed.listKey.startsWith("cat:") ? `#/cat/${ed.listKey.slice(4)}` : ed.listKey.startsWith("search:") ? `#/search?q=${encodeURIComponent(ed.listKey.slice(7))}` : `#/${ed.listKey}`) : "#/";
  const listName = ed.listKey ? listFor(ed.listKey).title : "Home";
  const counts = {}, nums = c.parts.map(p => (counts[p.kind] = (counts[p.kind] || 0) + 1));
  const total = k => c.parts.filter(p => p.kind === k).length;
  const conflict = /\(conflict [^)]*\)\.md$/.test(ed.path);
  const known = (key, std) => [...new Set([...std, ...store.compositions().map(x => x[key]).filter(Boolean)])].sort();

  $app.innerHTML = topbar({
    left: backBtn(listHref, listName.length > 12 ? "Back" : listName),
    title: TYPE_LABEL[c.type] || c.type,
    right: `${statusPill()}<div class="menu-wrap"><button class="iconbtn" id="more" aria-label="More">${ICON.more}</button></div>`,
  }) + `
  <main>
    ${conflict ? `<div class="banner"><b>Conflict copy.</b> This version was saved because the same composition was also edited on another device. Copy what you need into the original, then move this one to Trash.</div>` : ""}
    <div class="card">
      <div class="fields">
        <div class="field"><label>Type</label><select class="inp" data-f="type">${TYPES.map(t => `<option value="${t}" ${t === c.type ? "selected" : ""}>${TYPE_LABEL[t]}</option>`).join("")}${TYPES.includes(c.type) ? "" : `<option selected>${esc(c.type)}</option>`}</select></div>
        <div class="field"><label>Taal</label><select class="inp" data-f="taal">${TAALS.map(t => `<option ${t === c.taal ? "selected" : ""}>${t}</option>`).join("")}${TAALS.includes(c.taal) ? "" : `<option selected>${esc(c.taal)}</option>`}</select></div>
        <div class="field"><label>Gharana</label><input class="inp" data-f="gharana" list="dl-g" value="${esc(c.gharana)}" placeholder="—" autocapitalize="words"></div>
        <div class="field"><label>Composer</label><input class="inp" data-f="composer" list="dl-c" value="${esc(c.composer)}" placeholder="—" autocapitalize="words"></div>
        <div class="field full"><label>Title / notes</label><textarea class="inp" data-f="notes" rows="1" placeholder="Optional">${esc(c.notes)}</textarea></div>
      </div>
      <datalist id="dl-g">${known("gharana", GHARANAS).map(v => `<option value="${esc(v)}">`).join("")}</datalist>
      <datalist id="dl-c">${known("composer", COMPOSERS).map(v => `<option value="${esc(v)}">`).join("")}</datalist>
    </div>

    ${c.parts.map((p, i) => `
      <div class="part ${p.kind}" data-i="${i}">
        <div class="part-head">
          <select class="kindsel" data-kind="${i}" aria-label="Section type">${KINDS.map(k => `<option value="${k}" ${k === p.kind ? "selected" : ""}>${KLABEL[k]}</option>`).join("")}</select>
          ${p.kind === "palta" || total(p.kind) > 1 ? `<span class="num">${nums[i]}</span>` : ""}
          <span class="sp"></span>
          <div class="menu-wrap"><button class="iconbtn" data-pmenu="${i}" aria-label="Section options">${ICON.more}</button></div>
        </div>
        <textarea data-part="${i}" rows="1" placeholder="Bols…" autocapitalize="off" autocorrect="off" spellcheck="false">${esc(p.text)}</textarea>
      </div>`).join("")}

    <div class="adds">
      <button class="addbtn palta" data-add="palta">+ Palta</button>
      <button class="addbtn tihai" data-add="tihai">+ Tihai</button>
      <button class="addbtn main" data-add="main">+ Main</button>
    </div>

    ${c.extra.trim() || focusKey === "extra" ? `
    <div class="extra">
      <h3>Extra words <small>not in any section yet</small></h3>
      <textarea data-f="extra" rows="1" autocapitalize="off" autocorrect="off" spellcheck="false">${esc(c.extra)}</textarea>
      <div class="chips">
        <button class="chip" data-x="notes">→ Notes</button>
        ${KINDS.map(k => `<button class="chip ${k}" data-x="${k}">→ ${KLABEL[k]}</button>`).join("")}
        <button class="chip danger" data-x="clear">Delete</button>
      </div>
    </div>` : ""}
    ${c.source ? `<p class="muted small" style="margin:6px 4px">From ${esc(c.source)}</p>` : ""}
  </main>
  ${ed.siblings.length > 1 && pos >= 0 ? `
  <div class="stepper">
    <button class="iconbtn" id="prev" ${pos <= 0 ? "disabled" : ""}>${ICON.back} Prev</button>
    <span class="pos">${pos + 1} of ${ed.siblings.length}</span>
    <button class="iconbtn" id="next" ${pos >= ed.siblings.length - 1 ? "disabled" : ""}>Next ${ICON.fwd}</button>
  </div>` : ""}`;

  const grow = t => { t.style.height = "auto"; t.style.height = t.scrollHeight + "px"; };
  $app.querySelectorAll("textarea").forEach(t => { grow(t); t.addEventListener("input", () => grow(t)); });

  $app.querySelectorAll("[data-f]").forEach(el => {
    const k = el.dataset.f;
    el.addEventListener(el.tagName === "SELECT" ? "change" : "input", () => {
      c[k] = el.value; save();
      if (k === "type") drawEditor();
      if (k === "extra" && !c.extra.trim()) { /* keep box while typing */ }
    });
  });
  $app.querySelectorAll("[data-part]").forEach(el => el.addEventListener("input", () => { c.parts[+el.dataset.part].text = el.value; save(); }));
  $app.querySelectorAll("[data-part]").forEach(wireSuggest);
  $app.querySelectorAll("[data-kind]").forEach(el => el.addEventListener("change", () => { c.parts[+el.dataset.kind].kind = el.value; save(); drawEditor(); }));
  $app.querySelectorAll("[data-add]").forEach(b => b.onclick = () => {
    const kind = b.dataset.add, part = { kind, text: "" };
    let at = c.parts.length;
    if (kind === "palta") { const lastNonTihai = c.parts.map(p => p.kind !== "tihai").lastIndexOf(true); at = lastNonTihai + 1; }
    c.parts.splice(at, 0, part); save(); drawEditor("part:" + at);
  });
  $app.querySelectorAll("[data-x]").forEach(b => b.onclick = () => {
    const x = b.dataset.x, text = c.extra.trim();
    if (x === "clear") { if (!confirm("Delete these extra words?")) return; c.extra = ""; }
    else if (x === "notes") { c.notes = c.notes.trim() ? c.notes.trim() + "\n" + text : text; c.extra = ""; }
    else { c.parts.push({ kind: x, text }); c.extra = ""; }
    save(); drawEditor(); toast(x === "clear" ? "Deleted (still in history)" : "Moved");
  });
  $app.querySelectorAll("[data-pmenu]").forEach(b => b.onclick = e => {
    e.stopPropagation();
    const i = +b.dataset.pmenu;
    popMenu(b.parentElement, [
      { label: "Move up", disabled: i === 0, fn: () => { [c.parts[i - 1], c.parts[i]] = [c.parts[i], c.parts[i - 1]]; save(); drawEditor(); } },
      { label: "Move down", disabled: i === c.parts.length - 1, fn: () => { [c.parts[i + 1], c.parts[i]] = [c.parts[i], c.parts[i + 1]]; save(); drawEditor(); } },
      { label: "Duplicate", fn: () => { c.parts.splice(i + 1, 0, { ...c.parts[i] }); save(); drawEditor(); } },
      { label: "Delete section", danger: true, fn: () => { if (c.parts[i].text.trim() && !confirm(`Delete this ${KLABEL[c.parts[i].kind].toLowerCase()}? (It stays in the history.)`)) return; c.parts.splice(i, 1); save(); drawEditor(); } },
    ]);
  });
  document.getElementById("more").onclick = e => {
    e.stopPropagation();
    popMenu(e.currentTarget.parentElement, [
      { label: "Version history", fn: () => showHistory(ed.path) },
      { label: "Duplicate composition", fn: () => { const p = store.duplicate(ed.path); go(`#/c/${enc(p)}?list=${encodeURIComponent(ed.listKey)}`); } },
      { label: "Move to Trash", danger: true, fn: () => {
        const next = ed.siblings[pos + 1] || ed.siblings[pos - 1];
        store.moveToTrash(ed.path); toast("Moved to Trash");
        ed.siblings = ed.siblings.filter(p => p !== ed.path);
        go(next ? `#/c/${enc(next)}?list=${encodeURIComponent(ed.listKey)}` : listHref);
      } },
    ]);
  };
  const step = d => { const p = ed.siblings[pos + d]; if (p) { store.renameIfPlaceholder(ed.path); go(`#/c/${enc(p)}?list=${encodeURIComponent(ed.listKey)}`); window.scrollTo(0, 0); } };
  const prev = document.getElementById("prev"), next = document.getElementById("next");
  if (prev) prev.onclick = () => step(-1);
  if (next) next.onclick = () => step(+1);

  if (focusKey?.startsWith("part:")) {
    const t = $app.querySelector(`[data-part="${focusKey.slice(5)}"]`);
    if (t) { t.focus(); t.scrollIntoView({ block: "center", behavior: "smooth" }); }
  }
}

function popMenu(anchor, items) {
  closeMenus();
  const m = document.createElement("div");
  m.className = "menu";
  items.forEach(it => {
    const b = document.createElement("button");
    b.textContent = it.label; if (it.danger) b.className = "danger"; if (it.disabled) b.disabled = true;
    b.onclick = e => { e.stopPropagation(); closeMenus(); it.fn(); };
    m.appendChild(b);
  });
  anchor.appendChild(m);
}
function closeMenus() { document.querySelectorAll(".menu").forEach(m => m.remove()); }
document.addEventListener("click", closeMenus);

// ---------------- sheets ----------------
function sheet(title, html, wire) {
  closeSheet();
  const bg = document.createElement("div");
  bg.className = "sheet-bg"; bg.id = "sheet";
  bg.innerHTML = `<div class="sheet"><h2>${esc(title)}<button class="iconbtn" id="sheet-x">Close</button></h2>${html}</div>`;
  bg.onclick = e => { if (e.target === bg) closeSheet(); };
  document.body.appendChild(bg);
  document.getElementById("sheet-x").onclick = closeSheet;
  if (wire) wire(bg);
}
function closeSheet() { document.getElementById("sheet")?.remove(); }

async function showHistory(path) {
  sheet("Version history", `<p class="muted">Loading…</p>`);
  try {
    if (store.unsyncedCount()) await store.sync();
    const list = await gh.history(path);
    const fmt = d => new Date(d).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    sheet("Version history", list.length ? `<p class="muted small">Every save is kept. Tap one to see it.</p><div class="group">${list.map((h, i) =>
      `<button class="row" style="width:100%;border:0;background:none;text-align:left" data-sha="${h.sha}"><div class="main"><div class="t">${fmt(h.date)}${i === 0 ? " · current" : ""}</div><div class="s">${esc(h.message.split("\n")[0])} ${esc((h.message.split("\n")[2] || ""))}</div></div><span class="chev">›</span></button>`).join("")}</div>`
      : `<p class="muted">No saved versions yet (this file hasn't reached GitHub, or it was renamed).</p>`,
      el => el.querySelectorAll("[data-sha]").forEach(b => b.onclick = async () => {
        const text = await gh.fileAt(path, b.dataset.sha);
        sheet("Version from " + b.querySelector(".t").textContent, `<pre>${esc(text ?? "(not in this version)")}</pre>
          <div style="display:flex;gap:8px;margin-top:10px"><button class="btn" id="use">Restore this version</button><button class="btn secondary" id="cancel">Cancel</button></div>`,
          el2 => {
            el2.querySelector("#cancel").onclick = closeSheet;
            el2.querySelector("#use").onclick = () => {
              if (text == null) return;
              store.updateRaw(path, text); ed.c = parseNote(text); closeSheet(); drawEditor(); toast("Restored (the newer version stays in history)");
            };
          });
      }));
  } catch (e) {
    sheet("Version history", `<p>Couldn't load history (${esc(e.message)}). You may be offline.</p>`);
  }
}

// ---------------- settings ----------------
function renderSettings(firstRun) {
  const c = cfg || { repo: DEFAULT_REPO, branch: "main", token: "" };
  $app.innerHTML = topbar({ left: firstRun ? "" : backBtn("#/", "Home"), title: firstRun ? "Welcome" : "Settings", right: "" }) + `
  <main class="settings">
    ${firstRun ? `<p>Tabla Notes keeps your compositions in your private GitHub repository. Every save is kept there as a version.</p>` : ""}
    <div class="card">
      <div class="field" style="margin-bottom:10px"><label>Notes repository</label><input class="inp" id="repo" value="${esc(c.repo)}" autocapitalize="off" autocorrect="off"></div>
      <div class="field" style="margin-bottom:12px"><label>GitHub access key</label><input class="inp" id="token" type="password" value="${esc(c.token)}" placeholder="github_pat_…" autocapitalize="off" autocorrect="off" autocomplete="off"></div>
      <button class="btn" id="connect">${firstRun ? "Connect" : "Save"}</button>
      <span class="muted small" id="msg" style="margin-left:10px"></span>
    </div>
    <details ${firstRun ? "open" : ""}><summary class="muted">How to get an access key</summary>
      <ol class="small">
        <li>On GitHub: your picture → <b>Settings</b> → <b>Developer settings</b> → <b>Personal access tokens</b> → <b>Fine-grained tokens</b> → <b>Generate new token</b>.</li>
        <li>Name: <i>Tabla Notes</i>. Expiration: the longest offered.</li>
        <li>Repository access: <b>Only select repositories</b> → <b>${esc(c.repo.split("/")[1] || "tabla-notes-data")}</b>.</li>
        <li>Permissions → Repository permissions → <b>Contents: Read and write</b>.</li>
        <li>Generate, copy, paste above. It stays on this device only.</li>
      </ol>
    </details>
    ${firstRun ? "" : `
    <div class="card" style="margin-top:14px">
      <p style="margin-top:0"><b>This device</b>: ${store ? store.compositions().length : 0} compositions, ${store ? store.unsyncedCount() : 0} changes waiting to upload.</p>
      <button class="btn secondary" id="export">Download a backup (.json)</button>
    </div>`}
  </main>`;
  document.getElementById("connect").onclick = async () => {
    const msg = document.getElementById("msg");
    const next = { repo: document.getElementById("repo").value.trim(), branch: "main", token: document.getElementById("token").value.trim() };
    if (!/^[\w.-]+\/[\w.-]+$/.test(next.repo) || !next.token) { msg.textContent = "Fill in both"; return; }
    msg.textContent = "Checking…";
    try {
      const [owner, repo] = next.repo.split("/");
      await new GitHub({ owner, repo, token: next.token }).head();
      const repoChanged = cfg && cfg.repo !== next.repo;
      cfg = next; saveCfg(cfg);
      if (!store || repoChanged) { msg.textContent = "Loading your notes…"; await connect(); }
      else { store.gh.token = cfg.token; store.sync(); }
      go("#/"); render();
    } catch (e) {
      msg.textContent = e.status === 401 ? "Key not accepted" : e.status === 404 ? "Repository not found for this key" : "Couldn't reach GitHub";
    }
  };
  const ex = document.getElementById("export");
  if (ex) ex.onclick = () => {
    const files = Object.fromEntries(store.livePaths().map(p => [p, store.files[p].text]));
    const blob = new Blob([JSON.stringify({ exported: new Date().toISOString(), repo: cfg.repo, files }, null, 1)], { type: "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `tabla-notes-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  };
}

// ---------------- main render ----------------
function render() {
  if (!cfg?.token) return renderSettings(true);
  if (!store?.state) { $app.innerHTML = topbar({ title: "Tabla Notes" }) + `<main><div class="empty">${esc(statusInfo().text || "Loading…")}</div></main>`; return; }
  const r = route();
  closeMenus();
  if (r.name === "home") renderHome();
  else if (r.name === "list") renderList(r.key);
  else if (r.name === "files") renderFiles(r.key);
  else if (r.name === "raw") renderRaw(r.path);
  else if (r.name === "edit") renderEditor(r);
  else if (r.name === "settings") renderSettings(false);
}

(async () => {
  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  render();
  if (cfg?.token) {
    try { await connect(); } catch (e) { toast("Couldn't load: " + e.message); }
    render();
  }
})();
