import type { Look } from "./marketing/looks";
import type { Style } from "./marketing/styles";
import type { Word } from "./marketing/timing";

/** Draws every frame of an ad on a canvas: moving backgrounds, the product cut out of its photo, close-ups, lists, comparisons, captions and the ending. */
export type G = CanvasRenderingContext2D;
export type Pic = { w: number; h: number; img: CanvasImageSource; /** The product without its background, when the photo allows it. */ cut: { w: number; h: number; img: HTMLCanvasElement } | null };
export interface Shot { n: number; look: Look; show: string; points: string[]; pic: number; clip: CanvasImageSource | null }
export interface Stage { W: number; H: number; style: Style; face: string; pics: Pic[]; product: string; cta: string }

const INK = "#0e0e18", TAU = Math.PI * 2, clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x)), smooth = (x: number) => { x = clamp(x); return x * x * (3 - 2 * x); };
/** Quick, a little too far, then back: how things land on screen. */
const spring = (t: number, soft = false) => (t <= 0 ? 0 : soft ? 1 - Math.exp(-3.2 * t) : 1 - Math.exp(-9 * t) * Math.cos(13 * t));
const light = (h: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); return r * 0.3 + g * 0.59 + b * 0.11 > 150; };
const alpha = (h: string, a: number) => h + Math.round(clamp(a) * 255).toString(16).padStart(2, "0");
const rnd = (n: number) => { const x = Math.sin(n * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };

/** Where things go for each picture shape. */
export function plan(W: number, H: number) {
  const r = W / H; if (r > 1.3) return { u: 0.86, head: { x: W * 0.7, y: H * 0.22, w: W * 0.5 }, box: { x: W * 0.3, y: H * 0.47, w: W * 0.4, h: H * 0.68 }, cap: { x: W / 2, y: H * 0.9, w: W * 0.8 }, cta: { x: W * 0.7, y: H * 0.66 }, list: { x: W * 0.52, y: H * 0.4, w: W * 0.42 }, wide: true };
  if (r > 0.95) return { u: 0.8, head: { x: W / 2, y: H * 0.115, w: W * 0.88 }, box: { x: W / 2, y: H * 0.5, w: W * 0.6, h: H * 0.5 }, cap: { x: W / 2, y: H * 0.885, w: W * 0.88 }, cta: { x: W / 2, y: H * 0.88 }, list: { x: W * 0.14, y: H * 0.54, w: W * 0.74 }, wide: false };
  if (r > 0.7) return { u: 0.88, head: { x: W / 2, y: H * 0.105, w: W * 0.88 }, box: { x: W / 2, y: H * 0.48, w: W * 0.68, h: H * 0.5 }, cap: { x: W / 2, y: H * 0.86, w: W * 0.88 }, cta: { x: W / 2, y: H * 0.87 }, list: { x: W * 0.13, y: H * 0.55, w: W * 0.76 }, wide: false };
  return { u: 1, head: { x: W / 2, y: H * 0.155, w: W * 0.87 }, box: { x: W / 2, y: H * 0.45, w: W * 0.78, h: H * 0.42 }, cap: { x: W / 2, y: H * 0.775, w: W * 0.88 }, cta: { x: W / 2, y: H * 0.87 }, list: { x: W * 0.12, y: H * 0.5, w: W * 0.78 }, wide: false };
}

/** Cuts the product out when it stands on a plain, even background, like most shop photos. Returns null when it isn't sure: then the whole photo is used. */
export function cutOut(img: CanvasImageSource, w: number, h: number): Pic["cut"] {
  const k = Math.min(1, 900 / Math.max(w, h)), W = Math.max(2, Math.round(w * k)), H = Math.max(2, Math.round(h * k)), c = document.createElement("canvas"); c.width = W; c.height = H; const g = c.getContext("2d", { willReadFrequently: true })!; g.drawImage(img, 0, 0, W, H); const d = g.getImageData(0, 0, W, H), p = d.data, N = W * H;
  const edge: number[] = []; for (let x = 0; x < W; x += 3) edge.push(x, (H - 1) * W + x); for (let y = 0; y < H; y += 3) edge.push(y * W, y * W + W - 1);
  const mid = (o: number) => edge.map((i) => p[i * 4 + o]).sort((a, b) => a - b)[edge.length >> 1], B = [mid(0), mid(1), mid(2)], far = (i: number) => Math.max(Math.abs(p[i * 4] - B[0]), Math.abs(p[i * 4 + 1] - B[1]), Math.abs(p[i * 4 + 2] - B[2]));
  if (edge.filter((i) => far(i) < 20).length < edge.length * 0.86) return null;
  const out = new Uint8Array(N), q = new Int32Array(N); let a = 0, b = 0; const add = (i: number) => { if (!out[i] && far(i) < 22) { out[i] = 1; q[b++] = i; } }; for (let x = 0; x < W; x++) { add(x); add((H - 1) * W + x); } for (let y = 0; y < H; y++) { add(y * W); add(y * W + W - 1); }
  while (a < b) { const i = q[a++], x = i % W; if (x) add(i - 1); if (x < W - 1) add(i + 1); if (i >= W) add(i - W); if (i < N - W) add(i + W); }
  const kept = 1 - b / N; if (kept < 0.04 || kept > 0.86) return null;
  let x0 = W, x1 = 0, y0 = H, y1 = 0; const rows = new Int32Array(H), cols = new Int32Array(W); for (let i = 0; i < N; i++) if (!out[i]) { rows[(i / W) | 0]++; cols[i % W]++; }
  for (let y = 0; y < H; y++) if (rows[y] > 3) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); } for (let x = 0; x < W; x++) if (cols[x] > 3) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1; if (cw < 40 || ch < 40 || (kept * N) / (cw * ch) < 0.3) return null; // more hole than product: a white thing on white
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = y * W + x; if (out[i]) { p[i * 4 + 3] = 0; continue; } let near = 0; for (let j = -2; j <= 2; j++) for (let m = -2; m <= 2; m++) { const yy = y + j, xx = x + m; if (yy < 0 || xx < 0 || yy >= H || xx >= W || out[yy * W + xx]) near++; } if (near) p[i * 4 + 3] = Math.round(255 * clamp((far(i) - 14) / 60, 1 - near / 14, 1) * clamp(1.25 - near / 20)); }
  g.putImageData(d, 0, 0); const r = document.createElement("canvas"); r.width = cw; r.height = ch; r.getContext("2d")!.drawImage(c, x0, y0, cw, ch, 0, 0, cw, ch); return { w: cw, h: ch, img: r };
}

