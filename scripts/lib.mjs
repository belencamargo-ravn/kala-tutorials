import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const AUTH = path.join(ROOT, 'auth', 'state.json');
// Saved sign-in for a spec's `account:` (e.g. auth/member.json from `npm run login -- --as member`).
export function authFor(account) {
  return account ? path.join(ROOT, 'auth', `${account}.json`) : AUTH;
}

export function loadConfig() {
  return JSON.parse(fs.readFileSync(path.join(ROOT, 'kala-tutorials.config.json'), 'utf8'));
}

export function loadSpec(specPath) {
  if (!specPath) throw new Error('Pass a spec file, e.g. specs/track-time.yml');
  const abs = path.resolve(specPath);
  const spec = YAML.parse(fs.readFileSync(abs, 'utf8'));
  const slug = path.basename(abs, path.extname(abs));
  return { spec, slug, outDir: path.join(ROOT, 'out', slug) };
}

export function log(...a) {
  console.log('[kala-tutorials]', ...a);
}

// Finds ffmpeg: $FFMPEG, then the copy bundled by npm (ffmpeg-static), then winget's install, then PATH.
export async function ffmpegPath() {
  if (process.env.FFMPEG) return process.env.FFMPEG;
  try {
    const mod = await import('ffmpeg-static');
    const p = mod.default || mod;
    if (p && fs.existsSync(p)) return p;
  } catch {}
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    const link = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'ffmpeg.exe');
    if (fs.existsSync(link)) return link;
    const pk = path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Packages');
    if (fs.existsSync(pk)) {
      for (const d of fs.readdirSync(pk).filter((n) => n.startsWith('Gyan.FFmpeg'))) {
        for (const sub of fs.readdirSync(path.join(pk, d))) {
          const exe = path.join(pk, d, sub, 'bin', 'ffmpeg.exe');
          if (fs.existsSync(exe)) return exe;
        }
      }
    }
  }
  return 'ffmpeg';
}
