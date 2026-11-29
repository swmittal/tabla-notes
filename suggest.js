// Bol autosuggest: word counts from all compositions (on this device, nothing sent anywhere).
// Up to 3 suggestions: the next bol, the rest of the bol being typed, or a whole phrase that
// almost always comes next. Words already in the composition being written are preferred.

const N = 4;                                   // look back up to 4 words
const NOT_BOLS = new Set(["kayeda", "kaida", "kayda", "qaida", "rela", "tukada", "tukda", "palta", "tihai",
  "main", "peshkar", "uthan", "chakradar", "chakradaar", "gat", "variation", "or", "and", "the", "x"]);
const tokens = line => line.match(/[A-Za-z]+|\d+/g) || [];

/** Counts for one body of text: ngram[k] = Map(context -> Map(next -> count)). */
function countLines(lines, into = null, cat = "") {
  const m = into || { ngram: Array.from({ length: N + 1 }, () => new Map()), uni: new Map(), forms: new Map() };
  const add = (k, ctx, w) => {
    let row = m.ngram[k].get(ctx); if (!row) m.ngram[k].set(ctx, row = new Map());
    row.set(w, (row.get(w) || 0) + 1);
  };
  for (const line of lines) {
    const raw = tokens(line);
    if (!raw.length) continue;
    const t = ["<s>", ...raw.map(w => w.toLowerCase())];
    raw.forEach((w, i) => {
      const lw = t[i + 1];
      m.uni.set(lw, (m.uni.get(lw) || 0) + 1);
      let f = m.forms.get(lw); if (!f) m.forms.set(lw, f = new Map());
      f.set(w, (f.get(w) || 0) + 1);
    });
    t.push("</s>");                            // learn where lines end, so phrases stop there
    for (let i = 1; i < t.length; i++)
      for (let k = 0; k <= N && i - k >= 0; k++) {
        const ctx = t.slice(i - k, i).join(" ");
        add(k, ctx, t[i]);
        if (cat) add(k, cat + "|" + ctx, t[i]);
      }
  }
  return m;
}

const bolLines = c => c.parts.flatMap(p => p.text.split("\n"));

/** Build from parsed compositions [{type, parts:[{text}]}]. */
export function buildModel(compositions) {
  let m = null;
  for (const c of compositions) m = countLines(bolLines(c), m, c.type);
  m = m || countLines([]);
  m.spell = new Map();                         // most-used spelling of each word
  for (const [lw, f] of m.forms) m.spell.set(lw, [...f].sort((a, b) => b[1] - a[1])[0][0]);
  return m;
}

/** Probability-like scores for the next word given context words, backing off to shorter contexts. */
function nextScores(m, ctx, cat, weight = 1, out = new Map()) {
  let w = weight;
  for (let k = Math.min(N, ctx.length); k >= 0; k--) {
    const key = ctx.slice(ctx.length - k).join(" ");
    for (const pre of cat ? [cat + "|", ""] : [""]) {
      const row = m.ngram[k].get(pre + key);
      if (!row) continue;
      let tot = 0; for (const v of row.values()) tot += v;
      const conf = tot / (tot + 2);           // little evidence = less trust
      for (const [x, v] of row) out.set(x, (out.get(x) || 0) + w * conf * (v / tot) * (pre ? 1.5 : 1));
    }
    w *= 0.35;                                 // shorter contexts count less
  }
  return out;
}

/**
 * before: text of the current line up to the cursor. own: the composition's other bol text.
 * Returns up to 3 {label, insert, replace} (replace = how many typed letters the insert replaces).
 */
export function suggest(m, { before, own = "", cat = "" }) {
  const prefix = (before.match(/[A-Za-z]*$/) || [""])[0];
  const ctxText = before.slice(0, before.length - prefix.length);
  const ctx = ["<s>", ...tokens(ctxText).map(w => w.toLowerCase())];
  const lp = prefix.toLowerCase();
  const ownM = own.trim() ? countLines(own.split("\n")) : null;

  const scores = nextScores(m, ctx, cat);
  if (ownM) nextScores(ownM, ctx, "", 2.5, scores);          // this composition's own phrases first
  const okWord = w => !NOT_BOLS.has(w) && w !== "<s>" && w !== "</s>" && ((m.uni.get(w) || 0) >= 2 || ownM?.uni.has(w));
  let cands = [...scores].filter(([w]) => okWord(w) && w.startsWith(lp) && w !== lp);
  if (lp && cands.length < 3) {                              // finishing a word: fall back to all known words
    const have = new Set(cands.map(c => c[0]));
    const more = [...m.uni].filter(([w]) => okWord(w) && w.startsWith(lp) && w !== lp && !have.has(w))
      .map(([w, v]) => [w, 1e-6 * v * (ownM?.uni.has(w) ? 5 : 1)]);
    cands = cands.concat(more);
  }
  cands.sort((a, b) => b[1] - a[1]);
  const lineStart = ctx.length === 1;
  const spell = (w, first) => {
    const forms = [...(ownM?.forms.get(w) || []), ...(m.forms.get(w) || [])];
    // capital only at the start of a line (or if a capital was typed); otherwise the most-used lower-case spelling
    const pool = forms.filter(([f]) => (first && lineStart) || !/^[A-Z]/.test(f));
    let s = (pool.length ? pool : forms).reduce((a, b) => (b[1] > a[1] ? b : a), ["", -1])[0] || w;
    if (!(first && lineStart) && /^[A-Z][a-z]/.test(s)) s = s.toLowerCase();
    if (first && (lineStart || /^[A-Z]/.test(prefix))) s = s[0].toUpperCase() + s.slice(1);   // like the iPhone: capital at line start
    return s;
  };
  const out = cands.slice(0, 3).map(([w]) => ({ label: spell(w, true), insert: spell(w, true) + " ", replace: prefix.length }));

  // whole phrase: extend the best guess while the next word is near-certain
  let total = 0; for (const [w, v] of scores) if (w !== "</s>") total += v;
  if (ownM && out.length && !lp && cands[0][1] / total >= 0.4) {   // only from this composition's own lines, and a confident first word
    const words = [cands[0][0]], c2 = [...ctx, cands[0][0]];
    while (words.length < 6) {
      const s = nextScores(m, c2, cat);
      if (ownM) nextScores(ownM, c2, "", 2.5, s);
      let tot = 0, best = null, bv = 0; for (const [x, v] of s) { tot += v; if (v > bv) { bv = v; best = x; } }
      if (!best || bv / tot < 0.55 || !okWord(best)) break;
      words.push(best); c2.push(best);
    }
    if (words.length >= 3) {
      const text = words.map((w, i) => spell(w, i === 0)).join(" ");
      const ph = { label: text, insert: text + " ", replace: prefix.length, phrase: true };
      out.splice(Math.min(2, out.length), out.length >= 3 ? 1 : 0, ph);
    }
  }
  return out;
}
