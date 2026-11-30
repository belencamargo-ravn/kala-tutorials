// Quality gate for a recording: every screenshot must be full 2x resolution and not blank/half-loaded.
// Usage: npm run check specs/track-time.yml
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { loadConfig, loadSpec, log } from './lib.mjs';

export async function check(specPath) {
  const cfg = loadConfig();
  const { outDir } = loadSpec(specPath);
  const recDir = path.join(outDir, 'recording');
  const rec = JSON.parse(fs.readFileSync(path.join(recDir, 'recording.json'), 'utf8'));
  const files = [rec.first, ...rec.steps.map((s) => s.shot)];
  const want = { w: rec.viewport.width * (cfg.captureScale || 2), h: rec.viewport.height * (cfg.captureScale || 2) };
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const problems = [];
  for (const f of files) {
    const b64 = fs.readFileSync(path.join(recDir, f)).toString('base64');
    const r = await page.evaluate(async (src) => {
      const im = new Image(); im.src = src; await im.decode();
      const c = document.createElement('canvas'); c.width = 480; c.height = 270;
      const x = c.getContext('2d'); x.drawImage(im, 0, 0, 480, 270);
      // Count dark (text-like) pixels right of Kala's sidebar: the sidebar alone shows up even when
      // the page itself is still loading. A sparse but finished page (an empty list) has ~400.
      const d = x.getImageData(0, 0, 480, 270).data; let mn = 255, mx = 0, dark = 0;
      for (let i = 0; i < d.length; i += 4) {
        const v = (d[i] + d[i + 1] + d[i + 2]) / 3; mn = Math.min(mn, v); mx = Math.max(mx, v);
        if (v < 190 && (i / 4) % 480 >= 92) dark++;
      }
      return { w: im.naturalWidth, h: im.naturalHeight, contrast: mx - mn, dark };
    }, `data:image/png;base64,${b64}`);
    if (r.w !== want.w || r.h !== want.h) problems.push(`${f}: ${r.w}x${r.h}, expected ${want.w}x${want.h}`);
    if (r.contrast < 80 || r.dark < 200) problems.push(`${f}: looks blank or still loading (open out/<name>/recording/${f} to see)`);
  }
  await browser.close();
  if (problems.length) {
    log('Quality check FAILED:\n  ' + problems.join('\n  ') +
      '\n  Open those screenshots. If they look right (e.g. an empty list), it is a false alarm: render anyway.' +
      '\n  If they are really blank or half-loaded, add `waitFor:` to that step or raise settleMs, then record again.');
    return false;
  }
  log(`Quality check passed: ${files.length} screenshots at ${want.w}x${want.h}.`);
  return true;
}

if (process.argv[1]?.endsWith('check.mjs')) check(process.argv[2]).then((ok) => process.exit(ok ? 0 : 1)).catch((e) => { console.error(e.message || e); process.exit(1); });
