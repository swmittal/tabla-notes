// Sync engine: a local copy of every note (saved on the device immediately) kept in step
// with the GitHub repo. Rules that protect the bols:
//  1. Every edit is written to device storage at once; it is uploaded later. Offline is fine.
//  2. Uploads only ever add a commit on top of what is on GitHub (never force).
//  3. If a note changed on GitHub AND here since the last sync, GitHub's version stays at
//     the path and this device's version is saved beside it as "... (conflict <date>).md".
//  4. Deleting moves a note to Trash/. Nothing is ever removed from the repo by the app.
import { parseNote, writeNote, FOLDER, TYPE_OF_FOLDER, titleOf, safeName } from "./notes-format.js";

export const CATEGORY_FOLDERS = new Set(Object.values(FOLDER));

export async function gitBlobSha(text) {
  const body = new TextEncoder().encode(text);
  const head = new TextEncoder().encode(`blob ${body.length}\0`);
  const all = new Uint8Array(head.length + body.length); all.set(head); all.set(body, head.length);
  const h = await crypto.subtle.digest("SHA-1", all);
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, "0")).join("");
}

const isNote = p => p.endsWith(".md");
const dirty = f => f.text !== f.base;
const stamp = () => { const d = new Date(), z = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}${z(d.getMinutes())}`; };

export class Store {
  /** gh: GitHub-like client; persist: {load(): state|null, save(state)} */
  constructor({ gh, persist, device = "this device" }) {
    Object.assign(this, { gh, persist, device });
    this.state = null;            // {head, tree, files: {path: {sha, base, text}}}
    this.listeners = new Set();
    this.status = { phase: "idle", error: null, lastSync: null };
    this.newConflicts = [];
    this._syncing = null;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit() { for (const fn of this.listeners) fn(); }
  setStatus(s) { Object.assign(this.status, s); this.emit(); }

  // ---------- loading ----------

  async init() {
    this.state = await this.persist.load();
    if (!this.state) await this.fullLoad();
    this.emit();
  }

  async fullLoad() {
    this.setStatus({ phase: "loading" });
    const head = await this.gh.head();
    const { treeSha, files } = await this.gh.tree(head);
    const out = {};
    const paths = Object.keys(files).filter(isNote);
    let i = 0;
    const worker = async () => {
      while (i < paths.length) {
        const p = paths[i++];
        const text = await this.gh.blobText(files[p]);
        out[p] = { sha: files[p], base: text, text };
        if (i % 20 === 0) this.setStatus({ phase: "loading", progress: `${Object.keys(out).length} / ${paths.length}` });
      }
    };
    await Promise.all(Array.from({ length: 8 }, worker));
    this.state = { head, tree: treeSha, files: out };
    await this.save();
    this.setStatus({ phase: "idle", lastSync: Date.now(), progress: null });
  }

  async save() { await this.persist.save(this.state); }

  // ---------- reading ----------

  get files() { return this.state?.files || {}; }
  livePaths() { return Object.keys(this.files).filter(p => this.files[p].text !== null); }

  /** All compositions: notes inside a category folder. */
  compositions() {
    const out = [];
    for (const p of this.livePaths()) {
      const folder = p.split("/")[0];
      if (!CATEGORY_FOLDERS.has(folder) || p.split("/").length !== 2) continue;
      const c = parseNote(this.files[p].text);
      c.path = p;
      c.name = p.split("/")[1].replace(/\.md$/, "");
      c.folderType = TYPE_OF_FOLDER[folder];
      c.conflict = /\(conflict [^)]*\)$/.test(c.name);
      c.unsynced = dirty(this.files[p]);
      out.push(c);
    }
    return out.sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }));
  }
  trash() { return this.livePaths().filter(p => p.startsWith("Trash/")).sort(); }
  looseNotes() {
    return this.livePaths().filter(p => !p.includes("/") && isNote(p) && !["README.md", "Home.md"].includes(p)).sort();
  }
  unsyncedCount() { return Object.values(this.files).filter(dirty).length; }

  // ---------- editing (all local, instant) ----------

  _put(path, text) {
    const f = this.files[path];
    if (f) f.text = text; else this.state.files[path] = { sha: null, base: null, text };
  }
  _scheduleSave() {
    clearTimeout(this._saveT);
    this._saveT = setTimeout(() => this.save(), 250);
    clearTimeout(this._syncT);
    this._syncT = setTimeout(() => this.sync(), 2500);
    this.emit();
  }

  /** Write a composition. Moves the file if its type changed. Returns the (new) path. */
  updateComposition(path, c) {
    let target = path;
    const folder = FOLDER[c.type] || "Other";
    if (path.split("/")[0] !== folder) {
      target = this._freePath(folder, path.split("/")[1].replace(/^\d{3} /, "").replace(/\.md$/, ""));
      this._put(path, null);
    }
    this._put(target, writeNote(c));
    this._scheduleSave();
    return target;
  }

  updateRaw(path, text) { this._put(path, text); this._scheduleSave(); }

  _nextNumber(folder) {
    let n = 0;
    for (const p of this.livePaths()) {
      const m = p.match(new RegExp(`^${folder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}/(\\d{3}) `));
      if (m) n = Math.max(n, +m[1]);
    }
    return n + 1;
  }
  _freePath(folder, title) {
    let p = `${folder}/${String(this._nextNumber(folder)).padStart(3, "0")} ${safeName(title)}.md`;
    while (this.files[p] && this.files[p].text !== null) p = p.replace(/\.md$/, " (2).md");
    return p;
  }

  newComposition(type) {
    const c = { type, taal: "Teentaal", gharana: "", composer: "", notes: "", parts: [{ kind: "main", text: "" }], extra: "", source: "", extraMeta: [] };
    const path = this._freePath(FOLDER[type] || "Other", `New ${type}`);
    this._put(path, writeNote(c));
    this._scheduleSave();
    return path;
  }

  /** A note still named "NNN New kayeda" gets its real title once it has one. */
  renameIfPlaceholder(path) {
    const f = this.files[path];
    if (!f || f.text === null || !/\/\d{3} New [\w-]+( \(2\))*\.md$/.test(path)) return path;
    const c = parseNote(f.text);
    const title = titleOf(c);
    if (title === "Untitled") return path;
    const folder = path.split("/")[0];
    const num = path.split("/")[1].slice(0, 3);
    let target = `${folder}/${num} ${safeName(title)}.md`;
    while (this.files[target] && this.files[target].text !== null) target = target.replace(/\.md$/, " (2).md");
    const text = f.text;                 // read before clearing the old path (same object)
    this._put(path, null);
    this._put(target, text);
    this._scheduleSave();
    return target;
  }

  duplicate(path) {
    const f = this.files[path];
    const c = parseNote(f.text); c.source = "";
    const target = this._freePath(path.split("/")[0], titleOf(c) + " copy");
    this._put(target, writeNote(c));
    this._scheduleSave();
    return target;
  }

  moveToTrash(path) {
    const text = this.files[path].text;
    let t = `Trash/${path}`;
    while (this.files[t] && this.files[t].text !== null) t = t.replace(/\.md$/, ` (${stamp()}).md`);
    this._put(t, text);
    this._put(path, null);
    this._scheduleSave();
    return t;
  }

  restoreFromTrash(trashPath) {
    const text = this.files[trashPath].text;
    let p = trashPath.replace(/^Trash\//, "").replace(/ \(\d{4}-\d\d-\d\d \d{4}\)\.md$/, ".md");
    if (this.files[p] && this.files[p].text !== null) p = this._freePath(p.split("/")[0], p.split("/")[1].replace(/^\d{3} /, "").replace(/\.md$/, ""));
    this._put(p, text);
    this._put(trashPath, null);
    this._scheduleSave();
    return p;
  }

  // ---------- syncing ----------

  sync() {
    if (!this._syncing) this._syncing = this._sync().finally(() => { this._syncing = null; });
    return this._syncing;
  }

  async _sync() {
    if (!this.state) return;
    this.setStatus({ phase: "syncing", error: null });
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        await this.pull();
        const pushed = await this.push();
        if (pushed !== "moved") break;          // branch moved under us: pull again and retry
      }
      this.setStatus({ phase: "idle", lastSync: Date.now() });
    } catch (e) {
      const offline = e instanceof TypeError || /fetch|network/i.test(String(e.message));
      this.setStatus({ phase: offline ? "offline" : "error", error: offline ? null : (e.detail || e.message) });
    }
  }

  async pull() {
    const head = await this.gh.head();
    if (head === this.state.head) return;
    const { treeSha, files: remote } = await this.gh.tree(head);
    const paths = new Set([...Object.keys(remote).filter(isNote), ...Object.keys(this.files)]);
    for (const p of paths) {
      const rs = remote[p] || null, local = this.files[p];
      if ((local?.sha || null) === rs) continue;                 // unchanged on GitHub
      const rtext = rs ? await this.gh.blobText(rs) : null;
      if (!local || !dirty(local)) {                             // no local edits: take GitHub's
        if (rs) this.state.files[p] = { sha: rs, base: rtext, text: rtext }; else delete this.state.files[p];
        continue;
      }
      if (local.text === rtext) {                                // same edit on both sides
        this.state.files[p] = { sha: rs, base: rtext, text: rtext };
        continue;
      }
      // changed on both sides: keep GitHub's at the path, save ours beside it
      if (rs) this.state.files[p] = { sha: rs, base: rtext, text: rtext }; else delete this.state.files[p];
      if (local.text !== null) {
        const cp = p.replace(/\.md$/, ` (conflict ${stamp()}).md`);
        this.state.files[cp] = { sha: null, base: null, text: local.text };
        this.newConflicts.push(cp);
      }
    }
    this.state.head = head;
    this.state.tree = treeSha;
    await this.save();
  }

  async push() {
    const changes = Object.entries(this.files).filter(([, f]) => dirty(f)).map(([path, f]) => ({ path, text: f.text }));
    if (!changes.length) return "nothing";
    // deleting a file that never reached GitHub needs no commit entry
    const real = changes.filter(c => !(c.text === null && this.files[c.path].sha === null));
    for (const c of changes) if (c.text === null && this.files[c.path].sha === null) delete this.state.files[c.path];
    if (!real.length) { await this.save(); return "nothing"; }
    const names = real.map(c => c.path.split("/").pop().replace(/\.md$/, ""));
    const msg = real.length === 1 ? `Edit ${names[0]}` : `Edit ${real.length} notes: ${names.slice(0, 3).join(", ")}${real.length > 3 ? "…" : ""}`;
    let res;
    try {
      res = await this.gh.commit(this.state.head, this.state.tree, real, `${msg}\n\nfrom ${this.device}`);
    } catch (e) {
      if (e.status === 422 || e.status === 409) return "moved";
      throw e;
    }
    for (const c of real) {
      const f = this.files[c.path];
      if (!f) continue;
      if (f.text !== c.text) {             // edited again while uploading: keep the newer local text dirty
        f.base = c.text; f.sha = c.text === null ? null : await gitBlobSha(c.text);
        continue;
      }
      if (c.text === null) delete this.state.files[c.path];
      else { f.base = c.text; f.sha = await gitBlobSha(c.text); }
    }
    this.state.head = res.commitSha;
    this.state.tree = res.treeSha;
    await this.save();
    return "pushed";
  }
}
