/* The AskerDo pane's drawn header: one picture over the pane's
 * body, a banner on the band colour (else the mark's gradient) carrying the mark, the project, its branch and folder,
 * the held track and task, the band's rings and guard and the board link, over a dock of the six tabs whose badges
 * carry the questions, the agents and the shelf. Pure: the pane hands it the width and the status model's parts, and
 * it answers the picture and the press zones the mod lays over it. */
import { LOCK_MID, PANE_TABS, lockBody, paneMeasure, statusPicture } from './mod-core.mjs';

/* an Svg is drawn as an image, so its words are the system font (desktop-capabilities 2f), measured in its widths */
const FONT = 'Segoe UI, system-ui, sans-serif';
const ELL = String.fromCharCode(8230);
const BS = String.fromCharCode(92);
const r2 = (v) => Math.round(v * 100) / 100;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const mw = (s, size, wt = 400) => paneMeasure(String(s), size, wt);
const fit = (s, size, wt, max) => {
  if (mw(s, size, wt) <= max) return s;
  const c = [...s];
  while (c.length > 1 && mw(c.join('').trimEnd() + ELL, size, wt) > max) c.pop();
  return c.length > 1 ? c.join('').trimEnd() + ELL : '';
};
const fitLeft = (s, size, wt, max) => {
  if (mw(s, size, wt) <= max) return s;
  const c = [...s];
  while (c.length > 1 && mw(ELL + c.join(''), size, wt) > max) c.shift();
  return ELL + c.join('');
};
const bl = (cy, size) => cy + size * 0.35;

/* the header's inks, light then dark, chosen inside the picture by prefers-color-scheme; the band's own where it has one */
const INK = {
  text: ['#0b0b0b', '#f0efec'], rest: ['#52514e', '#c3c2b7'], dim: ['#706f69', '#8f8d86'], sky: ['#0284c7', '#26c3ff'], onSky: ['#ffffff', '#0b0b0b'],
  amber: ['#a66a00', '#db9300'], onAmber: ['#ffffff', '#1a1206'], red: ['#d03b3b', '#e34948'], green: ['#2f8a2a', '#55bf50'],
  /* the rail's review stations in Right now's review pink (PIC_INK.pink), its to-review bead the cells' dim green (PIC_INK.greenDim), and a sky deep enough to carry white figures on the light theme */
  pink: ['#CE238E', '#FF62C4'], greenDim: ['rgba(115,203,109,0.5)', 'rgba(85,191,80,0.45)'], skyBead: ['#0277b8', '#26c3ff'], onSkyBead: ['#ffffff', '#0b0b0b'],
  greenRail: ['rgba(47,138,42,0.42)', 'rgba(85,191,80,0.42)'], greenWash: ['rgba(47,138,42,0.13)', 'rgba(85,191,80,0.15)'],
  greenEdge: ['rgba(47,138,42,0.6)', 'rgba(85,191,80,0.6)'], goWash: ['rgba(11,11,11,0.05)', 'rgba(255,255,255,0.07)'],
  goEdge: ['rgba(11,11,11,0.34)', 'rgba(255,255,255,0.34)'],
  faint:['rgba(11,11,11,0.12)', 'rgba(255,255,255,0.10)'], surf: ['rgba(11,11,11,0.075)', 'rgba(255,255,255,0.09)'],
  surf3: ['rgba(11,11,11,0.12)', 'rgba(255,255,255,0.15)'], rim: ['#f3f1ec', '#262624'], rimOn: ['#e6e4dd', '#3a3a38'],
};
const WASH = [0.11, 0.13];
function style(body) {
  const used = [...new Set(body.match(/\bh[fs]-[a-zA-Z0-9]+/g) || [])].filter((c) => c.slice(3) in INK);
  const rules = (i) => used.map((c) => '.' + c + '{' + (c[1] === 's' ? 'stroke' : 'fill') + ':' + INK[c.slice(3)][i] + '}').join('')
    + '.hw0,.hw2{stop-opacity:' + WASH[i] + '}.hw1{stop-opacity:' + r2(WASH[i] * 0.8) + '}';
  return '<style>' + rules(0) + '@media (prefers-color-scheme: dark){' + rules(1) + '}</style>';
}
function T(x, y, s, o = {}) {
  return '<text x="' + r2(x) + '" y="' + r2(y) + '" font-family="' + FONT + '" font-size="' + (o.size || 13) + '" font-weight="' + (o.wt || 400) + '" class="hf-' + (o.ink || 'text') + '"'
    + (o.anchor ? ' text-anchor="' + o.anchor + '"' : '') + '>' + esc(s) + '</text>';
}
function rect(x, y, w, h, rx, fill, stroke) {
  const cls = [fill ? 'hf-' + fill : '', stroke ? 'hs-' + stroke : ''].filter(Boolean).join(' ');
  return '<rect x="' + r2(x) + '" y="' + r2(y) + '" width="' + r2(Math.max(0, w)) + '" height="' + r2(Math.max(0, h)) + '" rx="' + r2(rx) + '"'
    + (fill ? '' : ' fill="none"') + (stroke ? ' stroke-width="1"' : '') + ' class="' + cls + '"/>';
}
const circle = (cx, cy, rad, fill, stroke, sw = 1.2) => '<circle cx="' + r2(cx) + '" cy="' + r2(cy) + '" r="' + r2(rad) + '"' + (fill ? '' : ' fill="none"')
  + (stroke ? ' stroke-width="' + sw + '"' : '') + ' class="' + [fill ? 'hf-' + fill : '', stroke ? 'hs-' + stroke : ''].filter(Boolean).join(' ') + '"/>';
