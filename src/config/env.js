const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
require('dotenv').config({ path: path.join(ROOT_DIR, '.env'), quiet: true });

function parseCsvSet(raw, { lowercase = false } = {}) {
  return new Set(
    String(raw || '')
      .split(',')
      .map((entry) => (lowercase ? entry.trim().toLowerCase() : entry.trim()))
      .filter(Boolean)
  );
}

function parsePositiveEvenInt(raw, fallback) {
  const parsed = Number.parseInt(raw ?? String(fallback), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  if (parsed === 0) return 0;
  return Math.max(2, parsed - (parsed % 2));
}

function parseNonNegativeNumber(raw, fallback) {
  const parsed = Number(raw ?? String(fallback));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

const discordToken = process.env.DISCORD_TOKEN?.trim() || '';
const guildId = process.env.DISCORD_GUILD_ID?.trim() || '';
const allowedUserRaw = process.env.ALLOWED_USER_IDS || process.env.ALLOWED_USER_ID || '';
const botChannelsRaw = process.env.BOT_CHANNEL_IDS || process.env.BOT_CHANNEL_ID || 'bot-chat';
const geminiApiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '').trim();
const geminiModel = (process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
const botPersona = process.env.BOT_PERSONA?.trim() || '';
const agyBin = (process.env.AGY_BIN || 'agy').trim();
const agyTimeoutMs = Number(process.env.AGY_TIMEOUT_MS) || 120_000;
const ytdlpBin = (process.env.YTDLP_BIN || 'yt-dlp').trim();
const ytdlpCookiesFileRaw = (process.env.YTDLP_COOKIES_FILE || process.env.YTDLP_COOKIES || '').trim();
const ytdlpCookiesFile = ytdlpCookiesFileRaw ? path.resolve(ROOT_DIR, ytdlpCookiesFileRaw) : '';
const ytdlpCookiesFromBrowser = (process.env.YTDLP_COOKIES_FROM_BROWSER || '').trim();
const defaultTtsVoice = (process.env.TTS_VOICE || 'es-CO-SalomeNeural').trim();

const memoryFile = path.resolve(
  process.env.MEMORY_FILE || path.join(ROOT_DIR, 'memory.json')
);
const memoryScope =
  (process.env.MEMORY_SCOPE || 'user').trim().toLowerCase() === 'channel'
    ? 'channel'
    : 'user';
const memoryMaxMessages = parsePositiveEvenInt(process.env.MEMORY_MAX_MESSAGES, 20);
const memoryTtlHours = parseNonNegativeNumber(process.env.MEMORY_TTL_HOURS, 72);
const memoryTtlMs = memoryTtlHours > 0 ? memoryTtlHours * 60 * 60 * 1000 : 0;

const allowedUserIds = parseCsvSet(allowedUserRaw);
const botChannelTargets = parseCsvSet(botChannelsRaw, { lowercase: true });

function validateRuntimeConfig() {
  const errors = [];
  if (!discordToken) errors.push('Missing DISCORD_TOKEN in .env');
  if (allowedUserIds.size === 0) errors.push('Missing or empty ALLOWED_USER_IDS in .env');
  if (!geminiApiKey) errors.push('Missing GEMINI_API_KEY (or GOOGLE_API_KEY) in .env');
  return errors;
}

function isAllowedBotChannel(channel) {
  if (!channel) return false;
  return (
    botChannelTargets.has(channel.id) ||
    botChannelTargets.has(channel.name?.toLowerCase())
  );
}

function formatBotChannelsHint() {
  return [...botChannelTargets]
    .map((target) => (/^\d{17,20}$/.test(target) ? `<#${target}>` : `\`#${target}\``))
    .join(', ');
}

function isAuthorizedAdmin(userId) {
  return allowedUserIds.has(userId);
}

module.exports = {
  ROOT_DIR,
  discord: {
    token: discordToken,
    guildId,
    allowedUserIds,
    botChannelTargets,
    maxMessageLength: 1900,
  },
  gemini: {
    apiKey: geminiApiKey,
    model: geminiModel,
    botPersona,
  },
  memory: {
    file: memoryFile,
    scope: memoryScope,
    maxMessages: memoryMaxMessages,
    ttlHours: memoryTtlHours,
    ttlMs: memoryTtlMs,
  },
  agy: {
    bin: agyBin,
    timeoutMs: agyTimeoutMs,
  },
  audio: {
    ytdlpBin,
    ytdlpCookiesFile,
    ytdlpCookiesFromBrowser,
    defaultTtsVoice,
    idleDisconnectMs: 3 * 60 * 1000,
  },
  validateRuntimeConfig,
  isAllowedBotChannel,
  formatBotChannelsHint,
  isAuthorizedAdmin,
};
