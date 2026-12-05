import { db } from './db.js';
import { cleanText, normalizeArtistName, safeHttpUrl } from './util.js';
import * as mb from './adapters/musicbrainz.js';
import * as itunes from './adapters/itunes.js';
import * as spotify from './adapters/spotify.js';
import * as deezer from './adapters/deezer.js';
import * as rss from './adapters/rss.js';
import * as bandcamp from './adapters/bandcamp.js';
import type { ArtistRow } from './types.js';

export interface ArtistSearchResult {
  query: string;
  musicbrainz: { id: string; name: string; country?: string; disambiguation?: string; image?: string }[];
  spotify: { id: string; name: string; image?: string; url?: string; popularity?: number }[];
  itunes: { id: string; name: string; url?: string; image?: string }[];
  deezer: { id: string; name: string; image?: string; url?: string; nb_album?: number; nb_fan?: number }[];
  bandcamp: { subdomain: string; name: string; image?: string; url: string }[];
  labels: { id: string; name: string; country?: string; disambiguation?: string }[];
}

export interface ParsedLookup {
  platform: 'spotify' | 'musicbrainz' | 'itunes' | 'deezer' | 'bandcamp';
  id: string;
}

export function parseDirectLookup(input: string): ParsedLookup | null {
  const s = input.trim();
  // Spotify URL or URI
  let m = /open\.spotify\.com\/artist\/([A-Za-z0-9]+)/.exec(s)
    ?? /^spotify:artist:([A-Za-z0-9]+)/.exec(s);
  if (m) return { platform: 'spotify', id: m[1] };
  // MusicBrainz URL
  m = /musicbrainz\.org\/artist\/([0-9a-f-]{36})/i.exec(s);
  if (m) return { platform: 'musicbrainz', id: m[1] };
  // Apple Music / iTunes URL: numeric ID is at the end of the path or in ?i=
  m = /(?:music\.apple\.com|itunes\.apple\.com)\/[^?#]*\/artist\/[^/]+\/(\d+)/.exec(s);
  if (m) return { platform: 'itunes', id: m[1] };
  // Deezer URL
  m = /(?:www\.)?deezer\.com\/[a-z]{2}\/artist\/(\d+)/.exec(s)
    ?? /(?:www\.)?deezer\.com\/artist\/(\d+)/.exec(s);
  if (m) return { platform: 'deezer', id: m[1] };
  // Bandcamp URL
  if (/^https?:\/\/[a-z0-9-]+\.bandcamp\.com/i.test(s)) return { platform: 'bandcamp', id: s };
  return null;
}

export async function searchAll(query: string): Promise<ArtistSearchResult> {
  // If the query is a recognizable platform URL/URI, do a direct lookup instead
  // of a fuzzy name search. That covers indie artists who don't surface in
  // Spotify Search but are reachable by their profile URL.
  const direct = parseDirectLookup(query);
  if (direct) {
    const r = await lookupDirect(direct);
    await enrichWithImages(r);
    return r;
  }

  const [mbHits, spHits, itHits, dzHits, lbHits] = await Promise.allSettled([
    mb.searchArtists(query, 8),
    spotify.searchArtists(query, 8),
    itunes.searchArtists(query, 8),
    deezer.searchArtists(query, 8),
    mb.searchLabels(query, 6),
  ]);

  const result: ArtistSearchResult = {
    query,
    musicbrainz: mbHits.status === 'fulfilled'
      ? mbHits.value.map((h) => ({ id: h.id, name: h.name, country: h.country, disambiguation: h.disambiguation }))
      : [],
    spotify: spHits.status === 'fulfilled'
      ? spHits.value.map((h) => ({ id: h.id, name: h.name, image: h.images?.[0]?.url, url: h.external_urls?.spotify, popularity: h.popularity }))
      : [],
    itunes: itHits.status === 'fulfilled'
      ? itHits.value.map((h) => ({ id: String(h.artistId), name: h.artistName, url: h.artistLinkUrl }))
      : [],
    deezer: dzHits.status === 'fulfilled'
      ? dzHits.value.map((h) => ({ id: String(h.id), name: h.name, image: h.picture_medium ?? h.picture_big, url: h.link, nb_album: h.nb_album, nb_fan: h.nb_fan }))
      : [],
    bandcamp: [],
    labels: lbHits.status === 'fulfilled'
      ? lbHits.value.map((h) => ({ id: h.id, name: h.name, country: h.country, disambiguation: h.disambiguation }))
      : [],
  };
  await enrichWithImages(result);
  return result;
}

/**
 * Fill in real artist artwork for MusicBrainz/iTunes hits where the platform
 * itself exposes none. MB hits get cross-referenced against Spotify by name;
 * iTunes hits get the cover of their first album via a single batched lookup.
 */
async function enrichWithImages(result: ArtistSearchResult): Promise<void> {
  const tasks: Promise<unknown>[] = [];

  // iTunes: one batched album lookup for every iTunes hit
  const missingItunes = result.itunes.filter((h) => !h.image);
  if (missingItunes.length) {
    tasks.push((async () => {
      try {
        const map = await itunes.getArtistImagesBulk(missingItunes.map((h) => h.id));
        for (const h of missingItunes) {
          const img = map.get(h.id);
          if (img) h.image = img;
        }
      } catch { /* best-effort */ }
    })());
  }

  // MusicBrainz: try Spotify cross-reference first (richer images), then fall
  // back to a name-match against the iTunes hits already enriched in this same
  // response. The fallback is zero-cost and works even when Spotify is blocked
  // by dev-mode Premium restrictions.
  const missingMb = result.musicbrainz.filter((h) => !h.image).slice(0, 8);
  if (missingMb.length) {
    tasks.push(Promise.allSettled(missingMb.map(async (h) => {
      try {
        const hits = await spotify.searchArtists(h.name, 3);
        const lower = h.name.toLowerCase();
        const match = hits.find((s) => s.name.toLowerCase() === lower) ?? hits[0];
        const img = match?.images?.[0]?.url;
        if (img) h.image = img;
      } catch { /* silent */ }
    })));
  }

  await Promise.all(tasks);

  // Final fallback: copy the image from any iTunes hit whose name matches a
  // MusicBrainz hit (case-insensitive). Catches the common case where the same
  // artist appears in both sources and Spotify is unavailable.
  const itByName = new Map<string, string>();
  for (const h of result.itunes) {
    if (h.image) itByName.set(h.name.toLowerCase(), h.image);
  }
  for (const h of result.musicbrainz) {
    if (h.image) continue;
    const img = itByName.get(h.name.toLowerCase());
    if (img) h.image = img;
  }
}

async function lookupDirect(d: ParsedLookup): Promise<ArtistSearchResult> {
  const empty: ArtistSearchResult = {
    query: `${d.platform}:${d.id}`,
    musicbrainz: [], spotify: [], itunes: [], deezer: [], bandcamp: [], labels: [],
  };
  if (d.platform === 'spotify') {
    const a = await spotify.getArtist(d.id);
    if (a) empty.spotify = [{ id: a.id, name: a.name, image: a.images?.[0]?.url, url: a.external_urls?.spotify, popularity: a.popularity }];
  } else if (d.platform === 'musicbrainz') {
    const a = await mb.resolveArtistByMbid(d.id);
    if (a) empty.musicbrainz = [{ id: a.id, name: a.name, country: a.country, disambiguation: a.disambiguation }];
  } else if (d.platform === 'itunes') {
    const a = await itunes.getArtist(d.id);
    if (a) empty.itunes = [{ id: String(a.artistId), name: a.artistName, url: a.artistLinkUrl }];
  } else if (d.platform === 'deezer') {
    const a = await deezer.getArtist(d.id);
    if (a) empty.deezer = [{ id: String(a.id), name: a.name, image: a.picture_medium ?? a.picture_big, url: a.link, nb_album: a.nb_album, nb_fan: a.nb_fan }];
  } else if (d.platform === 'bandcamp') {
    const a = await bandcamp.lookupBandcamp(d.id);
    if (a) empty.bandcamp = [{ subdomain: a.subdomain, name: a.name, image: a.image, url: a.url }];
  }
  return empty;
}

export interface ArtistCreateInput {
  canonical_name: string;
  musicbrainz_id?: string | null;
  spotify_id?: string | null;
  itunes_artist_id?: string | null;
  deezer_id?: string | null;
  bandcamp_subdomain?: string | null;
  official_site_url?: string | null;
  rss_url?: string | null;
  entity_type?: 'artist' | 'label';
}

function findExistingArtist(input: ArtistCreateInput): ArtistRow | undefined {
  const stmt = db.prepare(`
    SELECT * FROM artists WHERE
      (? IS NOT NULL AND musicbrainz_id = ?) OR
      (? IS NOT NULL AND spotify_id = ?) OR
      (? IS NOT NULL AND itunes_artist_id = ?) OR
      (? IS NOT NULL AND deezer_id = ?) OR
      (? IS NOT NULL AND bandcamp_subdomain = ?)
    LIMIT 1
  `);
  return stmt.get(
    input.musicbrainz_id, input.musicbrainz_id,
    input.spotify_id, input.spotify_id,
    input.itunes_artist_id, input.itunes_artist_id,
    input.deezer_id, input.deezer_id,
    input.bandcamp_subdomain, input.bandcamp_subdomain,
  ) as ArtistRow | undefined;
}

export async function upsertArtist(input: ArtistCreateInput): Promise<ArtistRow> {
  input = {
    ...input,
    canonical_name: cleanText(input.canonical_name),
    // Site and feed links end up in the UI; keep only http(s).
    official_site_url: safeHttpUrl(input.official_site_url),
    rss_url: safeHttpUrl(input.rss_url),
  };
  const existing = findExistingArtist(input);
  if (existing) {
    db.prepare(`
      UPDATE artists SET
        canonical_name = COALESCE(@canonical_name, canonical_name),
        musicbrainz_id = COALESCE(musicbrainz_id, @musicbrainz_id),
        spotify_id = COALESCE(spotify_id, @spotify_id),
        itunes_artist_id = COALESCE(itunes_artist_id, @itunes_artist_id),
        deezer_id = COALESCE(deezer_id, @deezer_id),
        bandcamp_subdomain = COALESCE(bandcamp_subdomain, @bandcamp_subdomain),
        official_site_url = COALESCE(official_site_url, @official_site_url),
        rss_url = COALESCE(rss_url, @rss_url),
        updated_at = datetime('now')
      WHERE id = @id
    `).run({
      id: existing.id,
      canonical_name: input.canonical_name,
      musicbrainz_id: input.musicbrainz_id ?? null,
      spotify_id: input.spotify_id ?? null,
      itunes_artist_id: input.itunes_artist_id ?? null,
      deezer_id: input.deezer_id ?? null,
      bandcamp_subdomain: input.bandcamp_subdomain ?? null,
      official_site_url: input.official_site_url ?? null,
      rss_url: input.rss_url ?? null,
    });
    await enrichArtist(existing.id);
    return db.prepare('SELECT * FROM artists WHERE id = ?').get(existing.id) as ArtistRow;
  }

  const r = db.prepare(`
    INSERT INTO artists (canonical_name, normalized_name, musicbrainz_id, spotify_id, itunes_artist_id, deezer_id, bandcamp_subdomain, official_site_url, rss_url, entity_type)
    VALUES (@canonical_name, @normalized_name, @musicbrainz_id, @spotify_id, @itunes_artist_id, @deezer_id, @bandcamp_subdomain, @official_site_url, @rss_url, @entity_type)
  `).run({
    canonical_name: input.canonical_name,
    normalized_name: normalizeArtistName(input.canonical_name),
    musicbrainz_id: input.musicbrainz_id ?? null,
    spotify_id: input.spotify_id ?? null,
    itunes_artist_id: input.itunes_artist_id ?? null,
    deezer_id: input.deezer_id ?? null,
    bandcamp_subdomain: input.bandcamp_subdomain ?? null,
    official_site_url: input.official_site_url ?? null,
    rss_url: input.rss_url ?? null,
    entity_type: input.entity_type ?? 'artist',
  });
  const id = r.lastInsertRowid as number;
  await enrichArtist(id);
  return db.prepare('SELECT * FROM artists WHERE id = ?').get(id) as ArtistRow;
}

async function enrichArtist(artistId: number): Promise<void> {
  const a = db.prepare('SELECT * FROM artists WHERE id = ?').get(artistId) as ArtistRow;
  if (!a) return;

  // Try to discover an RSS feed from the official site
  if (a.official_site_url && !a.rss_url) {
    const feed = await rss.discoverFeedFromHtml(a.official_site_url);
    if (feed) {
      db.prepare('UPDATE artists SET rss_url = ? WHERE id = ?').run(feed, artistId);
    }
  }
}
