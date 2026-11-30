// One command: record -> quality check -> render.  Usage: npm run tutorial specs/track-time.yml
// Several at once: npm run tutorial specs/track-time.yml specs/time-off.yml   (or: npm run tutorial specs/*.yml)
import { record } from './record.mjs';
import { check } from './check.mjs';
import { render } from './render.mjs';
import { log } from './lib.mjs';

const specs = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!specs.length) { console.error('Usage: npm run tutorial specs/<name>.yml [more specs...]'); process.exit(1); }
const failed = [];
for (const s of specs) {
  try {
    log(`=== ${s} ===`);
    await record(s);
    if (!(await check(s))) throw new Error('quality check failed (see above)');
    await render(s);
  } catch (e) { log(`FAILED ${s}: ${e.message || e}`); failed.push(s); }
}
if (failed.length) { log(`Finished with ${failed.length} failure(s): ${failed.join(', ')}`); process.exit(1); }
log(`All ${specs.length} video(s) done. Look in out/<name>/ for the .mp4, .srt and preview-sheet.png.`);
