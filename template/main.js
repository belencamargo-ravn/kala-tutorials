// Kala tutorial template: every pixel is a function of t, driven by timeline.json (built by scripts/render.mjs).
const $ = (id) => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const smooth = (k) => k * k * (3 - 2 * k);
const ioc = (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);
const outBack = (k) => { const c = 1.6; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); };
const lerp = (a, b, k) => a + (b - a) * k;
const md = (s) => String(s || '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

let TL, IMG = {}, TYPE_INFO = [], sctx, tctx, gctx, tiles = [], lastCap = -1;

window.ready = (async () => {
  TL = await (await fetch('timeline.json')).json();
  window.DURATION = TL.duration; window.FPS = TL.fps;
  const svg = await (await fetch('assets/ravn-logo.svg')).text();
  const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>[\s\S]*$/, '');
  ['barLogo', 'tLogo', 'oLogo'].forEach((id) => ($(id).innerHTML = `<svg viewBox="0 0 148 33" fill="currentColor" style="width:100%;display:block">${inner}</svg>`));
  // text
  $('tEye').textContent = TL.title.eyebrow || '';
  $('tH').innerHTML = (TL.title.title || '').split(' ').map((w) => `<span class="word">${md(w)}</span>`).join(' ');
  $('tPath').innerHTML = (TL.title.path || []).map((p, i, a) => (i === a.length - 1 ? `<i>${md(p)}</i>` : md(p))).join('&nbsp;&nbsp;›&nbsp;&nbsp;');
  $('tChips').innerHTML = TL.sections.map((s, i) => `<div class="chip"><span>${String(i + 1).padStart(2, '0')}</span>${md(s.name)}</div>`).join('');
  $('steps').innerHTML = TL.sections.map((s, i) => `<div class="st" id="st${i}">${String(i + 1).padStart(2, '0')}&nbsp;&nbsp;${md(s.short || s.name).toUpperCase()}</div>`).join('');
  $('barRight').innerHTML = (TL.title.path || []).map((p, i, a) => (i === a.length - 1 ? `<i>${md(p).toUpperCase()}</i>` : md(p).toUpperCase())).join('&nbsp;&nbsp;›&nbsp;&nbsp;');
  $('oBig').innerHTML = md(TL.outro.tagline);
  $('oSmall').innerHTML = (TL.title.path || []).map(md).join('&nbsp;&nbsp;›&nbsp;&nbsp;');
  $('oTiny').innerHTML = md(TL.outro.footer).replace(/(#[\w-]+)/g, '<b>$1</b>');
  // layout
  const { w: IW, h: IH } = TL.img; const C = TL.card;
  Object.assign($('card').style, { left: C.x + 'px', top: C.y + 'px', width: C.w + 'px', height: C.h + 'px' });
  for (const id of ['cam']) Object.assign($(id).style, { width: IW + 'px', height: IH + 'px' });
  for (const id of ['screen', 'typing']) { $(id).width = IW; $(id).height = IH; }
  sctx = $('screen').getContext('2d'); tctx = $('typing').getContext('2d');
  // images
  const files = [...new Set(TL.shots.map((s) => s.file).concat(TL.typing.map((t) => t.file)))];
  await Promise.all(files.map((f) => new Promise((ok, bad) => { const im = new Image(); im.onload = () => ok((IMG[f] = im)); im.onerror = bad; im.src = 'rec/' + f; })));
  // typing info: cover colour and text extent measured from the "after" screenshot
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  for (const ty of TL.typing) {
    const b = ty.box, im = IMG[ty.file];
    probe.canvas.width = Math.ceil(b.w); probe.canvas.height = Math.ceil(b.h);
    probe.drawImage(im, b.x, b.y, b.w, b.h, 0, 0, b.w, b.h);
    const d = probe.getImageData(0, 0, probe.canvas.width, probe.canvas.height).data, W = probe.canvas.width, H = probe.canvas.height;
    const bg = [d[(Math.floor(H / 2) * W + W - 3) * 4], d[(Math.floor(H / 2) * W + W - 3) * 4 + 1], d[(Math.floor(H / 2) * W + W - 3) * 4 + 2]];
    let right = 0;
    for (let x = 0; x < W; x++) for (let y = 0; y < H; y += 2) { const i = (y * W + x) * 4; if (d[i] + d[i + 1] + d[i + 2] < 360) { right = x; break; } }
    TYPE_INFO.push({ bg: `rgb(${bg.join(',')})`, extent: Math.max(right + 6, 40) });
  }
  // grain
  gctx = $('grain').getContext('2d');
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let n = 0; n < 6; n++) { const im = gctx.createImageData(480, 270); for (let p = 0; p < im.data.length; p += 4) { const v = rnd() * 255; im.data[p] = im.data[p + 1] = im.data[p + 2] = v; im.data[p + 3] = 255; } tiles.push(im); }
  for (const w of ['400', '500', '600']) await document.fonts.load(`${w} 20px Inter`);
  await document.fonts.load('20px Mono');
  window.SFX = TL.sfx;
})();

function keyAt(keys, t, n) {
  let i = 0; while (i < keys.length - 2 && t >= keys[i + 1][0]) i++;
  const a = keys[i], b = keys[Math.min(i + 1, keys.length - 1)];
  if (t <= a[0] || a === b) return a.slice(1, 1 + n);
  const k = ioc(seg(t, a[0], b[0]));
  return a.slice(1, 1 + n).map((v, j) => lerp(v, b[1 + j], k));
}
function curAt(t) {
  const K = TL.cur; let i = 0; while (i < K.length - 2 && t >= K[i + 1][0]) i++;
  const a = K[i], b = K[Math.min(i + 1, K.length - 1)];
  const mv = Math.min(0.75, Math.max(0.01, b[0] - a[0])); const k = ioc(seg(t, b[0] - mv, b[0]));
  return { x: lerp(a[1], b[1], k), y: lerp(a[2], b[2], k) - Math.sin(k * Math.PI) * 40 };
}

window.seek = function (t) {
  const { w: IW, h: IH } = TL.img, C = TL.card, BASE = C.w / IW, K = IW / 2400;
  gctx.putImageData(tiles[Math.floor((t * TL.fps) / 2) % tiles.length], 0, 0);
  $('grid').style.transform = `translate(${(t * 6) % 60}px, ${(t * 3) % 60}px)`;

  // title
  const tOut = seg(t, 3.9, 4.35);
  $('title').style.display = t < 4.4 ? 'flex' : 'none';
  $('title').style.opacity = 1 - tOut; $('title').style.transform = `translateY(${-40 * smooth(tOut)}px)`;
  $('tH').querySelectorAll('.word').forEach((w, i) => { const k = t === 0 ? 1 : outBack(seg(t, 0.05 + i * 0.12, 0.55 + i * 0.12)); w.style.transform = `translateY(${(1 - k) * 60}px)`; w.style.opacity = clamp(k * 1.5); });
  [['tLogo', 0], ['tEye', 0.1], ['tPath', 0.6], ['tChips', 0.9]].forEach(([id, d]) => { const k = t === 0 ? 1 : smooth(seg(t, d, d + 0.5)); $(id).style.opacity = k; $(id).style.transform = `translateY(${(1 - k) * 24}px)`; });

  // card in/out
  const cin = smooth(seg(t, TL.cardIn, TL.cardIn + 0.7)), cout = smooth(seg(t, TL.cardOut, TL.cardOut + 0.5));
  $('card').style.display = t > TL.cardIn && t < TL.cardOut + 0.6 ? 'block' : 'none';
  $('card').style.opacity = cin * (1 - cout);
  $('card').style.transform = `scale(${0.9 + 0.1 * cin - 0.06 * cout}) translateY(${(1 - cin) * 40}px)`;
  $('bar').style.opacity = cin * (1 - cout);

  // screen
  let cur = TL.shots[0].file; for (const s of TL.shots) if (t >= s.t) cur = s.file;
  sctx.drawImage(IMG[cur], 0, 0);
  tctx.clearRect(0, 0, IW, IH);
  TL.typing.forEach((ty, i) => {
    if (t < ty.t0 || t >= ty.t1) return;
    const b = ty.box, info = TYPE_INFO[i], k = seg(t, ty.t0, ty.t1);
    const chars = String(ty.text || '').length || 20, w = info.extent * Math.floor(k * chars) / chars;
    tctx.fillStyle = info.bg; tctx.fillRect(b.x + 2, b.y + 2, b.w - 4, b.h - 4);
    tctx.drawImage(IMG[ty.file], b.x, b.y, w, b.h, b.x, b.y, w, b.h);
    tctx.fillStyle = '#111'; tctx.fillRect(b.x + w + 2, b.y + b.h * 0.2, 3 * K * 1.4, b.h * 0.6);
  });

  // camera
  const [fx, fy, z] = keyAt(TL.cam, t, 3); const S = BASE * z;
  let tx = C.w / 2 - fx * S, ty = C.h / 2 - fy * S;
  tx = Math.min(0, Math.max(C.w - IW * S, tx)); ty = Math.min(0, Math.max(C.h - IH * S, ty));
  $('cam').style.transform = `translate(${tx}px, ${ty}px) scale(${S})`;

  // cursor + click ring
  const p = curAt(t); let lc = null; for (const c of TL.cur) if (c[3] && c[0] <= t) lc = c;
  const press = lc ? 1 - 0.18 * Math.sin(Math.PI * seg(t, lc[0], lc[0] + 0.18)) : 1;
  $('cursor').style.transform = `translate(${p.x - 6}px, ${p.y - 3}px) scale(${(press / Math.sqrt(z)) * 1.15 * 1.5 * K})`;
  $('cursor').style.opacity = smooth(seg(t, TL.cardIn + 0.5, TL.cardIn + 1)) * (1 - seg(t, TL.cardOut - 0.4, TL.cardOut));
  if (lc && t - lc[0] < 0.55) {
    const k = seg(t, lc[0], lc[0] + 0.55), r = (10 + 34 * smooth(k)) * 1.5 * K;
    Object.assign($('ring').style, { left: lc[1] - r + 'px', top: lc[2] - r + 'px', width: 2 * r + 'px', height: 2 * r + 'px', opacity: 1 - k });
  } else $('ring').style.opacity = 0;

  // highlight
  const h = TL.hl.find((q) => t >= q[0] && t < q[1]);
  if (h) {
    const k = smooth(seg(t, h[0], h[0] + 0.35)) * (1 - smooth(seg(t, h[1] - 0.3, h[1]))), pad = (8 + 10 * (1 - k)) * 1.5 * K;
    Object.assign($('hl').style, { left: h[2] - pad + 'px', top: h[3] - pad + 'px', width: h[4] + 2 * pad + 'px', height: h[5] + 2 * pad + 'px', opacity: k, boxShadow: `0 0 0 9999px rgba(14,14,14,${0.28 * k}), 0 0 ${30 * K}px rgba(248,227,160,${0.6 * k})` });
  } else $('hl').style.opacity = 0;

  // caption
  const ci = TL.caps.findIndex((q) => t >= q[0] && t < q[1]);
  if (ci >= 0) {
    const q = TL.caps[ci]; if (ci !== lastCap) { $('capText').innerHTML = md(q[2]); lastCap = ci; }
    const k = smooth(seg(t, q[0], q[0] + 0.3)) * (1 - smooth(seg(t, q[1] - 0.25, q[1])));
    // q[3]: caption moved to the top because the step's subject is at the bottom of the view.
    $('cap').style.top = q[3] ? `${Math.max(24, TL.card.y + 24)}px` : '868px';
    $('cap').style.opacity = k; $('cap').style.transform = `translateX(-50%) translateY(${(1 - k) * (q[3] ? -18 : 18)}px)`;
  } else { $('cap').style.opacity = 0; lastCap = -1; }

  // step bar
  TL.sections.forEach((s, i) => { $('st' + i).className = 'st' + (t >= s.start && t < s.end ? ' on' : t >= s.end ? ' done' : ''); });

  // dividers
  const d = TL.dividers.find((q) => t >= q.t0 && t < q.t1);
  if (d) {
    const k = smooth(seg(t, d.t0, d.t0 + 0.35)) * (1 - smooth(seg(t, d.t1 - 0.35, d.t1)));
    $('divider').style.display = 'flex'; $('divider').style.opacity = k;
    $('dNum').textContent = d.num; $('dT').innerHTML = md(d.title);
    const kt = outBack(seg(t, d.t0 + 0.1, d.t0 + 0.6));
    $('dT').style.transform = `translateY(${(1 - kt) * 50}px)`; $('dT').style.opacity = clamp(kt * 1.5);
    $('dUl').style.width = 360 * ioc(seg(t, d.t0 + 0.35, d.t0 + 1.0)) + 'px';
  } else $('divider').style.display = 'none';

  // flash + outro
  const o = TL.outroT;
  $('flash').style.opacity = 0.85 * seg(t, o - 0.2, o) * (1 - seg(t, o, o + 0.3));
  $('outro').style.display = t >= o ? 'flex' : 'none';
  if (t >= o) {
    [['oLogo', 0.35], ['oBig', 0.65], ['oSmall', 1.1], ['oTiny', 1.4]].forEach(([id, a]) => { const k = outBack(seg(t, o + a, o + a + 0.55)); $(id).style.opacity = clamp(k * 1.4); $(id).style.transform = `translateY(${(1 - k) * 40}px)`; });
    $('outro').style.opacity = 1 - seg(t, TL.duration - 0.6, TL.duration);
  }
};
