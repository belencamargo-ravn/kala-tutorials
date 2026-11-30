// Opens a real browser window so you can sign in to Kala once.
//   npm run login                 -> your own sign-in, saved to auth/state.json
//   npm run login -- --as member  -> sign in as an Admin, impersonate a user, saved to auth/member.json
//                                    (a spec with `account: member` then records as that user)
// Everything in auth/ is private and git-ignored.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { AUTH, authFor, loadConfig, log } from './lib.mjs';

const i = process.argv.indexOf('--as');
const account = i > -1 ? process.argv[i + 1] : null;
if (i > -1 && (!account || !/^[\w-]+$/.test(account))) {
  log('Give the account a short name, e.g. `npm run login -- --as member`.');
  process.exit(1);
}
const out = authFor(account);

const cfg = loadConfig();
const base = new URL(cfg.baseUrl);
// A normal, resizable window (maximize it if a page is cut off): the recording size doesn't matter here.
const browser = await chromium.launch({ headless: false, args: ['--start-maximized'] });
// Start from your own saved sign-in when there is one, so you don't have to sign in again.
const context = await browser.newContext({
  viewport: null,
  ...(account && fs.existsSync(AUTH) ? { storageState: AUTH } : {}),
});
const page = await context.newPage();
await page.goto(new URL(account ? '/settings/members' : '/tracker', base).href);

const onKala = () => new URL(page.url()).host === base.host;
const deadline = Date.now() + 10 * 60 * 1000;
let done = false;

if (!account) {
  log('Sign in to Kala in the window that just opened. It closes by itself when you reach the Tracker.');
  while (Date.now() < deadline && !done) {
    done = onKala() && new URL(page.url()).pathname.startsWith('/tracker');
    if (!done) await page.waitForTimeout(1000);
  }
} else {
  log(`Setting up the "${account}" account. In the window that just opened:`);
  log('  1. Sign in as an Admin, if Kala asks.');
  log('  2. In Settings > Members, click Impersonate on the person to record as.');
  log('     (It is at the right end of their row: maximize the window or scroll the table sideways.)');
  log('  The window closes by itself once the red "Acting as" bar appears.');
  while (Date.now() < deadline && !done) {
    // Impersonating reloads the page; a check that lands mid-reload just counts as "not yet".
    const bars = await page.locator('[data-testid="impersonation-banner"]').count().catch(() => 0);
    done = onKala() && bars > 0;
    if (!done) await page.waitForTimeout(1000);
  }
}

if (!done) {
  log(`Timed out after 10 minutes. Run \`npm run login${account ? ` -- --as ${account}` : ''}\` again.`);
  await browser.close();
  process.exit(1);
}
await page.waitForTimeout(1500);
fs.mkdirSync(path.dirname(out), { recursive: true });
await context.storageState({ path: out });
log(account
  ? `Saved to auth/${account}.json. Add \`account: ${account}\` to a spec to record as this person.`
  : 'Saved your sign-in to auth/state.json. You can now run `npm run tutorial specs/track-time.yml`.');
await browser.close();
