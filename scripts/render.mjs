// Turns out/<spec>/recording into out/<spec>/<spec>.mp4 (+ .srt and a preview sheet).
// Usage: npm run render specs/track-time.yml   (add --stills to only render preview stills)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import { chromium } from 'playwright';
import { ROOT, loadConfig, loadSpec, log, ffmpegPath } from './lib.mjs';

let FFMPEG = 'ffmpeg';
const SR = 48000;
const LEVEL = { pop: 0.32, whoosh: 0.45, swish: 0.35, click: 0.16, tick: 0.14, paper: 0.22, chime: 0.24, sparkle: 0.24, beam: 0.2, logo: 0.5 };

// ---------- timeline ----------
export function buildTimeline(rec, spec, cfg) {
  const out = cfg.output, IW = rec.size.width, IH = rec.size.height;
  const cardW = 1680, cardH = Math.round((cardW * IH) / IW);
  const card = { x: (1920 - cardW) / 2, y: Math.max(20, Math.round((990 - cardH) / 2)), w: cardW, h: cardH };
  const maxZ = cfg.maxZoom || 1.8, FZ = cfg.focusZoom || 1.6;
  const center = (b) => [b.x + b.w / 2, b.y + b.h / 2];
  // Camera for a box: a calm default zoom, or less if the box (a picker, a dialog) needs room to fit.
  const camFor = (b, s = {}) => {
    if (!b || s.wide) return [IW / 2, IH / 2, 1];
    const fit = Math.min((0.85 * IW) / b.w, (0.78 * IH) / b.h);
    return [...center(b), clamp(s.zoom ?? Math.min(FZ, fit), 1, maxZ)];
  };
  // What the camera actually shows (the template clamps the view inside the screenshot).
  const view = ([fx, fy, z]) => {
    const w = IW / z, h = IH / z, x0 = clamp(fx - w / 2, 0, IW - w), y0 = clamp(fy - h / 2, 0, IH - h);
    return { x0, y0, x1: x0 + w, y1: y0 + h };
  };
  const inView = (b, c, m = 0.05) => {
    const v = view(c), mx = (v.x1 - v.x0) * m, my = (v.y1 - v.y0) * m;
    return b.x >= v.x0 + mx && b.y >= v.y0 + my && b.x + b.w <= v.x1 - mx && b.y + b.h <= v.y1 - my;
  };
  const words = (s) => String(s || '').replace(/\*\*/g, '').split(/\s+/).filter(Boolean).length;

  const TL = { fps: out.fps, img: { w: IW, h: IH }, card, cardIn: 4.3, shots: [{ t: 0, file: rec.first }], typing: [], cam: [], cur: [], caps: [], hl: [], sfx: [], sections: [], dividers: [] };
  TL.title = { eyebrow: rec.eyebrow || 'Kala · Tutorial', title: rec.title || 'Kala tutorial', path: rec.path || ['Kala'] };
  TL.outro = { tagline: rec.tagline || rec.title, footer: rec.footer || cfg.brand?.footer || '' };
  let t = 4.6, cam = [IW / 2, IH / 2, 1];
  TL.cam.push([0, ...cam]); TL.cur.push([0, IW * 0.62, IH * 0.72, 0]);
  const sfx = (tt, kind, pan = 0, gain = 1) => TL.sfx.push({ t: +tt.toFixed(3), kind, pan, gain });
  sfx(0.15, 'whoosh', 0, 0.5); sfx(4.5, 'swish');
  let section = null, lastAct = null;

  for (const s of rec.steps) {
    if (s.hidden) { TL.shots.push({ t, file: s.shot }); continue; }
    if (s.section && s.section !== section) {
      if (section !== null) {
        TL.sections[TL.sections.length - 1].end = t;
        TL.dividers.push({ t0: t, t1: t + 1.9, num: `STEP ${String(TL.sections.length + 1).padStart(2, '0')}`, title: s.section });
        sfx(t, 'whoosh'); sfx(t + 0.35, 'beam', 0, 0.6);
        t += 1.9;
      }
      section = s.section;
      const sec = (spec.sections || []).find((x) => x.name === s.section) || {};
      TL.sections.push({ name: s.section, short: sec.short, start: t, end: Infinity });
    }
    const tb = s.targetBox, typeDur = s.action === 'type' ? clamp(0.4 + 0.05 * String(s.text || '').length, 0.9, 2.0) : 0;
    const act = t + 1.0;
    // Camera moves only when needed: the target is off screen, we're still zoomed out on a small target,
    // or the spec asks (wide / zoom). After the action, follow a popup (focus) or a highlight that isn't visible.
    const moveTo = (t0, t1, next) => {
      // Positions are in pixels, zoom is a small factor (1-1.8): compare each with its own tolerance.
      if (next.every((v, i) => Math.abs(v - cam[i]) < (i === 2 ? 0.01 : 1))) return false;
      TL.cam.push([t0, ...cam], [t1, ...next]); cam = next; return true;
    };
    const fb = tb || s.highlightBox;
    if (s.wide || s.zoom != null) moveTo(t, t + 0.7, camFor(fb, s));
    else if (fb && (!inView(fb, cam) || (cam[2] < 1.2 && fb.w < IW * 0.5))) moveTo(t, t + 0.7, camFor(fb, s));
    let extra = 0, after = act + 0.25;
    if (s.focusBox && !inView(s.focusBox, cam, 0.02)) { moveTo(after, after + 0.7, camFor(s.focusBox)); after += 0.75; extra += 0.6; }
    if (s.highlightBox && !inView(s.highlightBox, cam)) {
      const both = s.focusBox ? union(s.focusBox, s.highlightBox) : s.highlightBox;
      moveTo(after, after + 0.7, camFor(both)); extra += 0.6;
    }
    // `duration:` in a step sets its length in seconds (e.g. 1.2 for a quick click); otherwise it follows the caption.
    const base = s.duration != null ? s.duration : (s.caption ? clamp(1.5 + words(s.caption) * 0.3, 2.8, 5.5) : 1.7);
    const dur = base + typeDur + extra + (s.hold || 0);
    if (tb && ['click', 'type', 'upload'].includes(s.action)) {
      const [cx, cy] = center(tb);
      TL.cur.push([act, cx, cy, 1]); sfx(act, 'click', (cx - IW / 2) / IW); lastAct = act;
    } else if (tb) { const [cx, cy] = center(tb); TL.cur.push([t + 0.9, cx + tb.w * 0.3, cy + tb.h * 0.6, 0]); }
    if (s.action === 'type') {
      TL.typing.push({ t0: act + 0.15, t1: act + 0.15 + typeDur, file: s.shot, box: tb, text: s.text });
      const n = Math.min(String(s.text || '').length, 40);
      for (let k = 0; k < n; k++) sfx(act + 0.15 + (k / n) * typeDur, 'tick', -0.2, 0.5);
      TL.shots.push({ t: act + 0.15 + typeDur, file: s.shot });
    } else if (['click', 'key', 'upload'].includes(s.action)) TL.shots.push({ t: act + 0.08, file: s.shot });
    else if (s.action === 'wait') TL.shots.push({ t: t + 0.6, file: s.shot });
    else TL.shots.push({ t, file: s.shot });
    const hb = s.highlightBox || (s.action === 'show' ? tb : null);
    if (hb) TL.hl.push([t + 0.6, t + dur - 0.25, hb.x, hb.y, hb.w, hb.h]);
    if (s.caption) {
      // The caption sits at the bottom of the frame. If what this step points at ends up in the lower
      // part of the view (a toast, a bottom bar), move the caption to the top so it doesn't cover it.
      const pt = s.focusBox || s.highlightBox || tb;
      let top = false;
      if (pt) { const v = view(cam); top = (pt.y + pt.h - v.y0) / (v.y1 - v.y0) > 0.72; }
      TL.caps.push([t + 0.15, t + dur - 0.1, s.caption, top]);
      sfx(t + 0.15, 'paper', 0, 0.25);
    }
    t += dur;
  }
  if (TL.sections.length) TL.sections[TL.sections.length - 1].end = t;
  if (lastAct) sfx(lastAct + 0.1, 'chime');
  TL.cam.push([t, ...cam], [t + 0.6, IW / 2, IH / 2, 1]);
  TL.cardOut = t + 0.3; TL.outroT = t + 0.9;
  sfx(TL.outroT - 0.2, 'whoosh'); sfx(TL.outroT + 0.35, 'logo');
  TL.duration = +(TL.outroT + 4.8).toFixed(2);
  TL.cur.push([TL.duration, ...TL.cur[TL.cur.length - 1].slice(1, 3), 0]);
  TL.sections.forEach((x) => { if (!isFinite(x.end)) x.end = t; });
  return TL;
}
function clamp(x, a, b) { return Math.min(b, Math.max(a, x)); }
function union(a, b) {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

// ---------- audio ----------
function decode(file) {
  const r = spawnSync(FFMPEG, ['-v', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', String(SR), '-'], { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error(`ffmpeg could not read ${file}: ${r.stderr}`);
  const i16 = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, r.stdout.length / 2);
  return Float32Array.from(i16, (v) => v / 32768);
}
function writeWav(file, L, R) {
  const n = L.length, buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) { buf.writeInt16LE(Math.round(clamp(L[i], -1, 1) * 32767), 44 + i * 4); buf.writeInt16LE(Math.round(clamp(R[i], -1, 1) * 32767), 46 + i * 4); }
  fs.writeFileSync(file, buf);
}
function mixAudio(TL, dir) {
  const A = path.join(ROOT, 'template', 'assets', 'audio'), n = Math.ceil(TL.duration * SR);
  const fxL = new Float32Array(n), fxR = new Float32Array(n), cache = {};
  for (const e of TL.sfx) {
    const sig = (cache[e.kind] ||= decode(path.join(A, `${e.kind}.flac`)));
    const crowd = TL.sfx.filter((u) => u.kind === e.kind && Math.abs(u.t - e.t) < 0.12).length;
    const g = (LEVEL[e.kind] ?? 0.25) * (e.gain ?? 1) / Math.sqrt(crowd), th = ((clamp(e.pan ?? 0, -1, 1) + 1) * Math.PI) / 4;
    const i0 = Math.round(e.t * SR);
    for (let i = 0; i < sig.length && i0 + i < n; i++) { fxL[i0 + i] += sig[i] * g * Math.cos(th); fxR[i0 + i] += sig[i] * g * Math.sin(th); }
  }
  const loop = decode(path.join(A, 'bed_loop.flac')), end = decode(path.join(A, 'bed_end.flac'));
  const E = Math.max(1, TL.outroT - 0.2) * SR, bed = new Float32Array(n);
  for (let i = 0; i < Math.min(n, E); i++) bed[i] = loop[i % loop.length] * clamp(i / (0.8 * SR), 0, 1) * clamp((E - i) / (0.6 * SR), 0, 1);
  const e0 = Math.round(E - 0.3 * SR);
  for (let i = 0; i < end.length && e0 + i < n; i++) if (e0 + i >= 0) bed[e0 + i] += end[i] * clamp(i / (0.3 * SR), 0, 1) * clamp((n - e0 - i) / (0.8 * SR), 0, 1);
  const L = new Float32Array(n), R = new Float32Array(n); let env = 0;
  const att = Math.exp(-1 / (0.01 * SR)), rel = Math.exp(-1 / (0.25 * SR));
  for (let i = 0; i < n; i++) {
    const a = Math.max(Math.abs(fxL[i]), Math.abs(fxR[i])); env = a > env ? att * env + (1 - att) * a : rel * env + (1 - rel) * a;
    const bg = 0.8 * (1 - 0.45 * clamp(env / 0.15, 0, 1));
    L[i] = Math.tanh((fxL[i] + bed[i] * bg) * 1.2) / 1.2; R[i] = Math.tanh((fxR[i] + bed[i] * bg) * 1.2) / 1.2;
  }
  const raw = path.join(dir, 'raw.wav'), wav = path.join(dir, 'audio.wav');
  writeWav(raw, L, R);
  const p1 = spawnSync(FFMPEG, ['-hide_banner', '-i', raw, '-af', 'loudnorm=I=-16:TP=-2:LRA=20:print_format=json', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = JSON.parse(p1.stderr.slice(p1.stderr.lastIndexOf('{'), p1.stderr.lastIndexOf('}') + 1));
  const af = `loudnorm=I=-16:TP=-2:LRA=20:linear=true:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset},alimiter=limit=0.75:level=0`;
  const p2 = spawnSync(FFMPEG, ['-v', 'error', '-y', '-i', raw, '-af', af, '-ar', String(SR), wav]);
  if (p2.status !== 0) throw new Error('ffmpeg loudness pass failed');
  fs.rmSync(raw);
  return wav;
}

// ---------- render ----------
function serve(dir, recDir, timeline) {
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.json': 'application/json' };
  const srv = http.createServer((q, r) => {
    const u = decodeURIComponent(q.url.split('?')[0]);
    if (u === '/timeline.json') { r.writeHead(200, { 'content-type': 'application/json' }); return r.end(JSON.stringify(timeline)); }
    const f = u.startsWith('/rec/') ? path.join(recDir, u.slice(5)) : path.join(dir, u);
    fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); r.end(); } else { r.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); r.end(d); } });
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(srv)));
}

