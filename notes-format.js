// Read/write one composition note (same Markdown format as the Obsidian vault).
//
//   ---
//   type: kayeda
//   taal: "Teentaal"
//   gharana: "Delhi"
//   composer: ""
//   cleanup: true
//   source: "Tabla Bols_2026-11-28.docx, line 37"
//   ---
//
//   free notes text
//
//   ## Main
//   bols…
//   ## Palta 1
//   …
//   ## Tihai
//   …
//   ## Extra words
//   …
//
// Rule: parsing never drops text. A heading the app doesn't know ("## Notes") stays
// inside the text of the section above it, and unknown front-matter keys are kept.

const KNOWN_KEYS = ["type", "taal", "gharana", "composer", "cleanup", "source"];
const HEAD = /^## (Main|Palta|Tihai|Extra words)(?: \d+)?\s*$/;

function parseValue(v) {
  v = v.trim();
  if (v === "") return "";
  if (v === "true") return true;
  if (v === "false") return false;
  if (v.startsWith('"')) { try { return JSON.parse(v); } catch { /* fall through */ } }
  if (v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

export function parseNote(text) {
  text = text.replace(/\r\n/g, "\n");
  const meta = {}, extraMeta = [];
  let body = text;
  if (text.startsWith("---\n")) {
    const end = text.indexOf("\n---\n", 4);
    const endAtEof = end < 0 && text.endsWith("\n---") ? text.length - 4 : -1;
    const stop = end >= 0 ? end : endAtEof;
    if (stop >= 0) {
      for (const line of text.slice(4, stop).split("\n")) {
        const m = line.match(/^([A-Za-z_][\w-]*):(.*)$/);
        if (m && KNOWN_KEYS.includes(m[1])) meta[m[1]] = parseValue(m[2]);
        else if (line.trim()) extraMeta.push(line);          // keep anything else verbatim
      }
      body = end >= 0 ? text.slice(end + 5) : "";
    }
  }
  const lines = body.split("\n");
  const sections = [];
  let notes = [], cur = null;
  for (const l of lines) {
    const m = l.match(HEAD);
    if (m) { cur = { kind: m[1] === "Extra words" ? "extra" : m[1].toLowerCase(), lines: [] }; sections.push(cur); }
    else if (cur) cur.lines.push(l);
    else notes.push(l);
  }
  const trimBlock = a => { a = [...a]; while (a.length && !a[0].trim()) a.shift(); while (a.length && !a[a.length - 1].trim()) a.pop(); return a.join("\n"); };
  const parts = [], extras = [];
  for (const s of sections) {
    const t = trimBlock(s.lines);
    if (s.kind === "extra") extras.push(t); else parts.push({ kind: s.kind, text: t });
  }
  return {
    type: meta.type || "other",
    taal: meta.taal || "Teentaal",
    gharana: meta.gharana || "",
    composer: meta.composer || "",
    cleanup: meta.cleanup === true,
    source: meta.source || "",
    notes: trimBlock(notes),
    parts,
    extra: extras.filter(Boolean).join("\n\n"),
    extraMeta,
  };
}

const q = v => (v === "" ? "" : JSON.stringify(v));

export function writeNote(c) {
  const fm = ["---", `type: ${c.type}`, `taal: ${q(c.taal)}`, `gharana: ${q(c.gharana)}`, `composer: ${q(c.composer)}`,
    `cleanup: ${c.extra.trim() ? "true" : "false"}`];      // automatic: on while there are extra words
  if (c.source) fm.push(`source: ${q(c.source)}`);
  fm.push(...(c.extraMeta || []), "---", "");
  const body = [];
  if (c.notes.trim()) body.push(c.notes.trim(), "");
  const total = k => c.parts.filter(p => p.kind === k).length, seen = {};
  for (const p of c.parts) {
    seen[p.kind] = (seen[p.kind] || 0) + 1;
    const n = p.kind === "palta" || total(p.kind) > 1 ? ` ${seen[p.kind]}` : "";
    body.push(`## ${p.kind[0].toUpperCase() + p.kind.slice(1)}${n}`, p.text, "");
  }
  if (c.extra.trim()) body.push("## Extra words", c.extra, "");
  return (fm.concat(body).join("\n")).replace(/\n+$/, "") + "\n";
}

// ---- file names: "<Folder>/<NNN> <title>.md", same as the vault ----
export const FOLDER = { kayeda: "Kayeda", rela: "Rela", tukada: "Tukada", peshkar: "Peshkar - Uthan",
  chakradar: "Chakradar", gat: "Gat", "gat-rela": "Gat-rela", other: "Other" };
export const TYPE_OF_FOLDER = Object.fromEntries(Object.entries(FOLDER).map(([k, v]) => [v, k]));

export function titleOf(c) {
  const n = (c.notes || "").trim().split("\n")[0].trim();
  if (n) return n;
  for (const p of c.parts) for (const l of p.text.split("\n")) if (l.trim()) return l.trim().split(/\s+/).slice(0, 6).join(" ");
  return "Untitled";
}

export function safeName(s, n = 48) {
  s = s.replace(/[\\/:*?"<>|#^\[\]{}]/g, " ").replace(/\s+/g, " ").replace(/^[ .]+|[ .]+$/g, "");
  if (s.length > n) s = s.slice(0, n).replace(/\s+\S*$/, "");
  return s || "Untitled";
}