const line = (x1, y1, x2, y2, stroke) => '<line x1="' + r2(x1) + '" y1="' + r2(y1) + '" x2="' + r2(x2) + '" y2="' + r2(y2) + '" stroke-width="1" stroke-linecap="round" class="hs-' + stroke + '"/>';
/* a band picture (statusPicture's own source) set at x, y, scaled; flip mirrors it across its own width */
function place(p, x, y, k = 1, flip = false) {
  const w = r2(p.width * k), h = r2(p.height * k);
  const inner = p.source.replace(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="[\d.]+" height="[\d.]+"/, '<svg width="' + w + '" height="' + h + '"'
    + (flip ? '' : ' x="' + r2(x) + '" y="' + r2(y) + '"'));
  return flip ? '<g transform="translate(' + r2(x + w) + ' ' + r2(y) + ') scale(-1 1)">' + inner + '</g>' : inner;
}
const icon = (name, tone) => statusPicture({ kind: 'icon', icon: name, tone });

/* a badge on a dock button's corner and its tones */
const TONES = { amber: ['amber', 'onAmber'], sky: ['sky', 'onSky'] };
function badge(cx, cy, n, tone, rim) {
  const w = Math.max(14, mw(String(n), 9.5, 700) + 7), [fill, ink] = TONES[tone] || TONES.sky;
  return '<rect x="' + r2(cx - w / 2) + '" y="' + r2(cy - 7) + '" width="' + r2(w) + '" height="14" rx="7" stroke-width="2" class="hf-' + fill + ' hs-' + rim + '"/>'
    + T(cx, cy + 3.4, n, { size: 9.5, wt: 700, ink, anchor: 'middle' });
}

/* a row of parts, each with its forms from richest to gone (null), fitted by steps: each step takes one part a form down */
function row(left, right, room, steps, gap = 12, mid = 18) {
  const all = [...left, ...right];
  const idx = new Map(all.map((p) => [p.key, 0]));
  const form = (p) => p.forms[Math.min(idx.get(p.key), p.forms.length - 1)];
  const wOf = (arr) => { const fs = arr.map(form).filter(Boolean); return fs.reduce((s, f) => s + f.w, 0) + Math.max(0, fs.length - 1) * gap; };
  const total = () => wOf(left) + wOf(right) + (wOf(left) && wOf(right) ? mid : 0);
  for (const k of steps) { if (total() <= room) break; if (idx.has(k)) idx.set(k, idx.get(k) + 1); }
  return { left: left.map(form).filter(Boolean), right: right.map(form).filter(Boolean), gap, at: (k) => idx.get(k) };
}
function paint(res, x0, room, cy, Z) {
  let b = '', x = x0;
  const zone = (f, at) => { if (f.k) Z.push({ k: f.k, x: at - 4, y: cy - 12, w: f.w + 8, h: 24 }); };
  for (const f of res.left) { b += f.d(x, cy); zone(f, x); x += f.w + res.gap; }
  let xr = x0 + room;
  for (const f of [...res.right].reverse()) { xr -= f.w; b += f.d(xr, cy); zone(f, xr); xr -= res.gap; }
  return b;
}

