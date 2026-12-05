import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreRelease } from '../src/pipeline/scorer.js';
import type { EvidenceRow, ReleaseRow, SourceType } from '../src/types.js';

const NOW = new Date('2026-12-04T12:00:00Z');

function day(offset: number): string {
  return new Date(Date.UTC(2026, 11, 4 + offset)).toISOString().slice(0, 10);
}

function release(over: Partial<ReleaseRow> = {}): ReleaseRow {
  return {
    id: 1, artist_id: 1, normalized_title: 'song', display_title: 'Song',
    release_kind: 'unknown', track_count: null, duration_seconds: null, isrc: null, upc: null,
    release_date: null, first_seen_at: '2026-12-04 10:00:00', state: 'pending',
    confidence_score: 0, confidence_reasons: '[]', canonical_url: null, image_url: null,
    preview_url: null, listen_later_at: null,
    ...over,
  };
}

function evidence(source_type: SourceType, published_at: string | null = null): EvidenceRow {
  return {
    id: 1, release_id: 1, artist_id: 1, source_type, source_key: 'k', source_url: null,
    observed_at: '2026-12-04 10:00:00', published_at, raw_title: 'Song',
    extracted_fields_json: '{}', trust_weight: 0.8,
  };
}

const FRESH = 'release date in watch window';

test('item 8: a release dated 25 days in the future gets no freshness bonus', () => {
  const r = scoreRelease(release({ release_kind: 'single', release_date: day(25) }), [evidence('deezer')], 'strict_new_songs', NOW);
  assert.ok(!r.reasons.includes(FRESH), JSON.stringify(r.reasons));
});

test('item 8: today and the past 30 days still get the bonus', () => {
  for (const off of [0, -1, -30]) {
    const r = scoreRelease(release({ release_kind: 'single', release_date: day(off) }), [evidence('deezer')], 'strict_new_songs', NOW);
    assert.ok(r.reasons.includes(FRESH), `offset ${off}: ${JSON.stringify(r.reasons)}`);
  }
});

test('item 8: 31 days ago gets no bonus', () => {
  const r = scoreRelease(release({ release_kind: 'single', release_date: day(-31) }), [evidence('deezer')], 'strict_new_songs', NOW);
  assert.ok(!r.reasons.includes(FRESH));
});

test('item 5: a fresh post on the artist\'s own feed reaches the feed (hold)', () => {
  const r = scoreRelease(release({ display_title: 'New Song' }), [evidence('rss', `${day(-3)}T09:00:00.000Z`)], 'strict_new_songs', NOW);
  assert.equal(r.decision, 'hold', JSON.stringify(r));
});

test('item 5: an old feed post, or a teaser post, is still discarded', () => {
  const old = scoreRelease(release({ display_title: 'Old Song' }), [evidence('rss', `${day(-200)}T09:00:00.000Z`)], 'strict_new_songs', NOW);
  assert.equal(old.decision, 'discard');
  const teaser = scoreRelease(release({ display_title: 'New Song (Official Teaser)' }), [evidence('rss', `${day(-1)}T09:00:00.000Z`)], 'strict_new_songs', NOW);
  assert.equal(teaser.decision, 'discard');
  const future = scoreRelease(release({ display_title: 'Song' }), [evidence('rss', `${day(10)}T09:00:00.000Z`)], 'strict_new_songs', NOW);
  assert.equal(future.decision, 'discard');
});

test('item 6: an album track (album type, 12 tracks) does not notify in strict mode', () => {
  const r = scoreRelease(release({
    release_kind: 'album', track_count: 12, duration_seconds: 200, isrc: 'GBAAA2600001', release_date: day(-2),
  }), [evidence('deezer')], 'strict_new_songs', NOW);
  assert.notEqual(r.decision, 'notify', JSON.stringify(r));
});

test('item 6: a one-track single still notifies', () => {
  const r = scoreRelease(release({
    release_kind: 'song', track_count: 1, duration_seconds: 200, isrc: 'GBAAA2600001', release_date: day(-2),
  }), [evidence('deezer')], 'strict_new_songs', NOW);
  assert.equal(r.decision, 'notify');
});

test('item 11: singles_and_featured penalizes albums but not EPs', () => {
  const album = release({ release_kind: 'album', track_count: 12, release_date: day(-2) });
  const ep = release({ release_kind: 'ep', track_count: 5, release_date: day(-2) });
  const ev = [evidence('deezer')];
  const sfAlbum = scoreRelease(album, ev, 'singles_and_featured', NOW);
  const allAlbum = scoreRelease(album, ev, 'all_official_music', NOW);
  assert.ok(sfAlbum.score < allAlbum.score, `${sfAlbum.score} vs ${allAlbum.score}`);
  assert.ok(sfAlbum.reasons.some((x) => x.includes('singles_and_featured')), JSON.stringify(sfAlbum.reasons));
  const sfEp = scoreRelease(ep, ev, 'singles_and_featured', NOW);
  const strictEp = scoreRelease(ep, ev, 'strict_new_songs', NOW);
  assert.ok(sfEp.score > strictEp.score, `${sfEp.score} vs ${strictEp.score}`);
});