export async function render(specPath, { stills = null } = {}) {
  FFMPEG = await ffmpegPath();
  const probe = spawnSync(FFMPEG, ['-version']);
  if (probe.error || probe.status !== 0) throw new Error('ffmpeg not found. Run `npm install` in this folder (it downloads ffmpeg), then try again.');
  const cfg = loadConfig();
  const { spec, slug, outDir } = loadSpec(specPath);
  const recDir = path.join(outDir, 'recording');
  const recFile = path.join(recDir, 'recording.json');
  if (!fs.existsSync(recFile)) throw new Error(`No recording yet. Run \`npm run record ${specPath}\` first.`);
  const rec = JSON.parse(fs.readFileSync(recFile, 'utf8'));
  const TL = buildTimeline(rec, spec, cfg);
  fs.writeFileSync(path.join(outDir, 'timeline.json'), JSON.stringify(TL, null, 1));
  const srv = await serve(path.join(ROOT, 'template'), recDir, TL);
  const browser = await chromium.launch({ args: ['--force-color-profile=srgb', '--font-render-hinting=none'] });
  const scale = cfg.output.width / 1920;
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
  page.on('pageerror', (e) => console.error('template error:', e.message));
  await page.goto(`http://127.0.0.1:${srv.address().port}/index.html`);
  await page.evaluate(() => window.ready);

  if (stills) {
    const sd = path.join(outDir, 'stills'); fs.rmSync(sd, { recursive: true, force: true }); fs.mkdirSync(sd, { recursive: true });
    const times = stills === true ? Array.from({ length: 16 }, (_, i) => +((i + 0.5) * TL.duration / 16).toFixed(2)) : stills;
    for (const [i, s] of times.entries()) { await page.evaluate((x) => window.seek(x), s); await page.screenshot({ path: path.join(sd, `still_${String(i).padStart(2, '0')}.png`) }); }
    await browser.close(); srv.close();
    spawnSync(FFMPEG, ['-v', 'error', '-y', '-i', path.join(sd, 'still_%02d.png'), '-vf', `scale=480:-1,tile=${times.length > 16 ? '6x6' : '4x4'}`, '-frames:v', '1', path.join(outDir, 'stills-sheet.png')]);
    log(`Stills written to ${path.relative(process.cwd(), sd)}`);
    return;
  }

  // Render in parallel: each worker page renders a contiguous range of frames into its own segment.
  const video = path.join(outDir, 'video.mp4'), N = Math.min(Math.round(TL.duration * TL.fps), +(process.env.KT_MAXFRAMES || Infinity));
  const W = Math.max(1, Math.min(+(process.env.KT_WORKERS || 0) || Math.max(1, Math.floor(os.cpus().length / 2)), 6));
  const url = `http://127.0.0.1:${srv.address().port}/index.html`;
  const pages = [page];
  for (let w = 1; w < W; w++) {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: scale });
    await p.goto(url); await p.evaluate(() => window.ready); pages.push(p);
  }
  let done = 0;
  const segs = await Promise.all(pages.map(async (p, w) => {
    const a = Math.floor((N * w) / W), b = Math.floor((N * (w + 1)) / W);
    const seg = path.join(outDir, `seg_${w}.mp4`);
    const ff = spawn(FFMPEG, ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(TL.fps), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'slow', '-tune', 'animation', '-crf', String(cfg.output.crf), '-pix_fmt', 'yuv420p', seg], { stdio: ['pipe', 'inherit', 'inherit'] });
    for (let f = a; f < b; f++) {
      await p.evaluate((x) => window.seek(x), f / TL.fps);
      const buf = await p.screenshot({ type: 'jpeg', quality: 95 });
      if (!ff.stdin.write(buf)) await new Promise((ok) => ff.stdin.once('drain', ok));
      if (++done % 150 === 0) log(`frame ${done}/${N}`);
    }
    ff.stdin.end(); await new Promise((ok, bad) => { ff.on('close', ok); ff.on('error', bad); });
    return seg;
  }));
  await browser.close(); srv.close();
  const list = path.join(outDir, 'segments.txt');
  fs.writeFileSync(list, segs.map((s) => `file '${path.basename(s)}'`).join('\n'));
  const cat = spawnSync(FFMPEG, ['-v', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', video], { cwd: outDir });
  if (cat.status !== 0) throw new Error(`ffmpeg concat failed: ${cat.stderr}`);
  segs.forEach((s) => fs.rmSync(s)); fs.rmSync(list);

  log('mixing soundtrack');
  const wav = mixAudio(TL, outDir);
  const final = path.join(outDir, `${slug}.mp4`);
  const mux = spawnSync(FFMPEG, ['-v', 'error', '-y', '-i', video, '-i', wav, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', '-movflags', '+faststart', final]);
  if (mux.status !== 0) throw new Error('ffmpeg mux failed');
  fs.rmSync(video); fs.rmSync(wav);
  const ts = (s) => { const ms = Math.round(s * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
  fs.writeFileSync(path.join(outDir, `${slug}.srt`), TL.caps.map((c, i) => `${i + 1}\n${ts(c[0])} --> ${ts(c[1])}\n${c[2].replace(/\*\*/g, '')}\n`).join('\n'));
  spawnSync(FFMPEG, ['-v', 'error', '-y', '-i', final, '-vf', `fps=${(16 / TL.duration).toFixed(4)},scale=480:-1,tile=4x4`, '-frames:v', '1', path.join(outDir, 'preview-sheet.png')]);
  log(`Done: ${path.relative(process.cwd(), final)} (${TL.duration}s, ${cfg.output.width}x${cfg.output.height})`);
  return final;
}

if (process.argv[1]?.endsWith('render.mjs')) {
  const sa = process.argv.find((a) => a.startsWith('--stills'));
  let st = null;
  if (sa) { const m = sa.split('=')[1]; if (m) { const [a, b, d] = m.split(':').map(Number); st = []; for (let x = a; x <= b + 1e-9; x += d || 0.5) st.push(+x.toFixed(2)); } else st = true; }
  render(process.argv[2], { stills: st }).catch((e) => { console.error(e.message || e); process.exit(1); });
}