/* a band part as the band draws it: its picture and its label in the label's tone */
const LABEL_INK = { sky: 'rest', dim: 'rest', amber: 'amber', red: 'red', green: 'green' };
function partForms(s, sz) {
  const p = statusPicture(s.pic, 0);
  const label = s.pic.kind === 'ring' && s.pic.blank ? '' : String(s.pic.label || '');
  const ink = LABEL_INK[s.pic.labelTone || s.pic.tone] || 'rest';
  const pic = { w: p.width, k: 'part-' + s.key, d: (x, cy) => place(p, x, cy - p.height / 2) };
  if (!label) return [pic];
  const withWords = (t) => ({ w: p.width + 5 + mw(t, sz, 600), k: 'part-' + s.key, d: (x, cy) => place(p, x, cy - p.height / 2) + T(x + p.width + 5, bl(cy, sz), t, { size: sz, wt: 600, ink }) });
  /* a ring, the health warning and the bypass keep their picture where their words go, the bypass its time left first;
     the part's card still says it whole */
  if (s.key === 'bypass') return [withWords(label), ...(s.short ? [withWords(String(s.short))] : []), pic];
  return s.pic.kind === 'ring' || s.key === 'health' ? [withWords(label), pic] : [withWords(label)];
}

/* the held track's counts from its card's bar, as Right now counts them: done (reviewed, done reviews among them), done
   awaiting a review, in hand (running or unconfirmed) and the rest to go (ready, waiting, a held finish), so the four add
   up to the track; the done and open review tasks for their pink stations; a held finish (the bar's padlock), its own cell
   after the tasks' when none is left to go (end) */
function progressOf(seg) {
  const groups = (seg && seg.card && seg.card.groups) || [];
  for (const g of groups) for (const f of g) for (const l of f.lines || []) {
    const i = l.findIndex((p) => p && p.pic && p.pic.kind === 'bar');
    if (i < 0) continue;
    const cells = l[i].pic.cells || [];
    const n = (...k) => cells.filter((c) => k.includes(c)).length;
    const done = n('done', 'revDone'), review = n('review'), work = n('now', 'left', 'revNow'), end = n('lockEnd') > 0, total = cells.length - (end ? 1 : 0);
    return { total, done, review, work, togo: total - done - review - work, revDone: n('revDone'), revOpen: n('revReady', 'revWaits'), locked: end || n('lock') > 0, end };
  }
  return null;
}
/* widths summing to `P` for counts `c`, each at least its `min`, the rest by share */
function allot(P, c, min) {
  const w = c.map(() => 0), fixed = c.map(() => false);
  for (let pass = 0; pass < c.length; pass++) {
    const free = P - w.reduce((s, x, i) => s + (fixed[i] ? x : 0), 0), share = c.reduce((s, x, i) => s + (fixed[i] ? 0 : x), 0);
    let again = false;
    c.forEach((x, i) => { if (fixed[i]) return; w[i] = share ? (free * x) / share : 0; if (x && w[i] < min[i]) { w[i] = min[i]; fixed[i] = true; again = true; } });
    if (!again) break;
  }
  return w;
}

/* The station rail: the Tracks icon's two rails, the done stations green and the ones to go hollow, the
   review tasks' stations pink at the end of their stretch, the run to review one dim green bead and the run in work
   one sky bead ringed as the lit station, the reviewed and to-go counts on soft
   plates in the middle of their own stretches. The rails stop at a bead's rim and no station is drawn under one, so no
   count is crossed. A stretch keeps its share of the track but never less than its bead and a station each side; a station
   is a task while each gets 8 px, else one 11 px apart stands for 2, 5, 10, 20, 50 or 100 tasks, the same on both stretches */
const BH = 15, BSZ = 10.5, ESZ = 11.5, G = 3, PITCH = 11, TIGHT = 8, SHORT = 24, UNITS = [1, 2, 5, 10, 20, 50, 100];
const beadW = (n) => Math.max(BH + 2, mw(String(n), BSZ, 700) + 11);
const unitOf = (per) => (per >= TIGHT ? 1 : UNITS.find((u) => u > 1 && u * per >= PITCH) || 100);
/* a bead cw wide centred at cx, cy: its count on its fill, the lit one ringed in sky */
const beadBody = (r, cw, cx, cy) => (r.lit ? rect(cx - cw / 2 - 2.5, cy - BH / 2 - 2.5, cw + 5, BH + 5, (BH + 5) / 2, '', 'sky') : '')
  + rect(cx - cw / 2, cy - BH / 2, cw, BH, BH / 2, r.bead) + T(cx, cy + BSZ * 0.35, String(r.n), { size: BSZ, wt: 700, ink: r.ink, anchor: 'middle' });
