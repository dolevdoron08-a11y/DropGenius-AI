import "server-only";
import { spawn } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { env } from "../env";
import { AppError } from "../errors";
import type { Style } from "./styles";
import { CUT, FPS, H, phrases, sceneTimes, spread, W, type Word } from "./timing";

/**
 * Makes the real video file: product photos and clips, moving and cut together, with spoken words shown as they're said, music and voice.
 * Two versions come out of one run: the full ad, and a clean one with no promotional words on it, because TikTok removes videos that have them.
 */
export type { Word } from "./timing";
export { phrases, spread } from "./timing";
export interface Voice { /** 44.1 kHz mono 16-bit samples. */ pcm: Buffer; seconds: number; words: Word[] }
export interface RenderScene { show: string; say: string; image: Buffer | null; clip: Buffer | null; voice: Voice | null }
export interface RenderInput { scenes: RenderScene[]; style: Style; product: string; cta: string; music: "upbeat" | "bounce" | "warm" | "calm" | Buffer | null; art?: string }
export interface Rendered { full: Buffer; clean: Buffer; poster: Buffer; seconds: number }

const assets = () => path.join(/* turbopackIgnore: true */ process.cwd(), "assets");
let found: Promise<string> | null = null;
export const ffmpeg = () => (found ??= (async () => { if (env.ffmpegPath) return env.ffmpegPath; try { const p = (await import("ffmpeg-static")).default as unknown as string | null; if (p) return p; } catch { /* not installed for this machine */ } return "ffmpeg"; })());
export async function run(args: string[], o: { cwd?: string; input?: Buffer; timeoutMs?: number } = {}): Promise<Buffer> {
  const bin = await ffmpeg();
  return new Promise((ok, no) => {
    const p = spawn(bin, ["-hide_banner", "-loglevel", "error", ...args], { cwd: o.cwd }), out: Buffer[] = []; let err = "";
    const t = setTimeout(() => p.kill("SIGKILL"), o.timeoutMs ?? 280_000); p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => (err = (err + d).slice(-3000))); p.stdin.on("error", () => {});
    p.on("error", () => { clearTimeout(t); no(new AppError("The video maker isn't installed on this server. Run npm install again.", 500, "no_ffmpeg")); });
    p.on("close", (c) => { clearTimeout(t); if (c === 0) ok(Buffer.concat(out)); else { console.error("ffmpeg", c, err); no(new AppError("The video couldn't be put together.", 500, "render")); } }); p.stdin.end(o.input);
  });
}
export const toPcm = async (sound: Buffer) => { const dir = await mkdtemp(path.join(os.tmpdir(), "dg-")); try { await writeFile(path.join(dir, "in"), sound); return await run(["-i", "in", "-f", "s16le", "-ar", "44100", "-ac", "1", "-"], { cwd: dir, timeoutMs: 60_000 }); } finally { await rm(dir, { recursive: true, force: true }); } };