const cover = (g: G, img: CanvasImageSource, w: number, h: number, X: number, Y: number, W: number, H: number, zoom = 1, fx = 0.5, fy = 0.5) => { const s = Math.max(W / w, H / h) * zoom, sw = W / s, sh = H / s; g.drawImage(img, clamp(fx * w - sw / 2, 0, w - sw), clamp(fy * h - sh / 2, 0, h - sh), sw, sh, X, Y, W, H); };
const size = (c: CanvasImageSource) => [(c as HTMLCanvasElement).width, (c as HTMLCanvasElement).height] as const;

/** A soft, dark copy of the photo behind it. Made by shrinking it and stretching it again, because not every phone can blur on a canvas. */
const tiny = new WeakMap<Pic, HTMLCanvasElement>();
function soft(g: G, p: Pic, W: number, H: number) { let c = tiny.get(p); if (!c) { const a = document.createElement("canvas"); a.width = 48; a.height = Math.max(8, Math.round((48 * p.h) / p.w)); const q = a.getContext("2d")!; q.imageSmoothingQuality = "high"; q.drawImage(p.img, 0, 0, a.width, a.height); c = document.createElement("canvas"); c.width = 14; c.height = Math.max(4, Math.round((14 * p.h) / p.w)); const r = c.getContext("2d")!; r.imageSmoothingQuality = "high"; r.drawImage(a, 0, 0, c.width, c.height); tiny.set(p, c); } g.imageSmoothingQuality = "high"; cover(g, c, c.width, c.height, -W * 0.05, -H * 0.05, W * 1.1, H * 1.1, 1.15); g.fillStyle = "#05060c6b"; g.fillRect(-W * 0.1, -H * 0.1, W * 1.2, H * 1.2); }
const bases = new Map<string, HTMLCanvasElement>();
function back(g: G, s: Stage, n: number, t: number, T: number) {
  const { W, H, style: st } = s, key = `${st.id}${W}x${H}${n % 2}`; let b = bases.get(key);
  if (!b) { b = document.createElement("canvas"); b.width = W; b.height = H; const q = b.getContext("2d")!, f = q.createLinearGradient(n % 2 ? W : 0, 0, n % 2 ? 0 : W, H); f.addColorStop(0, st.bg[0]); f.addColorStop(1, st.bg[1]); q.fillStyle = f; q.fillRect(0, 0, W, H); bases.set(key, b); } g.drawImage(b, 0, 0);
  const m = Math.max(W, H), glow = (x: number, y: number, r: number, c: string, a: number) => { const f = g.createRadialGradient(x, y, 0, x, y, r); f.addColorStop(0, alpha(c, a)); f.addColorStop(1, alpha(c, 0)); g.fillStyle = f; g.fillRect(x - r, y - r, r * 2, r * 2); };
  if (st.back === "rays") { g.save(); g.translate(W / 2, H * 0.46); g.rotate(T * 0.22); g.fillStyle = alpha("#ffffff", 0.13); for (let i = 0; i < 12; i++) { g.rotate(TAU / 12); g.beginPath(); g.moveTo(0, 0); g.lineTo(m * 1.2, -m * 0.13); g.lineTo(m * 1.2, m * 0.13); g.fill(); } g.restore(); glow(W / 2, H * 0.46, m * 0.42, st.blob, 0.55); }
  else if (st.back === "spot") { const y = plan(W, H).box.y, x = plan(W, H).box.x; glow(x + W * 0.05 * Math.sin(T * 0.35 + n), y, m * 0.36, "#dfe6ff", 0.42); glow(x + W * 0.24 * Math.cos(T * 0.25 + n), y * 0.8, m * 0.3, st.blob, 0.26); }
  else if (st.back === "clean") { glow(W * (0.4 + 0.1 * Math.sin(T * 0.3)), H * 0.35, m * 0.6, "#ffffff", 0.85); g.fillStyle = alpha(st.hot, 0.07); g.beginPath(); g.arc(W * 0.5, H * 0.46, m * (0.24 + 0.012 * Math.sin(T)), 0, TAU); g.fill(); }
  else { for (let i = 0; i < 4; i++) glow(W * (rnd(i + n * 7) + 0.09 * Math.sin(T * 0.5 + i * 2)), H * (rnd(i + n * 7 + 40) + 0.06 * Math.cos(T * 0.42 + i)), m * (0.24 + 0.14 * rnd(i + 3)), st.blob, 0.5); g.strokeStyle = alpha("#ffffff", 0.16); g.lineWidth = 5; for (let i = 0; i < 2; i++) { g.beginPath(); g.arc(W * (n % 2 ? 0.95 : 0.05), H * (0.24 + i * 0.5), m * (0.07 + 0.05 * i) + 16 * Math.sin(T + i), 0, TAU); g.stroke(); } }
  if (st.back !== "clean") for (let i = 0; i < 16; i++) { const z = rnd(i + 90), y = (((rnd(i + 20) - T * (0.02 + 0.05 * z)) % 1) + 1) % 1; g.fillStyle = alpha("#ffffff", 0.1 + 0.25 * z); g.beginPath(); g.arc(W * rnd(i + 60) + 18 * Math.sin(T + i), H * y, (st.back === "spot" ? 2 : 3) + 5 * z, 0, TAU); g.fill(); }
}
function product(g: G, s: Stage, pic: Pic, x: number, y: number, w: number, h: number, t: number, T: number, o: { turn?: number; from?: number; big?: number } = {}) {
  const slow = s.style.move === "slow", e = spring(t, slow), z = (slow ? 0.86 + 0.14 * e : 0.45 + 0.55 * e) * (o.big ?? 1) * (1 + 0.012 * t), bob = Math.sin(T * 1.7) * h * 0.012, tilt = (o.turn ?? 0) + (slow ? 0 : (1 - e) * 0.3 * (o.from ?? 1)) + 0.018 * Math.sin(T * 1.2);
  const c = pic.cut; if (c) {
    const k = Math.min(w / c.w, h / c.h) * z, cw = c.w * k, ch = c.h * k; g.save(); g.fillStyle = "#000000"; g.globalAlpha = 0.2 * clamp(e); const f = g.createRadialGradient(0, 0, 0, 0, 0, 1); f.addColorStop(0, "#000000ff"); f.addColorStop(1, "#00000000"); g.translate(x, y + ch / 2 + h * 0.035); g.scale(cw * 0.52, h * 0.045); g.fillStyle = f; g.beginPath(); g.arc(0, 0, 1, 0, TAU); g.fill(); g.restore();
    g.save(); g.translate(x + (o.from ?? 0) * (1 - e) * w * 0.5, y + bob); g.rotate(tilt); g.imageSmoothingQuality = "high"; g.drawImage(c.img, -cw / 2, -ch / 2, cw, ch);
    // A band of light runs over it once.
    g.restore(); return;
  }
  const side = Math.min(w, h * 1.05), pw = side * z * Math.min(1, (pic.w / pic.h) * 1.0), ph = side * z * Math.min(1, pic.h / pic.w); g.save(); g.translate(x + (o.from ?? 0) * (1 - e) * w * 0.6, y + bob); g.rotate(tilt - 0.03); g.shadowColor = "#00000073"; g.shadowBlur = 50; g.shadowOffsetY = 26; g.fillStyle = "#fff"; g.beginPath(); g.roundRect(-pw / 2 - 12, -ph / 2 - 12, pw + 24, ph + 24, 44); g.fill(); g.shadowColor = "transparent"; g.beginPath(); g.roundRect(-pw / 2, -ph / 2, pw, ph, 34); g.clip(); cover(g, pic.img, pic.w, pic.h, -pw / 2, -ph / 2, pw, ph, 1.04 + 0.03 * t); g.restore();
}
const pen = (g: G, px: number, face: string) => { g.font = `${px}px "${face}"`; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.lineJoin = "round"; g.miterLimit = 2; };
type Bit = { text: string; colour: string; now?: boolean };
function wrap(g: G, words: Bit[], wide: number) { const rows: Bit[][] = [[]], w = (r: Bit[]) => g.measureText(r.map((x) => x.text).join(" ")).width; for (const x of words) { const r = rows.at(-1)!; if (r.length && w([...r, x]) > wide) rows.push([x]); else r.push(x); } return rows.map((r) => ({ r, w: w(r) })); }
/** Shrinks big words until they fit. */
function fit(g: G, words: Bit[], face: string, px: number, wide: number, most: number) { for (;;) { pen(g, px, face); const rows = wrap(g, words, wide); if ((rows.length <= most && rows.every((r) => r.w <= wide)) || px < 34) return { rows, px }; px *= 0.92; } }
function write(g: G, s: Stage, rows: ReturnType<typeof wrap>, px: number, x: number, y: number, how: Style["words"], o: { scale?: number; fade?: number; onDark?: boolean } = {}) {
  const hi = px * 1.17, top = y - ((rows.length - 1) * hi) / 2, gap = g.measureText(" ").width; g.save(); g.globalAlpha *= clamp(o.fade ?? 1); g.translate(x, y); g.scale(o.scale ?? 1, o.scale ?? 1); g.translate(-x, -y);
  if (how === "box") rows.forEach(({ w }, n) => { g.fillStyle = "#ffffff"; g.beginPath(); g.roundRect(x - w / 2 - px * 0.32, top + n * hi - px * 0.62, w + px * 0.64, hi + 1, px * 0.22); g.fill(); });
  for (const pass of how === "pop" ? [0, 1] : [1]) rows.forEach(({ r, w }, n) => { let at = x - w / 2; const base = top + n * hi + px * 0.34; for (const b of r) { const bw = g.measureText(b.text).width; if (!pass) { g.strokeStyle = INK; g.lineWidth = px * 0.18; g.strokeText(b.text, at, base + px * 0.03); } else { if (how === "box") { if (b.now) { g.fillStyle = s.style.hot; g.beginPath(); g.roundRect(at - px * 0.1, base - px * 0.86, bw + px * 0.2, px * 1.08, px * 0.16); g.fill(); } g.fillStyle = "#11131a"; } else { if (how === "clean" && !(o.onDark === false)) { g.shadowColor = "#000000b0"; g.shadowBlur = px * 0.32; } g.fillStyle = b.colour; } g.fillText(b.text, at, base); g.shadowColor = "transparent"; } at += bw + gap; } }); g.restore();
}
const shake = (st: Style, T: number) => (st.move === "hand" ? { x: 9 * Math.sin(T * 2.3) + 6 * Math.sin(T * 5.1 + 1), y: 8 * Math.sin(T * 1.9 + 2) + 5 * Math.sin(T * 4.3), r: 0.006 * Math.sin(T * 1.6) } : { x: 0, y: 0, r: 0 });

