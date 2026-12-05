import { fetchWithRetry } from '../util.js';
import { userAgent } from '../config.js';

export interface BandcampHit {
  subdomain: string;
  name: string;
  image?: string;
  url: string;
  rss: string;
}

export function extractSubdomain(url: string): string | null {
  const m = /^https?:\/\/([a-z0-9-]+)\.bandcamp\.com(\/.*)?$/i.exec(url.trim());
  return m ? m[1].toLowerCase() : null;
}

/**
 * Fetch a Bandcamp artist page and pull OGP metadata to get the artist's
 * display name and image. Bandcamp pages expose an RSS feed at /feed.
 */
export async function lookupBandcamp(url: string): Promise<BandcampHit | null> {
  const subdomain = extractSubdomain(url);
  if (!subdomain) return null;
  const homepage = `https://${subdomain}.bandcamp.com/`;
  try {
    const res = await fetchWithRetry(homepage, { headers: { 'User-Agent': userAgent() } });
    if (!res.ok) return null;
    const html = await res.text();
    const og = (re: RegExp) => re.exec(html)?.[1];
    const name = og(/<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i)
      ?? og(/<title>([^<]+)<\/title>/i)
      ?? subdomain;
    const image = og(/<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i);
    return {
      subdomain,
      name: name.replace(/\s*[\|\-–]\s*Bandcamp\s*$/i, '').trim(),
      image,
      url: homepage,
      rss: `${homepage}feed`,
    };
  } catch {
    return null;
  }
}
