// Runs only a script's `setup:` (clean up and fill data in Kala), without recording.
// Usage: npm run prep specs/track-time.yml
import { record } from './record.mjs';

record(process.argv[2], { setupOnly: true }).catch((e) => { console.error(e.message || e); process.exit(1); });