const esc = (s: string) => s.replace(/\\/g, "").replace(/[{}]/g, "").replace(/\r?\n/g, " "), time = (s: number) => { const c = Math.max(0, Math.round(s * 100)); return `${Math.floor(c / 360000)}:${String(Math.floor(c / 6000) % 60).padStart(2, "0")}:${String(Math.floor(c / 100) % 60).padStart(2, "0")}.${String(c % 100).padStart(2, "0")}`; };
const bgr = (hex: string) => `&H00${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase(), dark = (hex: string) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.3 + g * 0.59 + b * 0.11 < 150; };
function subtitles(i: RenderInput, at: number[], len: number[], total: number, full: boolean) {
  const { style: s } = i, hot = bgr(s.hot), big = 128, rows: string[] = [], add = (layer: number, a: number, b: number, st: string, t: string) => rows.push(`Dialogue: ${layer},${time(a)},${time(b)},${st},,0,0,0,,${t}`), pop = "{\\fscx55\\fscy55\\t(0,110,\\fscx107\\fscy107)\\t(110,190,\\fscx100\\fscy100)}";
  i.scenes.forEach((sc, n) => {
    const base = at[n] + (n ? CUT / 2 : 0.05) + 0.06, words = sc.voice ? sc.voice.words.map((w) => ({ ...w, at: base + w.at, end: base + w.end })) : spread(sc.say, base, at[n] + len[n] - 0.3), groups = phrases(words), stop = at[n] + len[n];
    groups.forEach((g, k) => g.forEach((w, j) => { const until = j < g.length - 1 ? g[j + 1].at : Math.min(groups[k + 1]?.[0].at ?? Math.min(w.end + 0.35, stop), stop); if (until > w.at) add(3, w.at, until, "Say", (j === 0 ? "{\\fscx88\\fscy88\\t(0,90,\\fscx100\\fscy100)}" : "") + g.map((x, z) => (z === j ? `{\\1c${hot}&}${esc(x.text)}{\\1c&H00FFFFFF&}` : esc(x.text))).join(" ")); }));
    if (full && sc.show && n < i.scenes.length - 1) add(2, at[n] + 0.12, stop - 0.05, "Show", pop + esc(sc.show));
  });
  if (full) { // the last scene: what it is, and what to press
    const a = at.at(-1)! + 0.25, w = Math.min(860, 190 + i.cta.length * 40), h = 132, r = 66; add(2, a, total, "Show", pop + esc(i.product));
    add(2, a + 0.45, total, "Pill", `{\\pos(540,1690)\\p1\\1c${hot}&\\fscx40\\fscy40\\t(0,140,\\fscx106\\fscy106)\\t(140,230,\\fscx100\\fscy100)}m ${r} 0 l ${w - r} 0 b ${w} 0 ${w} ${h} ${w - r} ${h} l ${r} ${h} b 0 ${h} 0 0 ${r} 0{\\p0}`); add(3, a + 0.6, total, "Cta", `{\\pos(540,1686)}${esc(i.cta)}`);
  }
  const st = (n: string, size: number, c: string, o: string, bord: number, al: number, v: number, m = 90) => `Style: ${n},${s.font},${size},${c},${c},${o},&H64000000,0,0,0,0,100,100,0,0,1,${bord},${bord ? 3 : 0},${al},${m},${m},${v},1`;
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${W}\nPlayResY: ${H}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n${st("Say", 124, "&H00FFFFFF", "&H00180E0E", 9, 5, 0, 60).replace(/,5,60,60,0,1$/, ",2,60,60,400,1")}\n${st("Show", big, "&H00FFFFFF", "&H00180E0E", 9, 8, 200, 70)}\n${st("Pill", 20, hot, hot, 0, 5, 0)}\n${st("Cta", 84, dark(s.hot) ? "&H00FFFFFF" : "&H00180E0E", hot, 0, 5, 0)}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n${rows.join("\n")}\n`;
}
/** One finished picture: the product on a coloured stage, or filling the frame when the photo is big and tall enough to look sharp. */
export async function stage(image: Buffer | null, s: Style, n: number, art?: string): Promise<Buffer> {
  const sharp = (await import("sharp")).default, spin = [0, -5, 4, -3, 5, 0][n % 6], [bx, by] = [[-80, 260], [760, 80], [820, 1250], [-160, 1300], [500, -120]][n % 5];
  const back = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><defs><linearGradient id="g" x1="0" y1="0" x2="${n % 2 ? 0 : 1}" y2="1"><stop offset="0" stop-color="${s.bg[0]}"/><stop offset="1" stop-color="${s.bg[1]}"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${bx + 200}" cy="${by + 200}" r="330" fill="${s.blob}" opacity=".5"/><circle cx="${W - bx - 150}" cy="${H - by - 400}" r="230" fill="${s.blob}" opacity=".32"/></svg>`, bg = await sharp(Buffer.from(back)).png().toBuffer();
  if (!image) return art ? sharp(bg).composite([{ input: await sharp(Buffer.from(art), { density: 900 }).resize(760, 760, { fit: "inside" }).rotate(spin, { background: "#0000" }).png().toBuffer(), left: 130, top: 460 }]).jpeg({ quality: 94 }).toBuffer() : sharp(bg).jpeg({ quality: 94 }).toBuffer();
  const pic = sharp(image, { limitInputPixels: 60e6 }).rotate().toColorspace("srgb").flatten({ background: "#fff" }), m = await sharp(image).metadata(), turned = (m.orientation ?? 1) >= 5, w = (turned ? m.height : m.width) ?? 1, h = (turned ? m.width : m.height) ?? 1;
  if (w >= 700 && h / w >= 1.3 && (n % 3 !== 1 || h / w > 1.6)) return pic.resize(W, H, { fit: "cover", position: "centre" }).jpeg({ quality: 94 }).toBuffer();
  const size = n % 3 === 1 ? 900 : 860, box = await pic.resize(size, Math.round(size * Math.min(1.2, Math.max(0.75, h / w))), { fit: "cover", position: "centre" }).toBuffer({ resolveWithObject: true }), { width: cw, height: ch } = box.info;
  const card = await sharp(box.data).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cw}" height="${ch}"><rect width="${cw}" height="${ch}" rx="56" fill="#fff"/></svg>`), blend: "dest-in" }]).png().toBuffer(), tilted = await sharp(card).rotate(spin, { background: "#0000" }).png().toBuffer({ resolveWithObject: true });
  const shade = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect x="${(W - cw) / 2 + 6}" y="${860 - ch / 2 + 34}" width="${cw - 12}" height="${ch - 6}" rx="60" fill="#000" opacity=".42" transform="rotate(${spin} ${W / 2} 860)"/></svg>`)).blur(26).png().toBuffer();
  const tw = tilted.info.width, th = tilted.info.height, over = Math.max(0, Math.ceil((tw - W) / 2)); // a tilted card can poke past the sides
  const input = over ? await sharp(tilted.data).extract({ left: over, top: 0, width: W, height: th }).png().toBuffer() : tilted.data;
  return sharp(bg).composite([{ input: shade }, { input, left: over ? 0 : Math.round((W - tw) / 2), top: Math.round(860 - th / 2) }]).jpeg({ quality: 94 }).toBuffer();
}

export async function render(i: RenderInput): Promise<Rendered> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "dg-ad-")), last = i.scenes.length - 1;
  try {
    await mkdir(path.join(dir, "fonts")); for (const f of ["DGSora", "DGFredoka", "DGFigtree"]) await copyFile(path.join(assets(), "fonts", `${f}.ttf`), path.join(dir, "fonts", `${f}.ttf`));
    const { len, at, total } = sceneTimes(i.scenes.map((s) => ({ say: s.say, seconds: s.voice?.seconds ?? null })));
    // One scene at a time. Joining them all in one go kept every waiting scene in memory: well over 1 GB. Each scene is saved as its middle and the two edges that blend into its neighbours.
    const c = Math.round(CUT * FPS), from = at.map((t) => Math.round(t * FPS)), end = Math.round(total * FPS), raw = ["-an", "-c:v", "libx264", "-threads", "2", "-preset", "ultrafast", "-crf", "8", "-pix_fmt", "yuv420p", "-video_track_timescale", "15360"], pieces: string[] = [];
    for (const [n, s] of i.scenes.entries()) {
      const stop = n < last ? from[n + 1] : end, frames = stop - from[n] + (n < last ? c : 0), d = (frames / FPS + 0.2).toFixed(3); let input: string[], look: string;
      if (s.clip) { await writeFile(path.join(dir, `c${n}.mp4`), s.clip); input = ["-stream_loop", "-1", "-t", d, "-i", `c${n}.mp4`]; look = `fps=${FPS},scale=${W}:${H}:force_original_aspect_ratio=increase:flags=lanczos,crop=${W}:${H},setsar=1,setpts=PTS-STARTPTS,format=yuv420p`; }
      else {
        await writeFile(path.join(dir, `s${n}.jpg`), await stage(s.image, i.style, n, i.art)); input = ["-loop", "1", "-framerate", String(FPS), "-t", d, "-i", `s${n}.jpg`];
        // Slow push with a small punch on the cut, drifting a different way each time. Perspective moves by fractions of a pixel, so it never judders.
        const calm = i.style.id === "calm", z = `(1.03+${calm ? 0.045 : 0.085}*${n % 2 ? `(1-on/${frames})` : `on/${frames}`}+${calm ? 0 : 0.11}*exp(-on/3.2))`, dx = `${[0, 14, -14, 10][n % 4]}*(on/${frames}-0.5)`, dy = `${[-12, 0, 10, -8][n % 4]}*(on/${frames}-0.5)`, L = `(W/2-W/2/${z}+${dx})`, R = `(W/2+W/2/${z}+${dx})`, T = `(H/2-H/2/${z}+${dy})`, B = `(H/2+H/2/${z}+${dy})`;
        look = `scale=${W}:${H},setsar=1,format=yuv444p,perspective=x0='${L}':y0='${T}':x1='${R}':y1='${T}':x2='${L}':y2='${B}':x3='${R}':y3='${B}':eval=frame:interpolation=linear,format=yuv420p`;
      }
      // Its first frames, its middle and its last frames, counted in frames so nothing is lost or shown twice.
      const parts = [...(n ? [["in", 0, c]] : []), ["mid", n ? c : 0, stop - from[n]], ...(n < last ? [["out", stop - from[n], frames]] : [])].filter(([, a, b]) => (b as number) > (a as number)) as [string, number, number][];
      await run([...input, "-filter_complex", `[0:v]${look},setpts=N/${FPS}/TB,split=${parts.length}${parts.map((_, k) => `[p${k}]`).join("")};${parts.map(([, a, b], k) => `[p${k}]trim=start_frame=${a}:end_frame=${b},setpts=PTS-STARTPTS[q${k}]`).join(";")}`, ...parts.flatMap(([name], k) => ["-map", `[q${k}]`, "-r", String(FPS), ...raw, `${name}${n}.mp4`])], { cwd: dir });
      if (n) { await run(["-i", `out${n - 1}.mp4`, "-i", `in${n}.mp4`, "-filter_complex", `[0:v]settb=1/${FPS}[a];[1:v]settb=1/${FPS}[b];[a][b]xfade=transition=${i.style.cuts[n % i.style.cuts.length]}:duration=${(c / FPS).toFixed(4)}:offset=0,trim=end_frame=${c}[v]`, "-map", "[v]", "-r", String(FPS), ...raw, `cut${n}.mp4`], { cwd: dir }); pieces.push(`cut${n}.mp4`); }
      if (parts.some(([x]) => x === "mid")) pieces.push(`mid${n}.mp4`);
    }
    await writeFile(path.join(dir, "all.txt"), pieces.map((p) => `file '${p}'`).join("\n"));
    const args: string[] = ["-f", "concat", "-safe", "0", "-i", "all.txt"], g: string[] = [];
    await writeFile(path.join(dir, "full.ass"), subtitles(i, at, len, total, true)); await writeFile(path.join(dir, "clean.ass"), subtitles(i, at, len, total, false));
    g.push(`[0:v]setpts=N/${FPS}/TB,fps=${FPS},split=2[a][b]`, "[a]ass=full.ass:fontsdir=fonts[full]", "[b]ass=clean.ass:fontsdir=fonts[clean]");
    let k = 1; const voiced = i.scenes.some((s) => s.voice), sound: string[] = [];
    if (voiced) { // one voice track, placed to the sample
      const pcm = Buffer.alloc(Math.ceil(total * 44100) * 2); i.scenes.forEach((s, n) => s.voice?.pcm.copy(pcm, Math.round((at[n] + (n ? CUT / 2 : 0.05) + 0.06) * 44100) * 2)); await writeFile(path.join(dir, "voice.raw"), pcm); args.push("-f", "s16le", "-ar", "44100", "-ac", "1", "-i", "voice.raw"); g.push(`[${k}:a]aformat=channel_layouts=stereo${i.music ? ",asplit=2[vo][key]" : "[vo]"}`); k++; sound.push("[vo]");
    }
    if (i.music) {
      if (Buffer.isBuffer(i.music)) { await writeFile(path.join(dir, "music"), i.music); args.push("-stream_loop", "-1", "-i", "music"); } else args.push("-stream_loop", "-1", "-i", path.join(assets(), "music", `${i.music}.m4a`));
      g.push(`[${k}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=duration=${total.toFixed(3)},volume=${voiced ? 0.42 : 0.8},afade=t=out:st=${Math.max(0, total - 0.9).toFixed(3)}:d=0.9[mu]`); if (voiced) g.push("[mu][key]sidechaincompress=threshold=0.03:ratio=7:attack=12:release=260[bed]"); sound.push(voiced ? "[bed]" : "[mu]"); k++;
    }
    if (!sound.length) { args.push("-f", "lavfi", "-t", total.toFixed(3), "-i", "anullsrc=r=44100:cl=stereo"); sound.push(`[${k}:a]`); }
    g.push(`${sound.join("")}${sound.length > 1 ? "amix=inputs=2:normalize=0:duration=longest," : ""}${voiced || i.music ? "loudnorm=I=-14:TP=-1.5:LRA=9," : ""}aresample=48000,asplit=2[s1][s2]`);
    const enc = ["-c:v", "libx264", "-threads", "2", "-rc-lookahead", "12", "-preset", "veryfast", "-crf", "20", "-maxrate", "8M", "-bufsize", "16M", "-pix_fmt", "yuv420p", "-g", "60", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "-t", total.toFixed(3)];
    await run(["-filter_complex_threads", "2", ...args, "-filter_complex", g.join(";"), "-map", "[full]", "-map", "[s1]", "-r", String(FPS), ...enc, "full.mp4", "-map", "[clean]", "-map", "[s2]", "-r", String(FPS), ...enc, "clean.mp4"], { cwd: dir });
    await run(["-ss", Math.min(0.9, len[0] / 2).toFixed(2), "-i", "full.mp4", "-frames:v", "1", "-q:v", "3", "poster.jpg"], { cwd: dir, timeoutMs: 30_000 });
    const [full, clean, poster] = await Promise.all(["full.mp4", "clean.mp4", "poster.jpg"].map((f) => readFile(path.join(dir, f)))); return { full, clean, poster, seconds: Math.round(total * 100) / 100 };
  } finally { await rm(dir, { recursive: true, force: true }); }
}
