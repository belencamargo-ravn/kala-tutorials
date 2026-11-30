// Runs a spec's steps in Kala and saves one 2x screenshot per step, plus the position of
// each step's target, to out/<spec>/recording/. Usage: npm run record specs/track-time.yml
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { AUTH as ADMIN_AUTH, authFor, loadConfig, loadSpec, log } from './lib.mjs';
import { approvePendingReimbursements, approvePendingTimeOff, runSetup } from './setup.mjs';
import { ROOT } from './lib.mjs';

const CLEAN_CSS = `
  *::-webkit-scrollbar { width: 0 !important; height: 0 !important; }
  * { scrollbar-width: none !important; caret-color: transparent !important; }
  [data-sonner-toaster], [data-sonner-toast] { transition: none !important; }
`;
// Kala's red "Acting as ..." bar while impersonating, and the space it pushes the app down by.
const HIDE_CSS = `
  [data-testid="impersonation-banner"] { display: none !important; }
  :root { --impersonation-offset: 0px !important; }
`;
const NO_HOVER_CSS = '* { pointer-events: none !important; cursor: default !important; }';

export async function record(specPath, { headed = false, setupOnly = false } = {}) {
  const cfg = loadConfig();
  const { spec, slug, outDir } = loadSpec(specPath);
  const AUTH = authFor(spec.account);
  if (!fs.existsSync(AUTH)) {
    throw new Error(spec.account
      ? `No saved sign-in for "${spec.account}". Run \`npm run login -- --as ${spec.account}\` first.`
      : 'No saved sign-in. Run `npm run login` first.');
  }
  const recDir = path.join(outDir, 'recording');
  if (!setupOnly) {
    fs.rmSync(recDir, { recursive: true, force: true });
    fs.mkdirSync(recDir, { recursive: true });
  }

  const viewport = spec.viewport || cfg.viewport;
  const scale = cfg.captureScale || 2;
  const browser = await chromium.launch({ headless: !headed });
  const context = await browser.newContext({
    viewport, deviceScaleFactor: scale, storageState: AUTH, locale: 'en-US',
    timezoneId: cfg.timezone, reducedMotion: 'reduce',
  });
  // Kala asks "Timezone Mismatch Detected" when the recording browser's timezone differs from the
  // person's Kala timezone. Answer it as already dismissed, so it never pops up in a video.
  await context.addInitScript(() => {
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (key) {
      if (typeof key === 'string' && key.startsWith('tz-mismatch-suppressed:')) {
        return JSON.stringify({ suppressedAt: Date.now(), suppressedDeviceTz: Intl.DateTimeFormat().resolvedOptions().timeZone });
      }
      return get.call(this, key);
    };
  });
  await context.addInitScript((css) => {
    document.addEventListener('DOMContentLoaded', () => {
      document.documentElement.setAttribute('spellcheck', 'false');
      const st = document.createElement('style');
      st.textContent = css;
      document.head.appendChild(st);
    });
  }, HIDE_CSS);
  const page = await context.newPage();
  const base = new URL(cfg.baseUrl);

  async function clean() {
    await page.addStyleTag({ content: CLEAN_CSS }).catch(() => {});
    await page.evaluate(() => document.querySelectorAll('input,textarea,[contenteditable]').forEach((e) => (e.spellcheck = false))).catch(() => {});
  }
  async function settle(ms = cfg.settleMs) {
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(ms);
  }
  // Locator from a spec target: {role,name} | {label} | {placeholder} | {text} | {css}, optional within (css) and nth.
  function loc(t) {
    if (!t) return null;
    if (typeof t === 'string') t = { text: t };
    const scope = t.within ? page.locator(t.within).last() : page;
    let l;
    if (t.role) l = scope.getByRole(t.role, { name: t.name, exact: t.exact ?? true });
    else if (t.label) l = scope.getByLabel(t.label, { exact: t.exact ?? true });
    else if (t.placeholder) l = scope.getByPlaceholder(t.placeholder, { exact: t.exact ?? true });
    else if (t.text) l = scope.getByText(t.text, { exact: t.exact ?? true });
    else if (t.css) l = scope.locator(t.css);
    else throw new Error(`Unknown target ${JSON.stringify(t)}`);
    return t.nth != null ? l.nth(t.nth) : l.first();
  }
  async function box(l) {
    if (!l) return null;
    const b = await l.boundingBox();
    return b && { x: b.x * scale, y: b.y * scale, w: b.width * scale, h: b.height * scale };
  }
  // A focus/highlight can be one target or a list of targets: a list frames all of them together.
  async function boxOf(t) {
    if (!t) return null;
    const boxes = [];
    for (const one of Array.isArray(t) ? t : [t]) {
      const b = await box(loc(one));
      if (b) boxes.push(b);
    }
    if (!boxes.length) return null;
    const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
    const r = Math.max(...boxes.map((b) => b.x + b.w)), btm = Math.max(...boxes.map((b) => b.y + b.h));
    return { x, y, w: r - x, h: btm - y };
  }
  let n = 0;
  async function shot() {
    const file = `${String(n++).padStart(2, '0')}.png`;
    const tag = await page.addStyleTag({ content: NO_HOVER_CSS });
    await page.mouse.move(viewport.width - 2, viewport.height - 2);
    await page.waitForTimeout(80);
    await page.screenshot({ path: path.join(recDir, file), animations: 'disabled', caret: 'hide' });
    await tag.evaluate((e) => e.remove()).catch(() => {});
    return file;
  }

  await page.goto(new URL(spec.start || '/tracker', base).href);
  await settle();
  if (new URL(page.url()).host !== base.host) {
    await browser.close();
    throw new Error(`Kala sent you to the sign-in page: your saved sign-in expired. Run \`npm run login${spec.account ? ` -- --as ${spec.account}` : ''}\` again.`);
  }
  if (spec.account) {
    const acting = await page.locator('[data-testid="impersonation-banner"]').count();
    if (!acting) {
      await browser.close();
      throw new Error(`The "${spec.account}" sign-in is no longer impersonating anyone. Run \`npm run login -- --as ${spec.account}\` again.`);
    }
    log(`Recording as "${spec.account}" (impersonation bar hidden).`);
  }
  if (setupOnly && !spec.setup) {
    await browser.close();
    log('This script has no `setup:` section, so there is nothing to prepare.');
    return null;
  }
  // Your own Admin sign-in, opened only when needed: an impersonated person can't change older
  // entries or approve their own requests, so setup and `do: approveTimeOff` act through it.
  let adminPage = null;
  async function getAdmin() {
    if (adminPage) return adminPage;
    if (!fs.existsSync(ADMIN_AUTH)) throw new Error('This needs your own Admin sign-in too. Run `npm run login` first.');
    const ctx = await browser.newContext({ storageState: ADMIN_AUTH });
    adminPage = await ctx.newPage();
    await adminPage.goto(new URL('/tracker', base).href);
    if (new URL(adminPage.url()).host !== base.host) throw new Error('Your own Admin sign-in expired (the plain one, not an impersonated `--as` one). Run `npm run login` with no `--as`, sign in as yourself, and don\'t impersonate anyone.');
    return adminPage;
  }
  if (spec.setup) {
    try {
      await runSetup(page, spec.setup, spec.account ? await getAdmin() : null);
    } catch (e) {
      await browser.close();
      throw e;
    }
    if (setupOnly) {
      await browser.close();
      log('Setup done. Nothing was recorded.');
      return null;
    }
    await page.reload();
    await settle();
  }
  await clean();
  const first = await shot();
  const steps = [];

  for (const [i, s] of (spec.steps || []).entries()) {
    const label = s.caption || s.do || `step ${i + 1}`;
    log(`step ${i + 1}/${spec.steps.length}: ${label.replace(/\*\*/g, '')}`);
    const target = loc(s.target);
    if (target) await target.waitFor({ state: 'visible', timeout: 15000 });
    const targetBox = await box(target);
    const action = s.do || (s.target ? 'show' : 'show');

    // Kala asks some questions with the browser's own confirm() pop-up (delete a task, remove a project
    // member). The recorder answers "Cancel" by default; `acceptConfirm: true` answers "OK" instead.
    if (s.acceptConfirm) page.once('dialog', (d) => d.accept().catch(() => {}));

    if (action === 'click') await target.click();
    else if (action === 'type') {
      await target.click();
      if (s.clear) await page.keyboard.press('ControlOrMeta+a');
      // `text: { env: NAME }` types a secret (an API key) from an environment variable, so it never
      // sits in the script file. Kala shows it masked; it is never logged.
      const text = s.text && typeof s.text === 'object' ? process.env[s.text.env] : s.text;
      if (text == null || text === '') throw new Error(`Step ${i + 1}: set the ${s.text?.env} environment variable first.`);
      await target.pressSequentially(String(text), { delay: 20 });
      if (s.press) await page.keyboard.press(s.press);
    } else if (action === 'key') await page.keyboard.press(s.key);
    else if (action === 'wait') await page.waitForTimeout((s.seconds || 3) * 1000);
    else if (action === 'reload') { await page.reload(); }
    else if (action === 'approveTimeOff') {
      // Approve this person's pending time-off requests as you (Admin), then reload so the page shows it.
      await approvePendingTimeOff(page, spec.account ? await getAdmin() : page);
      await page.reload();
    }
    else if (action === 'upload') {
      // Attach a file without opening the system file picker: set it on the form's file input.
      // file: path from the kala-tutorials folder; input: css of the <input type=file> (default: the dialog's).
      const file = path.resolve(ROOT, String(s.file));
      if (!fs.existsSync(file)) throw new Error(`upload: file not found: ${s.file}`);
      await page.locator(s.input || '[role=dialog] input[type=file]').first().setInputFiles(file);
    }
    else if (action === 'approveReimbursement') {
      // Approve this person's pending reimbursements as you (Admin), then reload so the page shows it.
      await approvePendingReimbursements(page, spec.account ? await getAdmin() : page);
      await page.reload();
    }
    else if (action === 'goto') { await page.goto(new URL(s.path, base).href); }
    else if (action !== 'show') throw new Error(`Unknown action "${action}" in step ${i + 1}`);

    if (s.waitFor) {
      try {
        await loc(s.waitFor).waitFor({ state: 'visible', timeout: 15000 });
      } catch (e) {
        // Save what was on screen (an error message, a form that didn't close) before giving up.
        const failShot = path.join(recDir, `FAILED-step-${i + 1}.png`);
        await page.screenshot({ path: failShot }).catch(() => {});
        const toast = (await page.locator('[data-sonner-toast]').allInnerTexts().catch(() => [])).join(' | ').trim();
        await browser.close();
        throw new Error(`Step ${i + 1} ("${label.replace(/\*\*/g, '')}"): what it waits for never appeared.` +
          (toast ? ` Kala said: "${toast}".` : '') + ` Screenshot: ${path.relative(process.cwd(), failShot)}`);
      }
    }
    await settle(s.settleMs);
    await clean();
    if (s.blur !== false) await page.evaluate(() => document.activeElement?.blur?.()).catch(() => {});
    const focusBox = await boxOf(s.focus);
    const highlightBox = await boxOf(s.highlight);
    const file = await shot();
    steps.push({
      caption: s.caption || '', section: s.section || null, action, text: s.text && typeof s.text === 'object' ? '•'.repeat(24) : (s.text ?? null), // a secret is shown as dots
      hidden: !!s.hidden, zoom: s.zoom ?? null, wide: !!s.wide, hold: s.hold || 0, duration: s.duration ?? null,
      targetBox, focusBox, highlightBox, shot: file,
    });
  }

  const rec = {
    slug, title: spec.title, eyebrow: spec.eyebrow, path: spec.path, tagline: spec.tagline, footer: spec.footer,
    viewport, scale, size: { width: viewport.width * scale, height: viewport.height * scale },
    first, steps, recordedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(recDir, 'recording.json'), JSON.stringify(rec, null, 2));
  await browser.close();
  log(`Recorded ${steps.length} steps to ${path.relative(process.cwd(), recDir)}`);
  return rec;
}

if (import.meta.url === `file://${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('record.mjs')) {
  record(process.argv[2], { headed: process.argv.includes('--headed') }).catch((e) => { console.error(e.message || e); process.exit(1); });
}
