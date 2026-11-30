/**
 * Bounds and deterministic fallback for modern IPL player ratings (62-95).
 * Legends (set === 'Legends') and The Hundred keep their curated ratings.
 */

export const MIN_MODERN_RATING = 55;
export const MAX_MODERN_RATING = 95;

export function clampModernRating(value) {
  const num = Math.round(Number(value));
  if (!Number.isFinite(num)) return 70;
  return Math.min(MAX_MODERN_RATING, Math.max(MIN_MODERN_RATING, num));
}

/**
 * Deterministic safety fallback used only if an AI batch item is missing/invalid.
 */
export function computeFallbackRating(player = {}) {
  const base = Number(player.basePrice) || 0.3;
  const retention = Number(player.retentionPrice) || 0;
  const set = String(player.set || '');

  let prior = 68;
  if (set.includes('Marquee')) prior = 88;
  else if (base >= 2) prior = 83;
  else if (base >= 1) prior = 77;
  else if (base >= 0.5) prior = 73;

  if (player.isRetained) {
    prior = Math.max(prior, retention >= 14 ? 88 : retention >= 8 ? 83 : 78);
  }

  return clampModernRating(prior);
}