/** Everything in a scene except its words. t = seconds into the scene, L = its length, T = seconds into the ad. */
export function scene(g: G, s: Stage, c: Shot, t: number, L: number, T: number) {
  const { W, H, style: st, pics } = s, a = plan(W, H), pic = pics[c.pic % pics.length], p = clamp(t / L), sh = shake(st, T), punch = st.move === "punch" ? 0.1 * Math.exp(-t * 7) : 0; g.save(); g.translate(W / 2 + sh.x, H / 2 + sh.y); g.rotate(sh.r); const z = 1 + punch + (st.move === "hand" ? 0.03 : 0); g.scale(z, z); g.translate(-W / 2, -H / 2);
  if (c.clip) { const [w, h] = size(c.clip); cover(g, c.clip, w, h, 0, 0, W, H, 1.02 + 0.04 * p); shade(g, W, H, 0.34); }
  else if (c.look === "photo" || (c.look === "close" && !pic.cut)) { const k = c.n % 2 ? 1 - p : p, f = [[0.42, 0.4], [0.6, 0.55], [0.5, 0.35], [0.45, 0.62]][c.n % 4], deep = c.look === "close" ? 1.35 : 1.04; if (a.wide || pic.w / pic.h > (W / H) * 1.25) { soft(g, pic, W, H); const q = (a.wide ? W * 0.52 : Math.min(W * 0.96, H * 0.96)) * (1 + 0.07 * k), hh = Math.min(q * (pic.h / pic.w), H * (a.wide ? 0.7 : 0.9)), ww = hh * (pic.w / pic.h), px = a.wide ? W * 0.31 : W / 2; g.save(); g.shadowColor = "#00000080"; g.shadowBlur = 60; g.shadowOffsetY = 20; g.beginPath(); g.roundRect(px - ww / 2, a.box.y - hh / 2 + H * 0.015, ww, hh, 36); g.fill(); g.clip(); cover(g, pic.img, pic.w, pic.h, px - ww / 2, a.box.y - hh / 2 + H * 0.015, ww, hh, 1.03 + (c.look === "close" ? 0.22 : 0.12) * k, 0.5, 0.5); g.restore(); } else cover(g, pic.img, pic.w, pic.h, 0, 0, W, H, deep + 0.16 * k, f[0] + 0.05 * p, f[1]); shade(g, W, H, 0.4); }
  else {
    back(g, s, c.n, t, T);
    if (c.look === "close") { const k = pic.cut!, big = Math.max(W / k.w, (H * 0.62) / k.h) * (st.move === "slow" ? 1.02 : 1.12) * (1 + 0.12 * p), fitted = a.wide ? Math.min(big, (H * 1.55 * (1 + 0.1 * p)) / k.h) : big, dir = c.n % 2 ? 1 : -1; g.save(); g.translate((a.wide ? a.box.x : W / 2) + dir * W * (a.wide ? 0.05 : 0.13) * (0.5 - p), a.box.y + H * 0.035 * (p - 0.5)); g.rotate(dir * (0.05 - 0.05 * p)); g.imageSmoothingQuality = "high"; g.globalAlpha = smooth(t / 0.16); g.drawImage(k.img, (-k.w * fitted) / 2, (-k.h * fitted) / 2, k.w * fitted, k.h * fitted); g.restore(); shade(g, W, H, 0.42); }
    else if (c.look === "split") split(g, s, c, pic, a, t, T);
    else if (c.look === "points" && c.points.length) list(g, s, c, pic, a, t, T);
    else if (c.look === "burst") { const each = L < 1.9 ? 0.42 : 0.55, k = Math.min(Math.floor(t / each), Math.max(3, Math.floor(L / each) - 1)), at = t - k * each, q = pics[(c.pic + k) % pics.length]; ring(g, a.box.x, a.box.y, Math.min(a.box.w, a.box.h) * (0.35 + 0.8 * at), st.hot, 1 - at * 1.9); product(g, s, q, a.box.x, a.box.y, a.box.w, a.box.h, at + 0.03, T, { turn: [-0.12, 0.1, -0.05, 0.14, 0][k % 5], from: 0, big: [0.92, 1.12, 1, 1.18, 1.05][k % 5] }); if (at < 0.07 && k) { g.fillStyle = alpha("#ffffff", 0.5 * (1 - at / 0.07)); g.fillRect(-W, -H, W * 3, H * 3); } }
    else { const end = c.look === "end", other = !end && pics.length > 1 && !pic.cut ? pics[(c.pic + 1) % pics.length] : null; if (other) product(g, s, other, a.box.x + a.box.w * 0.2, a.box.y - a.box.h * 0.1, a.box.w * 0.7, a.box.h * 0.7, t - 0.16, T + 2, { turn: 0.13, from: 1 }); ring(g, a.box.x, a.box.y, Math.min(a.box.w, a.box.h) * (0.3 + 0.9 * smooth(t / 0.7)), st.back === "clean" ? st.hot : "#ffffff", 0.7 * (1 - smooth(t / 0.7))); product(g, s, pic, a.box.x, end ? a.box.y + (a.wide ? 0 : H * 0.015) : a.box.y, a.box.w * (end ? 0.94 : 1.04), a.box.h * (end ? 0.94 : 1.06), t, T, { from: c.n % 2 ? 1 : -1, turn: c.n % 2 ? 0.05 : -0.05 }); }
  }
  g.restore();
  if (st.back === "spot") { g.fillStyle = "#000"; const b = H * (a.wide ? 0.075 : 0.045); g.fillRect(0, 0, W, b); g.fillRect(0, H - b, W, b); }
}
function shade(g: G, W: number, H: number, a: number) { const f = g.createLinearGradient(0, 0, 0, H); f.addColorStop(0, alpha("#05060c", a * 1.1)); f.addColorStop(0.3, alpha("#05060c", 0)); f.addColorStop(0.58, alpha("#05060c", 0)); f.addColorStop(1, alpha("#05060c", a * 1.5)); g.fillStyle = f; g.fillRect(-W * 0.1, -H * 0.1, W * 1.2, H * 1.2); }
function ring(g: G, x: number, y: number, r: number, c: string, a: number) { if (a <= 0.02) return; g.strokeStyle = alpha(c, a); g.lineWidth = 14 * clamp(a) + 2; g.beginPath(); g.arc(x, y, Math.max(1, r), 0, TAU); g.stroke(); }
function mark(g: G, x: number, y: number, r: number, good: boolean, z: number, hot: string) { g.save(); g.translate(x, y); g.scale(z, z); g.fillStyle = good ? "#1fbf75" : "#e5484d"; g.beginPath(); g.arc(0, 0, r, 0, TAU); g.fill(); g.strokeStyle = "#fff"; g.lineWidth = r * 0.24; g.lineCap = "round"; g.lineJoin = "round"; g.beginPath(); if (good) { g.moveTo(-r * 0.42, r * 0.02); g.lineTo(-r * 0.1, r * 0.34); g.lineTo(r * 0.44, -r * 0.32); } else { g.moveTo(-r * 0.34, -r * 0.34); g.lineTo(r * 0.34, r * 0.34); g.moveTo(r * 0.34, -r * 0.34); g.lineTo(-r * 0.34, r * 0.34); } g.stroke(); g.restore(); }
function list(g: G, s: Stage, c: Shot, pic: Pic, a: ReturnType<typeof plan>, t: number, T: number) {
  const { H, style: st } = s, tall = !a.wide, px = 58 * a.u, row = px * 2.05, pts = c.points.slice(0, 3); product(g, s, pic, a.box.x, tall ? a.box.y - H * 0.105 : a.box.y, a.box.w * (tall ? 0.72 : 1), a.box.h * (tall ? 0.56 : 1), t, T, { from: -1 });
  pts.forEach((x, i) => { const e = spring(t - 0.35 - i * 0.5, st.move === "slow"); if (e <= 0) return; const y = a.list.y + row * (i + 0.5) + (tall ? H * 0.012 : 0); g.save(); g.globalAlpha = clamp(e); g.translate((1 - e) * -120, 0); g.fillStyle = st.back === "clean" ? "#ffffff" : alpha("#ffffff", 0.95); g.shadowColor = "#00000038"; g.shadowBlur = 24; g.shadowOffsetY = 8; g.beginPath(); g.roundRect(a.list.x, y - row * 0.42, a.list.w, row * 0.84, row * 0.42); g.fill(); g.shadowColor = "transparent"; mark(g, a.list.x + row * 0.44, y, row * 0.27, true, clamp(spring(t - 0.5 - i * 0.5), 0, 1.3), st.hot); const f = fit(g, [{ text: x, colour: INK }], s.face, px, a.list.w - row * 1.15, 1); pen(g, f.px, s.face); g.fillStyle = "#14172a"; g.fillText(x, a.list.x + row * 0.88, y + f.px * 0.34); g.restore(); });
}
function split(g: G, s: Stage, c: Shot, pic: Pic, a: ReturnType<typeof plan>, t: number, T: number) {
  const { W, H, style: st } = s, side = a.wide, open = smooth((t - 0.75) / 0.45), old = c.points[0] ?? "The old way", now = c.points[1] ?? "With this", px = 82 * a.u;
  // First only the old way, in grey. Then the new one opens next to it. The old side has no picture, because there is no real one.
  g.fillStyle = "#3b3f49"; g.fillRect(0, 0, W, H); g.fillStyle = "#ffffff0d"; for (let i = -10; i < 40; i++) { g.save(); g.translate(i * 90 + ((T * 12) % 90), 0); g.rotate(0.5); g.fillRect(0, -H, 34, H * 3); g.restore(); }
  const A = side ? { x: W * (0.5 - 0.25 * open), y: H * 0.45 } : { x: W / 2, y: H * (0.47 - 0.2 * open) }; mark(g, A.x, A.y - px * 1.25, px * 0.72, false, clamp(spring(t), 0, 1.3), st.hot); const f = fit(g, old.split(" ").map((text) => ({ text, colour: "#ffffff" })), s.face, px, side ? W * 0.42 : W * 0.8, 2); write(g, s, f.rows, f.px, A.x, A.y + px * 0.35, "pop", { scale: clamp(spring(t - 0.08), 0, 1.2) });
  if (open > 0) { g.save(); g.beginPath(); if (side) g.rect(W - (W / 2) * open, 0, W, H); else g.rect(0, H - H * 0.58 * open, W, H); g.clip(); back(g, s, c.n, t, T); const q = side ? { x: W * 0.75, y: H * 0.5, w: W * 0.36, h: H * 0.56 } : { x: W / 2, y: H * 0.625, w: W * 0.6, h: H * 0.24 }; product(g, s, pic, q.x, q.y, q.w, q.h, t - 0.9, T, { from: 0 }); const n = fit(g, now.split(" ").map((text) => ({ text, colour: "#ffffff" })), s.face, px * 0.9, side ? W * 0.4 : W * 0.74, 1); const e = spring(t - 1.15); if (e > 0) { const ny = side ? H * 0.16 : H * 0.475; write(g, s, n.rows, n.px, q.x + px * 0.5, ny, "pop", { scale: clamp(e, 0, 1.2) }); mark(g, q.x + px * 0.5 - n.rows[0].w / 2 - px * 0.75, ny, px * 0.44, true, clamp(e, 0, 1.3), st.hot); } g.restore(); g.fillStyle = st.hot; if (side) g.fillRect(W - (W / 2) * open - 5, 0, 10, H); else g.fillRect(0, H - H * 0.58 * open - 5, W, 10); }
}

