import { db } from './db.js';
import * as mb from './adapters/musicbrainz.js';
import { normalizeArtistName } from './util.js';
import type { ArtistRow } from './types.js';

export type VerificationStatus = 'verified' | 'mismatch' | 'unverified';

export interface PlatformMismatch {
  platform: 'spotify' | 'deezer' | 'itunes';
  stored: string;
  verified: string; // what MusicBrainz links instead
}

export interface VerificationReport {
  status: VerificationStatus;
  mbid: string | null;
  mbName: string | null;
  confirmed: string[];          // platforms whose stored ID matches MusicBrainz
  mismatches: PlatformMismatch[];
  note: string;
}

const PLATFORM_FIELD = {
  spotify: 'spotify_id',
  deezer: 'deezer_id',
  itunes: 'itunes_artist_id',
} as const;

/**
 * Confirm a saved artist's identity by anchoring on MusicBrainz.
 *
 * Strategy:
 *  1. Find a MusicBrainz anchor: the stored MBID, or an exact URL lookup of a
 *     stored Spotify/Deezer profile (those URLs are slug-free so MB can match).
 *  2. Read the artist's verified external links from MusicBrainz.
 *  3. Compare each stored platform ID to the verified one. A stored ID that
 *     differs from the MB-linked ID means we saved a *different* artist who
 *     shares the name (the "wrong Ashlee" case).
 *  4. With no MB anchor and no Spotify/Deezer to look up, fall back to a name
 *     search and try to match the stored iTunes ID against any same-named MB
 *     artist's Apple Music link.
 */
export async function verifyArtist(artist: ArtistRow): Promise<VerificationReport> {
  const empty = (status: VerificationStatus, note: string, mbid: string | null = null, mbName: string | null = null): VerificationReport =>
    ({ status, mbid, mbName, confirmed: [], mismatches: [], note });

  // 1. Establish a MusicBrainz anchor
  let mbid = artist.musicbrainz_id;
  let mbName: string | null = null;

  if (!mbid && artist.spotify_id) {
    const hit = await mb.lookupArtistByUrl(`https://open.spotify.com/artist/${artist.spotify_id}`);
    if (hit) { mbid = hit.mbid; mbName = hit.name; }
  }
  if (!mbid && artist.deezer_id) {
    const hit = await mb.lookupArtistByUrl(`https://www.deezer.com/artist/${artist.deezer_id}`);
    if (hit) { mbid = hit.mbid; mbName = hit.name; }
  }

  // 2/4. iTunes-only (or unmatched) fallback: name search, match by Apple Music id
  if (!mbid) {
    if (!artist.itunes_artist_id) {
      return empty('unverified', 'Not found in MusicBrainz (no Spotify/Deezer link to anchor on).');
    }
    const hits = await mb.searchArtists(artist.canonical_name, 6);
    const norm = normalizeArtistName(artist.canonical_name);
    const sameName = hits.filter((h) => normalizeArtistName(h.name) === norm);
    for (const h of sameName) {
      const ext = await mb.getArtistExternalIds(h.id);
      if (ext?.itunes_artist_id === artist.itunes_artist_id) {
        // MB confirms this exact Apple Music id belongs to a same-named artist
        return finalize(artist, h.id, h.name, ext);
      }
    }
    return empty(
      'unverified',
      sameName.length
        ? `MusicBrainz has ${sameName.length} artist(s) named "${artist.canonical_name}" but none link this Apple Music id, so it can't be confirmed.`
        : 'Not found in MusicBrainz.',
    );
  }

  // 3. Compare stored IDs to MusicBrainz's verified links
  const ext = await mb.getArtistExternalIds(mbid);
  if (!ext) return empty('unverified', 'Could not read MusicBrainz links.', mbid, mbName);
  return finalize(artist, mbid, mbName, ext);
}

function finalize(artist: ArtistRow, mbid: string, mbName: string | null, ext: mb.MbExternalIds): VerificationReport {
  const confirmed: string[] = [];
  const mismatches: PlatformMismatch[] = [];

  (['spotify', 'deezer', 'itunes'] as const).forEach((platform) => {
    const stored = artist[PLATFORM_FIELD[platform]] as string | null;
    const verified = ext[PLATFORM_FIELD[platform] as keyof mb.MbExternalIds] as string | undefined;
    if (stored && verified) {
      if (stored === verified) confirmed.push(platform);
      else mismatches.push({ platform, stored, verified });
    }
  });

  let status: VerificationStatus;
  let note: string;
  if (mismatches.length) {
    status = 'mismatch';
    note = `MusicBrainz links a different ${mismatches.map((m) => m.platform).join(', ')} account for this artist; the saved one may be a different artist with the same name.`;
  } else if (confirmed.length) {
    status = 'verified';
    note = `Confirmed against MusicBrainz (${confirmed.join(', ')}).`;
  } else {
    status = 'verified';
    note = 'Linked to MusicBrainz, but it lists no other platform IDs to cross-check.';
  }
  return { status, mbid, mbName, confirmed, mismatches, note };
}

export function saveVerification(artistId: number, report: VerificationReport): void {
  // Persist the verification result. Try to backfill a discovered MBID, but
  // never let the UNIQUE(musicbrainz_id) constraint break the save.
  if (report.mbid) {
    const clash = db
      .prepare('SELECT id FROM artists WHERE musicbrainz_id = ? AND id != ?')
      .get(report.mbid, artistId);
    if (!clash) {
      try {
        db.prepare(
          `UPDATE artists
           SET verification_status = ?, verification_note = ?,
               musicbrainz_id = COALESCE(musicbrainz_id, ?), verified_at = datetime('now')
           WHERE id = ?`,
        ).run(report.status, report.note, report.mbid, artistId);
        return;
      } catch { /* fall through to no-mbid update */ }
    }
  }
  db.prepare(
    `UPDATE artists
     SET verification_status = ?, verification_note = ?, verified_at = datetime('now')
     WHERE id = ?`,
  ).run(report.status, report.note, artistId);
}
