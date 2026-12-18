const config = require('../config/env');

const YOUTUBE_HOSTNAMES = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
]);

/**
 * Redacts configured runtime secrets from any string before displaying or logging.
 */
function redactSecrets(input) {
  let text = String(input ?? '');
  const secrets = [config.discord.token, config.gemini.apiKey].filter(
    (s) => typeof s === 'string' && s.length >= 8
  );
  for (const secret of secrets) {
    if (text.includes(secret)) {
      text = text.split(secret).join('[REDACTED]');
    }
  }
  return text;
}

/**
 * Formats an error message safely for Discord replies (redacted and truncated).
 */
function formatSafeError(err, maxLength = 1800) {
  const raw = err?.message || String(err);
  return redactSecrets(raw).slice(0, maxLength);
}

/**
 * Validates that a URL points strictly to an allowed YouTube domain over HTTP(S).
 * Prevents SSRF against localhost, LAN, or internal metadata endpoints via yt-dlp.
 */
function isAllowedYouTubeUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    return YOUTUBE_HOSTNAMES.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

module.exports = {
  redactSecrets,
  formatSafeError,
  isAllowedYouTubeUrl,
};
