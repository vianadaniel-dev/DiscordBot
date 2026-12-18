const buckets = new Map();
const MAX_BUCKETS = 2000;

/**
 * Simple in-memory per-user cooldown limiter to protect API quotas and CPU.
 * Returns remaining milliseconds (> 0) if rate-limited, or 0 if allowed.
 */
function checkCooldown(bucketKey, cooldownMs) {
  if (!cooldownMs || cooldownMs <= 0) return 0;

  const now = Date.now();
  const expiresAt = buckets.get(bucketKey) || 0;
  if (expiresAt > now) {
    return expiresAt - now;
  }

  if (buckets.size >= MAX_BUCKETS) {
    for (const [k, exp] of buckets) {
      if (exp <= now) buckets.delete(k);
    }
    if (buckets.size >= MAX_BUCKETS) {
      const oldestKey = buckets.keys().next().value;
      if (oldestKey) buckets.delete(oldestKey);
    }
  }

  buckets.set(bucketKey, now + cooldownMs);
  return 0;
}

function formatCooldownMessage(remainingMs) {
  const seconds = Math.max(1, Math.ceil(remainingMs / 1000));
  return `⏳ Espera **${seconds}s** antes de volver a usar este comando.`;
}

module.exports = {
  checkCooldown,
  formatCooldownMessage,
};
