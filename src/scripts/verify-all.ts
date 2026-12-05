/**
 * Verify every saved artist's identity against MusicBrainz and print a report.
 *
 *   npm run verify
 *
 * Flags artists whose stored platform IDs point to a *different* same-named
 * artist (mismatch), and those that can't be confirmed (unverified).
 */
import { db } from '../db.js';
import { verifyArtist, saveVerification } from '../verify.js';
import type { ArtistRow } from '../types.js';

const artists = db.prepare('SELECT * FROM artists ORDER BY canonical_name COLLATE NOCASE').all() as ArtistRow[];
console.log(`Verifying ${artists.length} artists against MusicBrainz (1 req/sec, please wait)...\n`);

const mism: string[] = [];
const unver: string[] = [];

for (const a of artists) {
  try {
    const r = await verifyArtist(a);
    saveVerification(a.id, r);
    const icon = r.status === 'verified' ? '✓' : r.status === 'mismatch' ? '⚠' : '?';
    console.log(`${icon} ${a.canonical_name}`);
    if (r.status === 'mismatch') {
      mism.push(a.canonical_name);
      for (const m of r.mismatches) {
        console.log(`    ${m.platform}: saved ${m.stored} → MusicBrainz says ${m.verified}`);
      }
    } else if (r.status === 'unverified') {
      unver.push(a.canonical_name);
      console.log(`    ${r.note}`);
    }
  } catch (err) {
    console.log(`! ${a.canonical_name}  (error: ${(err as Error).message})`);
  }
}

console.log(`\n-- Summary --`);
console.log(`Verified:   ${artists.length - mism.length - unver.length}`);
console.log(`Mismatch:   ${mism.length}${mism.length ? '  -> ' + mism.join(', ') : ''}`);
console.log(`Unverified: ${unver.length}${unver.length ? '  -> ' + unver.join(', ') : ''}`);
// No process.exit(): it can truncate buffered stdout when piped to a file.
// better-sqlite3 is synchronous and holds no event-loop handle, so the script
// exits on its own once the keep-alive sockets idle out.