const BEADS = { review: { bead: 'greenDim', ink: 'text' }, work: { bead: 'skyBead', ink: 'onSkyBead', lit: true } };
/* a plate: count a, word b (none when the row is short), green on the done stretch */
const PLATE_WORD = { done: 'reviewed', togo: 'to go' };
const plateOf = (a, b) => { const nw = mw(a, BSZ, 700), ww = b ? mw(b, BSZ, 600) : 0; return { a, b, nw, ww, w: Math.max(BH + 2, nw + (b ? 3 + ww : 0) + 12) }; };
const plateBody = (p, px, cy, done) => {
  const ink = done ? 'green' : 'rest', tx = px + (p.w - p.nw - (p.b ? 3 + p.ww : 0)) / 2;
  return rect(px, cy - BH / 2, p.w, BH, BH / 2, done ? 'greenWash' : 'goWash', done ? 'greenEdge' : 'goEdge')
    + T(tx, cy + BSZ * 0.35, p.a, { size: BSZ, wt: 700, ink }) + (p.b ? T(tx + p.nw + 3, cy + BSZ * 0.35, p.b, { size: BSZ, wt: 600, ink }) : '');
};
/* one of the rail's beads, review or work, or its reviewed plate, alone at its count, for Right now's key */
export function beadPicture(kind, n) {
  const c = Math.max(0, Number(n) || 0), H = BH + 6;
  const svg = (W, body) => '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + style(body) + body + '</svg>';
  if (kind === 'reviewed') {
    const p = plateOf(String(c), PLATE_WORD.done), W = Math.ceil(p.w + 6);
    return { source: svg(W, plateBody(p, 3, H / 2, true)), alt: 'The rail\'s green plate, ' + c + ' reviewed', width: W, height: H };
  }
  const r = { ...(BEADS[kind] || BEADS.work), n: c }, cw = beadW(r.n), W = Math.ceil(cw + 6);
  return { source: svg(W, beadBody(r, cw, W / 2, H / 2)),
    alt: kind === 'review' ? 'The rail\'s dim green bead, ' + r.n + ' to review' : 'The rail\'s ringed blue bead, ' + r.n + ' in hand', width: W, height: H };
}
function railForms(t, room) {
  const runs = [
    { key: 'done', n: t.done },
    { key: 'review', n: t.review, ...BEADS.review },
    { key: 'work', n: t.work, ...BEADS.work },
    { key: 'togo', n: t.togo },
  ];
  const flatN = t.done + t.togo;
  const beads = runs.reduce((s, r) => s + (r.bead && r.n ? beadW(r.n) + 10 : 0), 0);
  const bead = (r, w, at, cy) => beadBody(r, w - 10, at + w / 2, cy);
  const station = (done, cx, cy, rev) => (done ? circle(cx, cy, 3.1, rev ? 'pink' : 'green') : circle(cx, cy, 2.6, 'rimOn', rev ? 'pink' : 'dim', 1.1));
  /* a held finish's padlock in the last station's place, the bar's at 0.85, the rails cut about it; every form keeps it.
     with no station to go it ends the rail, END past it */
  const LOCK_K = 0.85, LOCK_HALF = 3.6 * LOCK_K, LOCK_W = 2 * LOCK_HALF, END = t.end ? 4 + LOCK_W : 0;
  const padlock = (cx, cy) => '<g transform="translate(' + r2(cx) + ' ' + r2(cy) + ') scale(' + LOCK_K + ') translate(0 -' + LOCK_MID + ')">' + lockBody(0, 'h') + '</g>';
  const ender = (f) => (END ? { w: f.w + END, d: (x, cy) => f.d(x, cy) + padlock(x + f.w + 4 + LOCK_HALF, cy) } : f);
  const last = (key, j, k, cx, cy, holes, done, rev) => {
    if (!(t.locked && key === 'togo' && j === k - 1)) return station(done, cx, cy, rev);
    holes.push([cx - LOCK_HALF - 1, cx + LOCK_HALF + 1]);
    return padlock(cx, cy);
  };
  /* the review stations on a stretch of k stations, each standing for `unit` tasks: its last ones, at least one where any is */
  const pinks = (done, k, unit) => { const n = (done ? t.revDone : t.revOpen) || 0; return Math.min(k, unit <= 1 ? n : n ? Math.max(1, Math.round(n / unit)) : 0); };
  const plate = (key, words) => plateOf(String(t[key]), words ? PLATE_WORD[key] : '');
  /* a short track keeps a station a task, split about its plate, where its least form fits the room; else it folds as a
     long one does, keeping at least one station a side */
  const short = flatN <= SHORT && beads + runs.reduce((s, r) => s + (r.bead || !r.n ? 0 : 2 * Math.ceil(r.n / 2) * TIGHT + plate(r.key, false).w + 2 * G), 0) <= room;
  const sideW = (n) => (short ? Math.ceil(n / 2) * TIGHT : TIGHT + 1);
  const seg = (x0, x1, holes, y, ink) => {
    let s = '', a = x0;
    for (const [h0, h1] of holes) { if (h1 <= a || h0 >= x1) continue; if (h0 > a) s += line(a, y, h0, y, ink); a = Math.max(a, h1); }
    return a < x1 ? s + line(a, y, x1, y, ink) : s;
  };
  const form = (words, L) => {
    const pl = { done: t.done ? plate('done', words) : null, togo: t.togo ? plate('togo', words) : null };
    /* the plates come off the top and the rest is shared by count, so both stretches keep one station pitch */
    const mins = runs.map((r) => (!r.n ? 0 : r.bead ? beadW(r.n) + 10 : 2 * sideW(r.n)));
    const pw = runs.map((r) => (r.bead || !r.n ? 0 : pl[r.key].w + 2 * G)), pSum = pw.reduce((s, x) => s + x, 0);
    const len = Math.max(mins.reduce((s, x) => s + x, 0) + pSum, L);
    const ws0 = allot(len - pSum, runs.map((r) => r.n), mins), ws = ws0.map((x, i) => x + pw[i]);
    const per = ws0.reduce((s, w, i) => s + (runs[i].bead ? 0 : w), 0) / Math.max(1, flatN), unit = short ? 1 : unitOf(per), P = unitOf(per) * per;
    const draw = (x, cy) => {
      const up = cy - 2.6, dn = cy + 2.6, holes = [];
      let at = x, dots = '', top = '', doneSpan = null;
      runs.forEach((r, i) => {
        const w = ws[i];
        if (!r.n) return;
        if (r.bead) top += bead(r, w, at, cy);
        else {
          const p = pl[r.key], px = at + (w - p.w) / 2, s = (w - p.w) / 2 - G, done = r.key === 'done';
          holes.push([px, px + p.w]);
          if (done) doneSpan = [at, at + w];
          const half = Math.floor(r.n / 2), m = Math.max(1, Math.round(s / P));
          const [nl, nr] = short ? [half, r.n - half] : [m, m];
          const pk = nl + nr - pinks(done, nl + nr, unit);
          for (let j = 0; j < nl; j++) dots += station(done, at + ((j + 0.5) * s) / nl, cy, j >= pk);
          for (let j = 0; j < nr; j++) dots += last(r.key, j, nr, px + p.w + G + ((j + 0.5) * s) / nr, cy, holes, done, nl + j >= pk);
          top += plateBody(p, px, cy, done);
        }
        at += w;
      });
      let s = seg(x, x + len, holes, up, 'surf3') + seg(x, x + len, holes, dn, 'surf3');
      if (doneSpan) s += seg(doneSpan[0], doneSpan[1], holes, up, 'greenRail') + seg(doneSpan[0], doneSpan[1], holes, dn, 'greenRail');
      return s + dots + top;
    };
    return ender({ w: len, d: draw });
  };
  /* the last resort: the done and to-go counts at the rail's ends, its stretches stations alone */
  const endMins = runs.map((r) => (!r.n ? 0 : r.bead ? beadW(r.n) + 10 : short ? r.n * TIGHT : PITCH + 2)), need = endMins.reduce((s, x) => s + x, 0);
  const ends = (L) => {
    const len = Math.max(need, L), ws = allot(len, runs.map((r) => r.n), endMins);
    const unit = unitOf(ws.reduce((s, w, i) => s + (runs[i].bead ? 0 : w), 0) / Math.max(1, flatN));
    const a = String(t.done), z = String(t.togo), aw = t.done ? mw(a, ESZ, 600) + 7 : 0, zw = t.togo ? mw(z, ESZ, 600) + 7 : 0;
    const draw = (x0, cy) => {
      const x = x0 + aw, up = cy - 2.6, dn = cy + 2.6, holes = [];
      let s = '', at = x, dots = '', top = '';
      runs.forEach((r, i) => {
        const w = ws[i];
        if (!r.n) return;
        if (r.key === 'done') s += line(at, up, at + w, up, 'greenRail') + line(at, dn, at + w, dn, 'greenRail');
        if (r.bead) top += bead(r, w, at, cy);
        else {
          const k = Math.max(1, Math.round(r.n / unit)), pk = k - pinks(r.key === 'done', k, unit);
          for (let j = 0; j < k; j++) dots += last(r.key, j, k, at + ((j + 0.5) * w) / k, cy, holes, r.key === 'done', j >= pk);
        }
        at += w;
      });
      s = seg(x, x + len, holes, up, 'surf3') + seg(x, x + len, holes, dn, 'surf3') + s;
      return (aw ? T(x0, bl(cy, ESZ), a, { size: ESZ, wt: 600, ink: 'green' }) : '') + s + dots + top
        + (zw ? T(x + len + 7, bl(cy, ESZ), z, { size: ESZ, wt: 600, ink: 'dim' }) : '');
    };
    return ender({ w: aw + len + zw, d: draw });
  };
  const plates = (words) => ['done', 'togo'].reduce((s, k) => s + (t[k] ? plate(k, words).w + 2 * G : 0), 0);
  const lenOf = (each, most, words) => Math.min(beads + plates(words) + flatN * each, most + plates(words));
  const frac = t.done + t.review + '/' + t.total;
  /* the words go first, then the rail steps to its share, its least, the counts at its ends, the done fraction alone */
  const forms = [
    form(true, lenOf(14, room * 0.55, true)),
    form(false, lenOf(11, Math.min(room * 0.42, 440), false)),
    form(false, lenOf(9, Math.min(room * 0.3, 220), false)),
    form(false, 0),
    ends(0),
    { w: mw(frac, ESZ, 600) + (t.locked ? 4 + LOCK_W : 0), d: (x, cy) => T(x, bl(cy, ESZ), frac, { size: ESZ, wt: 600, ink: 'rest' })
      + (t.locked ? padlock(x + mw(frac, ESZ, 600) + 4 + LOCK_HALF, cy) : '') },
    null,
  ];
  /* a rail on a row of its own fills the row with the most words that fit (a name off Array.prototype: the engine freezes it) */
  forms.ownRow = (max) => [true, false].map((wd) => form(wd, Math.min(lenOf(11, 440, wd), Math.floor(max) - 1))).find((f) => f.w <= max)
    || ends(Math.min(beads + flatN * 11, 440, Math.floor(max - ends(0).w + need) - 1));
  return forms;
}

