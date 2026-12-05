import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { useTempEnv, startServer } from './helpers.js';

useTempEnv();
const deezer = await import('../src/adapters/deezer.js');
const itunes = await import('../src/adapters/itunes.js');
const rss = await import('../src/adapters/rss.js');
import type { ArtistRow } from '../src/types.js';

function artist(over: Partial<ArtistRow>): ArtistRow {
  return { id: 1, canonical_name: 'Test', normalized_name: 'test', entity_type: 'artist', status: 'active', ...over } as ArtistRow;
}

const realFetch = globalThis.fetch;
function mockFetch(routes: Record<string, unknown>): void {
  globalThis.fetch = (async (input: string | URL | Request) => {
    const u = new URL(String(input));
    const body = routes[u.pathname];
    if (body === undefined) return new Response('not found', { status: 404 });
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
}
after(() => { globalThis.fetch = realFetch; });

test('item 6: Deezer album tracks carry the album type and track count', async () => {
  mockFetch({
    '/artist/7/albums': { data: [
      { id: 10, title: 'The LP', record_type: 'album', nb_tracks: 12, release_date: '2026-12-01' },
      { id: 11, title: 'Hit', record_type: 'single', nb_tracks: 1, release_date: '2026-12-02' },
    ] },
    '/album/10': { id: 10, title: 'The LP', tracks: { data: [{ id: 100, title: 'Deep Cut', duration: 200, isrc: 'GBAAA2600001' }] } },
    '/album/11': { id: 11, title: 'Hit', tracks: { data: [{ id: 110, title: 'Hit', duration: 180, isrc: 'GBAAA2600002' }] } },
  });
  const ev = await deezer.fetchEvidenceForArtist(artist({ deezer_id: '7' }));
  const cut = ev.find((e) => e.raw_title === 'Deep Cut')!;
  const hit = ev.find((e) => e.raw_title === 'Hit')!;
  assert.equal(cut.extracted_fields.release_kind, 'album');
  assert.equal(cut.extracted_fields.track_count, 12);
  assert.equal(hit.extracted_fields.release_kind, 'song');
  assert.equal(hit.extracted_fields.track_count, 1);
});

test('item 6: iTunes album tracks carry the collection type and track count', async () => {
  mockFetch({
    '/lookup': { results: [
      { wrapperType: 'artist', artistId: 5 },
      { wrapperType: 'track', kind: 'song', trackId: 1, trackName: 'Deep Cut', collectionName: 'The LP', trackCount: 12, releaseDate: '2026-12-01T08:00:00Z', trackTimeMillis: 200000 },
      { wrapperType: 'track', kind: 'song', trackId: 2, trackName: 'Hit', collectionName: 'Hit - Single', trackCount: 1, releaseDate: '2026-12-02T08:00:00Z', trackTimeMillis: 180000 },
      { wrapperType: 'track', kind: 'song', trackId: 3, trackName: 'Side B', collectionName: 'Pair - Single', trackCount: 2, releaseDate: '2026-12-02T08:00:00Z' },
      { wrapperType: 'track', kind: 'song', trackId: 4, trackName: 'Four', collectionName: 'Small - EP', trackCount: 5, releaseDate: '2026-12-02T08:00:00Z' },
    ] },
  });
  const ev = await itunes.fetchEvidenceForArtist(artist({ itunes_artist_id: '5' }));
  const by = (t: string) => ev.find((e) => e.raw_title === t)!.extracted_fields;
  assert.equal(by('Deep Cut').release_kind, 'album');
  assert.equal(by('Deep Cut').track_count, 12);
  assert.equal(by('Hit').release_kind, 'song');
  assert.equal(by('Hit').track_count, 1);
  assert.equal(by('Side B').release_kind, 'single');
  assert.equal(by('Side B').track_count, 2);
  assert.equal(by('Four').release_kind, 'ep');
});

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>t</title>
<item><title>Good</title><link>https://example.com/good</link><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate></item>
<item><title>Bad</title><link>javascript:alert(1)</link><pubDate>Tue, 01 Dec 2026 10:00:00 GMT</pubDate></item>
</channel></rss>`;

test('item 5: a feed that cannot be fetched or parsed throws instead of looking healthy', async () => {
  globalThis.fetch = realFetch;
  const srv = await startServer((req) => req.url === '/broken'
    ? { body: 'this is not a feed' }
    : { status: 404, body: 'gone' });
  try {
    await assert.rejects(rss.fetchEvidenceForArtist(artist({ rss_url: `${srv.url}/broken` })));
    await assert.rejects(rss.fetchEvidenceForArtist(artist({ rss_url: `${srv.url}/missing` })));
  } finally {
    await srv.close();
  }
});

test('item 5: a dead feed shows up as an error in source health', async () => {
  globalThis.fetch = realFetch;
  const { db } = await import('../src/db.js');
  const scheduler = await import('../src/scheduler.js');
  const srv = await startServer(() => ({ status: 404, body: 'gone' }));
  try {
    const r = db.prepare(`INSERT INTO artists (canonical_name, normalized_name, rss_url) VALUES ('Feed Only', 'feed only', ?)`).run(`${srv.url}/feed`);
    await scheduler.runArtistOnce(Number(r.lastInsertRowid));
    const rssHealth = scheduler.adapterHealthReport().rss;
    assert.equal(rssHealth.err_count, 1, JSON.stringify(rssHealth));
    assert.match(rssHealth.last_error ?? '', /404/);
  } finally {
    await srv.close();
  }
});

test('item 3: feed items with a non-http link are dropped', async () => {
  globalThis.fetch = realFetch;
  const srv = await startServer(() => ({ type: 'application/rss+xml', body: RSS }));
  try {
    const ev = await rss.fetchEvidenceForArtist(artist({ rss_url: `${srv.url}/feed` }));
    assert.deepEqual(ev.map((e) => e.source_url), ['https://example.com/good']);
  } finally {
    await srv.close();
  }
});
