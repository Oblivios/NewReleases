import Parser from 'rss-parser';
import { fetchWithRetry, safeHttpUrl } from '../util.js';
import { userAgent } from '../config.js';
import type { ArtistRow, RawEvidence } from '../types.js';

const parser = new Parser({ headers: { 'User-Agent': userAgent() } });

export async function discoverFeedFromHtml(siteUrl: string): Promise<string | null> {
  try {
    const res = await fetchWithRetry(siteUrl, { headers: { 'User-Agent': userAgent() } });
    if (!res.ok) return null;
    const html = await res.text();
    // Attribute order varies; the first pattern captures href second, the other first.
    const a = /<link[^>]+rel=["']alternate["'][^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]+href=["']([^"']+)["']/i.exec(html);
    const b = /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']alternate["'][^>]+type=["']application\/(?:rss|atom)\+xml["']/i.exec(html);
    const href = a?.[1] ?? b?.[1];
    if (!href) return null;
    return safeHttpUrl(new URL(href, siteUrl).toString());
  } catch {
    return null;
  }
}

export async function fetchEvidenceForArtist(artist: ArtistRow): Promise<RawEvidence[]> {
  if (!artist.rss_url) return [];
  // No try/catch: a feed that is gone (404), down, or no longer a feed must
  // throw, so the scheduler records it in source health instead of reading
  // an empty result as a healthy poll.
  let feed: Awaited<ReturnType<typeof parser.parseURL>>;
  try {
    feed = await parser.parseURL(artist.rss_url);
  } catch (err) {
    throw new Error(`feed ${artist.rss_url}: ${(err as Error).message}`);
  }
  if (!Array.isArray(feed.items)) throw new Error(`feed ${artist.rss_url}: no items list`);
  const out: RawEvidence[] = [];
  for (const item of feed.items) {
    // Only web links: a feed is free to put javascript: in <link>.
    const link = safeHttpUrl(item.link) ?? safeHttpUrl(item.guid);
    if (!link) continue;
    out.push({
      artist_id: artist.id,
      source_type: 'rss',
      source_key: link,
      source_url: link,
      published_at: item.isoDate ?? null,
      raw_title: item.title ?? '',
      extracted_fields: {},
    });
  }
  return out;
}