/* the dock's icons from the band's set, Tracks the band's rail flipped so its quiet corner sits under the badge */
const DOCK_ICON = { home: 'tabHome', activity: 'tabActivity', questions: 'tabQuestions', tracks: 'thread', settings: 'tabSettings', guide: 'tabGuide' };

/* Build the header for a pane `width` px wide. The press zones' keys: tab-<id>, board, part-<segment key> */
export function headerPicture({ width, tab = 'home', project = null, folder = '', branch = '', segments = [], mark = null, counts = {}, board = false, tint = null } = {}) {
  const W = Math.max(120, Math.floor(Number(width) || 0));
  const padX = 12, padY = 10, w = W - 2 * padX;
  const seg = (k) => (segments || []).find((s) => s && s.key === k && s.pic) || null;
  const Z = [];
  let b = '';
  const sz = 12.5;
  /* the live mark, its face the questions waiting elsewhere, about the project name's height beside it */
  const ms = 24;
  let tx = 0;
  if (mark && mark.pic) {
    const p = statusPicture(mark.pic, 0), mw0 = (p.width * ms) / p.height;
    b += place(p, 0, 16 - ms / 2, ms / p.height);
    Z.push({ k: 'part-mark', x: -2, y: 16 - ms / 2 - 2, w: mw0 + 4, h: ms + 4 });
    tx = mw0 + 8;
  }
  const room = w - tx;
  /* row one: the project, its branch and folder, the board */
  const name = project && project.name ? String(project.name) : '';
  const tree = project && project.worktree ? 'worktree' : '';
  const projF = (s, tag) => ({ w: mw(s, 17, 700) + (tag ? 6 + mw(tag, sz) : 0), d: (x, cy) => T(x, cy + 17 * 0.36, s, { size: 17, wt: 700 }) + (tag ? T(x + mw(s, 17, 700) + 6, bl(cy, sz), tag, { size: sz, ink: 'dim' }) : '') });
  const parts1 = [];
  /* a worktree's tag goes before its name cuts */
  if (name) parts1.push({ key: 'project', forms: [projF(name, tree), ...(tree ? [projF(name, '')] : []), projF(fit(name, 17, 700, 104), ''), projF(fit(name, 17, 700, 64), '')] });
  const iconText = (ic, s, ink, wt) => { const p = icon(ic, ink === 'dim' ? 'dim' : 'rest'); return { w: p.width + 4 + mw(s, sz, wt), d: (x, cy) => place(p, x, cy - 10) + T(x + p.width + 4, bl(cy, sz), s, { size: sz, wt, ink }) }; };
  if (branch) parts1.push({ key: 'branch', forms: [iconText('ldBranch', branch, 'rest', 600), iconText('ldBranch', fit(branch, sz, 600, 90), 'rest', 600)] });
  if (folder) parts1.push({ key: 'folder', forms: [iconText('ldDir', folder, 'dim', 400), iconText('ldDir', fitLeft(folder, sz, 400, 112), 'dim', 400), null] });
  /* below 300 px the board leaves the banner for a seventh slot in the dock */
  const dockBoard = !!board && w < 300;
  const out = icon('boardOut', 'sky');
  const boardC = { key: 'board', forms: [
    { w: mw('board', sz) + 35, k: 'board', d: (x, cy) => rect(x, cy - 12, mw('board', sz) + 35, 24, 12, 'surf') + T(x + 11, bl(cy, sz), 'board', { size: sz, ink: 'sky' }) + place(out, x + 14 + mw('board', sz), cy - 10) },
    { w: 26, k: 'board', d: (x, cy) => rect(x, cy - 12, 26, 24, 12, 'surf') + place(out, x + 13 - out.width / 2, cy - 10) }] };
  b += paint(row(parts1, board && !dockBoard ? [boardC] : [], room, ['folder', 'folder', 'board', 'branch', 'project', 'project', 'project'], 10), tx, room, 16, Z);
  /* row two from the card's left edge: the held track and the task in hand, their names cut to the room the ids leave in
     the band's order: the task's down to a few words, then the track's, then the task keeps its id */
  let y = 38;
  const thread = seg('thread'), task = seg('task');
  if (thread || task) {
    const parts2 = [], names = [];
    if (thread) {
      const id = String(thread.id || ''), tn = String(thread.name || thread.text || '');
      const trF = (s) => ({ w: mw(id, sz, 600) + (s ? 6 + mw(s, sz) : 0), k: 'part-thread', d: (x, cy) => T(x, bl(cy, sz), id, { size: sz, wt: 600, ink: 'sky' }) + (s ? T(x + mw(id, sz, 600) + 6, bl(cy, sz), s, { size: sz, ink: 'rest' }) : '') });
      names.push({ key: 'track', s: tn, fixed: trF('').w + 6, make: trF });
    }
    if (task) {
      const id = String(task.id || ''), more = Number(task.more) > 0 ? ' +' + task.more : '', tn = String(task.name || '');
      const step = icon('step', 'dim');
      const tkF = (s) => ({ w: step.width + 4 + mw(id, sz, 600) + (s ? 5 + mw(s, sz) : 0) + (more ? mw(more, sz) : 0), k: 'part-task',
        d: (x, cy) => { const x2 = x + step.width + 4 + mw(id, sz, 600); return place(step, x, cy - 10) + T(x + step.width + 4, bl(cy, sz), id, { size: sz, wt: 600, ink: 'rest' })
          + (s ? T(x2 + 5, bl(cy, sz), s, { size: sz, ink: 'dim' }) : '') + (more ? T(x2 + (s ? 5 + mw(s, sz) : 0), bl(cy, sz), more, { size: sz, ink: 'dim' }) : ''); } });
      names.push({ key: 'task', s: tn, fixed: tkF('').w + 5, make: tkF });
    }
    const gap2 = 12, least = 36, floor = 64;
    const free = w - names.reduce((s, n) => s + n.fixed, 0) - (names.length - 1) * gap2;
    const full = names.map((n) => (n.s ? mw(n.s, sz) : 0));
    let share = [free];
    if (names.length > 1) {
      const kf = Math.min(full[1], floor);
      share = full[0] + full[1] <= free ? full : free - full[0] >= kf ? [full[0], free - full[0]] : free - kf >= floor ? [free - kf, kf] : [free + 5, 0];
    }
    names.forEach((n, i) => {
      const cut = share[i] >= full[i] ? n.s : share[i] >= least ? fit(n.s, sz, 400, share[i]) : '';
      parts2.push({ key: n.key, forms: [n.make(cut), n.make('')] });
    });
    b += paint(row(parts2, [], w, ['task', 'track'], gap2), 0, w, y, Z);
    y += 20;
  }
  /* row three from the card's left edge: the held track's station rail, with no press of its own (the track's press is
     row two's), then the band's warnings, rings and guard */
  const t = progressOf(thread);
  const rail = t && t.total ? railForms(t, w) : null;
  const x3 = 0, room3 = w;
  const left3 = rail ? [{ key: 'prog', forms: rail }] : [];
  const right3 = () => ['health', 'bypass', 'context', 'hour', 'week', 'guard'].map(seg).filter(Boolean).map((s) => ({ key: s.key, forms: partForms(s, sz) }));
  /* the rail's words go, the rings lose their figures, the rail steps to its share, the bypass keeps its time left, the rail
     steps to its least, its ends, its fraction, then the warnings keep their pictures; where the rail would be no more than
     its fraction it takes a row of its own over the rings */
  const steps = ['prog', 'week', 'hour', 'context', 'prog', 'bypass', 'prog', 'prog', 'prog', 'health', 'bypass', 'prog'];
  const r3 = row(left3, right3(), room3, steps, 12, 14);
  const alone = rail && r3.at('prog') >= rail.length - 2 && [rail.ownRow(room3)].find((f) => f.w <= room3);
  if (alone) { b += alone.d(x3, y); y += 20; b += paint(row([], right3(), room3, steps, 12, 14), x3, room3, y, Z); }
  else b += paint(r3, x3, room3, y, Z);
  /* the dock: a slot a tab, the shown one filled, each badge the count it carries */
  const y2 = y + 16, slot = w / (dockBoard ? 7 : 6), words = PANE_TABS.every(([, l]) => mw(l, 11, 600) <= slot - 4), H2 = words ? 46 : 34;
  const agents = seg('agents'), shelf = seg('shelf');
  const q = Number(counts.questions) || 0;
  const badgeOf = { questions: q ? [q, Number(counts.blocking) > 0 ? 'amber' : 'sky'] : null,
    activity: agents && Number(agents.pic.label) > 0 ? [agents.pic.label, 'sky'] : null,
    tracks: shelf && !shelf.empty && Number(shelf.pic.label) > 0 ? [shelf.pic.label, 'sky'] : null };
  PANE_TABS.forEach(([id, label], i) => {
    const on = id === tab, cx = i * slot + slot / 2;
    if (on) b += rect(i * slot + 3, y2, slot - 6, H2, 11, 'surf3');
    const p = icon(DOCK_ICON[id], on ? 'text' : 'rest');
    const k = 18 / 15, iw = p.width * k, iy = words ? y2 + 5 : y2 + (H2 - 24) / 2;
    b += place(p, cx - iw / 2, iy, k, id === 'tracks');
    const bd = badgeOf[id];
    if (bd) b += badge(cx + 9, iy + 4, bd[0], bd[1], on ? 'rimOn' : 'rim');
    if (words) b += T(cx, y2 + H2 - 8, label, { size: 11, wt: on ? 600 : 400, ink: on ? 'text' : 'dim', anchor: 'middle' });
    Z.push({ k: 'tab-' + id, x: i * slot + 3, y: y2, w: slot - 6, h: H2 });
  });
  if (dockBoard) {
    const k = 16 / 15;
    b += place(out, 6 * slot + slot / 2 - (out.width * k) / 2, y2 + (H2 - 20 * k) / 2, k);
    Z.push({ k: 'board', x: 6 * slot + 3, y: y2, w: slot - 6, h: H2 });
  }
  const H = Math.ceil(y2 + H2 + 2 * padY);
  /* the ground: the band colour's tint where one is set, else the mark's gradient washed thin */
  const ground = tint ? '<rect x="0" y="0" width="' + W + '" height="' + H + '" rx="12" fill="' + esc(tint) + '"/>'
    : '<defs><linearGradient id="hwash" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3ACFFF" class="hw0"/><stop offset=".55" stop-color="#9B91FF" class="hw1"/>'
      + '<stop offset="1" stop-color="#FF62C4" class="hw2"/></linearGradient></defs><rect x="0" y="0" width="' + W + '" height="' + H + '" rx="12" fill="url(#hwash)"/>'
      + rect(0.5, 0.5, W - 1, H - 1, 12, '', 'faint');
  const body = ground + '<g transform="translate(' + padX + ' ' + padY + ')">' + b + '</g>';
  const source = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + style(body) + body + '</svg>';
  const alt = 'AskerDo pane header' + (name ? ': ' + name : '') + (branch ? ' on ' + branch : '') + ', the ' + (PANE_TABS.find(([id]) => id === tab) || [, 'Home'])[1] + ' tab shown'
    + (q ? ', ' + q + (q === 1 ? ' question' : ' questions') + (Number(counts.blocking) > 0 ? ', ' + counts.blocking + ' blocking' : '') : '')
    /* the rail's four counts, which a picture's figures cannot say to a reader */
    + (rail ? '; the track ' + t.done + ' reviewed, ' + t.review + ' to review, ' + t.work + ' in hand, ' + t.togo + ' to go' + (t.locked ? ', the finish held on a review' : '') : '');
  return { source, width: W, height: H, alt, zones: Z.map((z) => ({ ...z, x: r2(z.x + padX), y: r2(z.y + padY), w: r2(z.w), h: r2(z.h) })) };
}

/* the folder as the header shows it: the path in its own separators */
export const headerFolder = (root) => String(root || '').split('/').join(/^[a-z]:/i.test(String(root || '')) ? BS : '/');