/** The words someone is saying, as they say them. */
export function caption(g: G, s: Stage, groups: Word[][], t: number, stop: number, over: { photo: boolean }) {
  const k = groups.findLastIndex((p) => p[0].at <= t); if (k < 0) return; const p = groups[k], end = Math.min(groups[k + 1]?.[0].at ?? Math.min(p.at(-1)!.end + 0.35, stop), stop); if (t >= end) return;
  const a = plan(s.W, s.H), now = p.findLastIndex((w) => w.at <= t), st = s.style, how = st.words, onLight = st.back === "clean" && !over.photo, plain = how === "clean" ? (onLight ? "#171a2b" : "#ffffff") : "#ffffff", f = fit(g, p.map((w, j) => ({ text: how === "pop" && st.id === "viral" ? w.text.toUpperCase() : w.text, colour: j === now && how !== "box" ? (over.photo && !light(st.hot) ? "#ffe08a" : st.hot) : plain, now: j === now })), s.face, (how === "pop" ? 100 : how === "box" ? 76 : 70) * a.u, a.cap.w, 2);
  write(g, s, f.rows, f.px, a.cap.x, a.cap.y, how, { scale: how === "clean" ? 1 : 0.86 + 0.14 * clamp((t - p[0].at) / 0.09), fade: how === "clean" ? (t - p[0].at) / 0.14 : 1, onDark: !onLight });
}
/** Big words at the top, and at the end the name and the button. */
export function headline(g: G, s: Stage, c: Shot, t: number, L: number, last: boolean) {
  const a = plan(s.W, s.H), st = s.style, onLight = st.back === "clean" && !c.clip && c.look !== "photo" && c.look !== "close", plain = onLight ? "#171a2b" : "#ffffff", how = st.words === "clean" ? "clean" : "pop", text = last ? s.product : c.look === "split" ? "" : c.show, d = t - (last ? 0.25 : 0.12);
  if (text && d > 0 && (last || t < L - 0.05)) { const f = fit(g, text.split(/\s+/).map((x) => ({ text: st.id === "viral" ? x.toUpperCase() : x, colour: plain })), s.face, (how === "pop" ? 108 : 92) * a.u, a.head.w, last ? 3 : 2); write(g, s, f.rows, f.px, a.head.x, a.head.y, how, { scale: how === "pop" ? clamp(spring(d), 0, 1.2) : 1, fade: how === "clean" ? d / 0.35 : 1, onDark: !onLight }); }
  if (last && d > 0.5) { const px = 66 * a.u, e = clamp(spring(d - 0.5), 0, 1.25) * (1 + 0.025 * Math.sin((d - 0.5) * 5)); pen(g, px, s.face); const w = g.measureText(s.cta).width + px * 2, h = px * 1.95; g.save(); g.translate(a.cta.x, a.cta.y); g.scale(e, e); g.shadowColor = "#00000059"; g.shadowBlur = 40; g.shadowOffsetY = 14; g.fillStyle = st.hot; g.beginPath(); g.roundRect(-w / 2, -h / 2, w, h, h / 2); g.fill(); g.shadowColor = "transparent"; g.fillStyle = light(st.hot) ? INK : "#fff"; g.fillText(s.cta, -w / 2 + px, px * 0.34); g.restore(); }
}
/** From one scene to the next, in the style's own way. */
export function change(g: G, W: number, H: number, how: string, x: number, a: (g: G) => void, b: (g: G) => void) {
  const moved = (dx: number, dy: number, f: (g: G) => void) => { g.save(); g.beginPath(); g.rect(Math.max(0, dx), Math.max(0, dy), W, H); g.clip(); g.translate(dx, dy); f(g); g.restore(); };
  if (how === "slideup" || how === "smoothup") { moved(0, -H * x, a); moved(0, H * (1 - x), b); } else if (how === "slideleft" || how === "smoothleft") { moved(-W * x, 0, a); moved(W * (1 - x), 0, b); }
  else if (how === "circleopen") { a(g); g.save(); g.beginPath(); g.arc(W / 2, H / 2, (Math.hypot(W, H) / 2) * x, 0, TAU); g.clip(); b(g); g.restore(); } else if (how === "wiperight") { a(g); g.save(); g.beginPath(); g.rect(0, 0, W * x, H); g.clip(); b(g); g.restore(); }
  else { a(g); g.save(); g.globalAlpha = x; b(g); g.restore(); }
}
