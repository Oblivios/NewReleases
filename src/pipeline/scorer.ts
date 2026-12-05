import type { EvidenceRow, ReleaseRow, ScoringResult, SubscriptionMode, SourceType } from '../types.js';
import { findNegativeKeywords, localToday } from '../util.js';

const SOURCE_TRUST: Record<SourceType, number> = {
  rss: 0.20,
  manual: 0.20,
  musicbrainz: 0.10,
  spotify: 0.10,
  itunes: 0.10,
  deezer: 0.10,
};

/**
 * ISRC chars 6-7 (after the country + registrant prefix) encode the year the
 * recording was registered. A "new" release whose ISRC was registered years
 * before its release date is a resurfaced old recording (remaster, reissue,
 * compilation cut), not new music.
 */
export function isrcRegistrationYear(isrc: string, now: Date = new Date()): number | null {
  const compact = isrc.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (compact.length !== 12) return null;
  const yy = Number(compact.slice(5, 7));
  if (!Number.isFinite(yy)) return null;
  const currentYY = now.getFullYear() % 100;
  return yy <= currentYY + 1 ? 2000 + yy : 1900 + yy;
}

const FRESH_DAYS = 30;

/**
 * Whole days from a YYYY-MM-DD date (a time part is ignored) to the server's
 * own calendar day: 0 = today, positive = past, negative = future. Null for a
 * missing or partial date (YYYY or YYYY-MM), which cannot be placed in a
 * 30-day window.
 */
export function calendarDaysAgo(date: string | null | undefined, now: Date): number | null {
  const day = (date ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const t = Date.parse(day);
  if (!Number.isFinite(t)) return null;
  return Math.round((Date.parse(localToday(now)) - t) / 86400000);
}

function isFresh(date: string | null | undefined, now: Date): boolean {
  const ago = calendarDaysAgo(date, now);
  return ago != null && ago >= 0 && ago <= FRESH_DAYS;
}

export function scoreRelease(
  release: ReleaseRow,
  evidenceList: EvidenceRow[],
  mode: SubscriptionMode = 'strict_new_songs',
  now: Date = new Date(),
): ScoringResult {
  let score = 0;
  const reasons: string[] = [];

  const sources = new Set(evidenceList.map((e) => e.source_type));
  const bestTrust = Math.max(0, ...evidenceList.map((e) => SOURCE_TRUST[e.source_type] ?? 0));
  if (bestTrust > 0) {
    score += bestTrust;
    reasons.push(`best-source trust +${bestTrust.toFixed(2)}`);
  }

  if (release.release_kind === 'song' || release.release_kind === 'single') {
    score += 0.25;
    reasons.push('explicit song/single type');
  } else if (release.release_kind === 'ep' || release.release_kind === 'album' || release.release_kind === 'compilation') {
    if (mode === 'strict_new_songs') {
      score -= 0.20;
      reasons.push('non-song primary type (strict mode)');
    } else if (mode === 'all_official_music') {
      score += 0.10;
      reasons.push('album/EP allowed in mode');
    } else if (mode === 'singles_and_featured' && release.release_kind !== 'ep') {
      // Singles and EPs pass without a penalty; full albums and compilations
      // are what this mode leaves out. "Featured" (the artist as a guest on
      // someone else's release) is not fetched by any source yet, so the mode
      // only changes how albums and EPs score.
      score -= 0.20;
      reasons.push('album/compilation (singles_and_featured mode)');
    }
  }

  if (release.track_count === 1) {
    score += 0.20;
    reasons.push('one-track release');
  } else if ((release.track_count ?? 0) >= 4 && mode === 'strict_new_songs') {
    score -= 0.15;
    reasons.push('likely EP/album');
  }

  if (release.duration_seconds != null) {
    if (release.duration_seconds >= 90 && release.duration_seconds <= 480) {
      score += 0.15;
      reasons.push('song-like duration');
    } else if (release.duration_seconds < 45) {
      score -= 0.25;
      reasons.push('too short to trust as song');
    } else if (release.duration_seconds > 1200) {
      score -= 0.20;
      reasons.push('too long; likely non-song');
    }
  }

  if (release.isrc) {
    score += 0.25;
    reasons.push('ISRC present');
    // Re-release detection: ISRC registered well before the claimed release date
    if (release.release_date) {
      const regYear = isrcRegistrationYear(release.isrc, now);
      const relYear = Number(release.release_date.slice(0, 4));
      if (regYear != null && Number.isFinite(relYear) && regYear <= relYear - 2) {
        score -= 0.20;
        reasons.push(`re-release: ISRC registered ${regYear}`);
      }
    }
  }

  // Date logic: bonus for fresh releases, dated today or in the past 30 days.
  // Old releases get no bonus (so they don't notify) but aren't penalized just
  // for being old; that would unfairly discard legitimate catalog from
  // canonical stores. An announced future date gets no bonus either: it says
  // the release exists, not that it is out, and the other signals already
  // decide whether it is real.
  if (release.release_date) {
    const ago = calendarDaysAgo(release.release_date, now);
    if (ago != null && ago >= 0 && ago <= FRESH_DAYS) {
      score += 0.10;
      reasons.push('release date in watch window');
    } else if (ago != null && ago < 0) {
      reasons.push('upcoming release date (no freshness bonus)');
    }
  } else if (evidenceList.some((e) => e.source_type === 'rss' && isFresh(e.published_at, now))) {
    // Feeds carry no type, duration or ISRC, so a release seen only on the
    // artist's own feed used to stop at 0.20 and be discarded: Bandcamp- and
    // RSS-only artists never showed up at all. A post dated in the last 30
    // days counts as the release date. That is enough to hold it in the feed
    // (0.30), not to alert at the default threshold.
    score += 0.10;
    reasons.push('fresh post on the artist\'s own feed');
  }

  // Negative keywords (operate on the display title)
  const neg = findNegativeKeywords(release.display_title);
  if (neg.length) {
    score -= 0.30;
    reasons.push(`non-release keyword: ${neg.join(', ')}`);
  }

  // Cross-source corroboration
  if (sources.size >= 2) {
    score += 0.20;
    reasons.push('cross-platform corroboration');
  }
  if (sources.size >= 3) {
    score += 0.10;
    reasons.push('strong corroboration');
  }

  if (score < 0) score = 0;
  if (score > 1) score = 1;

  // Threshold rationale:
  //  ≥ 0.80 → notify (will email/discord). High signal, near-canonical.
  //  ≥ 0.25 → hold (pending), visible in the UI feed and per-artist views.
  //  < 0.25 → discard. The previous 0.55 cutoff was too aggressive for store-
  //  sourced releases that lack rich evidence (e.g. Deezer/Spotify albums
  //  where we can't infer track_count=1 or duration), making whole catalogs
  //  disappear from the UI.
  const decision: ScoringResult['decision'] =
    score >= 0.80 ? 'notify' : score >= 0.25 ? 'hold' : 'discard';

  return { score, decision, reasons };
}
