import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useTempEnv } from './helpers.js';

useTempEnv();
const { db } = await import('../src/db.js');
const { ingestEvidence } = await import('../src/pipeline/ingest.js');
import type { RawEvidence, ReleaseRow } from '../src/types.js';

function addArtist(name: string): number {
  const r = db.prepare(`INSERT INTO artists (canonical_name, normalized_name) VALUES (?, ?)`).run(name, name.toLowerCase());
  const id = Number(r.lastInsertRowid);
  db.prepare(`INSERT INTO subscriptions (artist_id) VALUES (?)`).run(id);
  return id;
}

let key = 0;
function ev(artist_id: number, title: string, fields: RawEvidence['extracted_fields'], over: Partial<RawEvidence> = {}): RawEvidence {
  key++;
  return {
    artist_id, source_type: 'deezer', source_key: `k${key}`, source_url: `https://www.deezer.com/track/${key}`,
    published_at: fields.release_date ?? null, raw_title: title, extracted_fields: fields, ...over,
  };
}

const releasesOf = (artistId: number) =>
  db.prepare('SELECT * FROM releases WHERE artist_id = ? ORDER BY id').all(artistId) as ReleaseRow[];

test('item 10: the same ISRC under two followed artists makes one release each', () => {
  const a = addArtist('Alpha');
  const b = addArtist('Beta');
  ingestEvidence([ev(a, 'Duet', { release_kind: 'song', track_count: 1, isrc: 'GBAAA2600010', release_date: '2026-12-01' })]);
  ingestEvidence([ev(b, 'Duet', { release_kind: 'song', track_count: 1, isrc: 'GBAAA2600010', release_date: '2026-12-01' })]);
  assert.equal(releasesOf(a).length, 1);
  assert.equal(releasesOf(b).length, 1, 'artist B got no release: its evidence merged into artist A');
});

test('item 10: a new "Intro" does not merge into an old one', () => {
  const a = addArtist('Gamma');
  ingestEvidence([ev(a, 'Intro', { release_kind: 'album', track_count: 10, release_date: '2019-03-01' })]);
  ingestEvidence([ev(a, 'Intro', { release_kind: 'album', track_count: 12, release_date: '2026-12-01' })]);
  assert.equal(releasesOf(a).length, 2);
});

test('item 10: the same title from two sources a day apart still merges', () => {
  const a = addArtist('Delta');
  ingestEvidence([ev(a, 'Single Thing', { release_kind: 'song', track_count: 1, release_date: '2026-12-01' })]);
  ingestEvidence([ev(a, 'Single Thing', { release_kind: 'single', track_count: 1, release_date: '2026-12-02' }, { source_type: 'spotify' })]);
  assert.equal(releasesOf(a).length, 1);
});

test('item 10: re-polling old undated evidence does not split its release', () => {
  const a = addArtist('Zeta');
  const e = ev(a, 'Old Undated', { release_kind: 'song' }, { published_at: null });
  ingestEvidence([e]);
  db.prepare(`UPDATE releases SET first_seen_at = datetime('now', '-400 days') WHERE artist_id = ?`).run(a);
  ingestEvidence([e]);
  ingestEvidence([e]);
  assert.equal(releasesOf(a).length, 1);
});

test('item 3: non-http URLs are dropped at ingest', () => {
  const a = addArtist('Epsilon');
  ingestEvidence([ev(a, 'Bad Links', {
    release_kind: 'song', track_count: 1, release_date: '2026-12-01',
    image_url: 'javascript:alert(1)', preview_url: 'data:audio/mp3;base64,AAAA',
  }, { source_url: 'javascript:alert(document.cookie)' })]);
  const [r] = releasesOf(a);
  assert.equal(r.canonical_url, null);
  assert.equal(r.image_url, null);
  assert.equal(r.preview_url, null);
  const ok = ev(a, 'Good Links', { release_kind: 'song', image_url: 'https://img.example/x.jpg' }, { source_url: 'https://example.com/a' });
  ingestEvidence([ok]);
  const good = releasesOf(a).find((x) => x.display_title === 'Good Links')!;
  assert.equal(good.canonical_url, 'https://example.com/a');
  assert.equal(good.image_url, 'https://img.example/x.jpg');
});
