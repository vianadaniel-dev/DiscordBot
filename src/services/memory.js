const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const config = require('../config/env');

const MEMORY_FILE = config.memory.file;
const MEMORY_SCOPE = config.memory.scope;
const MEMORY_MAX_MESSAGES = config.memory.maxMessages;
const MEMORY_TTL_HOURS = config.memory.ttlHours;
const MEMORY_TTL_MS = config.memory.ttlMs;
const MAX_STORED_TEXT_LENGTH = 4000;
const MAX_SESSIONS = 500;

let store = loadStoreFromDisk();
let writeQueue = Promise.resolve();

function createEmptyStore() {
  return { version: 1, sessions: {} };
}

function loadStoreFromDisk() {
  try {
    if (!fs.existsSync(MEMORY_FILE)) {
      return createEmptyStore();
    }
    const raw = fs.readFileSync(MEMORY_FILE, 'utf8');
    if (!raw.trim()) return createEmptyStore();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || typeof parsed.sessions !== 'object') {
      return createEmptyStore();
    }
    const sessions = parsed.sessions || {};
    const now = Date.now();
    for (const [key, session] of Object.entries(sessions)) {
      if (isExpired(session, now)) {
        delete sessions[key];
      }
    }
    return {
      version: 1,
      sessions,
    };
  } catch (err) {
    console.warn(`Warning: Could not load memory file (${MEMORY_FILE}):`, err.message);
    return createEmptyStore();
  }
}

function persistStore() {
  const snapshot = JSON.stringify(store, null, 2);
  writeQueue = writeQueue
    .then(async () => {
      await fsp.mkdir(path.dirname(MEMORY_FILE), { recursive: true });
      const tmpFile = `${MEMORY_FILE}.tmp`;
      await fsp.writeFile(tmpFile, snapshot, { encoding: 'utf8', mode: 0o600 });
      await fsp.rename(tmpFile, MEMORY_FILE);
    })
    .catch((err) => {
      console.error(`Error saving memory file (${MEMORY_FILE}):`, err);
    });
  return writeQueue;
}

function pruneSessions(now = Date.now()) {
  const entries = Object.entries(store.sessions);
  for (const [k, session] of entries) {
    if (isExpired(session, now)) {
      delete store.sessions[k];
    }
  }
  const remaining = Object.entries(store.sessions);
  if (remaining.length > MAX_SESSIONS) {
    remaining.sort((a, b) => (a[1]?.updatedAt || 0) - (b[1]?.updatedAt || 0));
    const excess = remaining.length - MAX_SESSIONS;
    for (let i = 0; i < excess; i += 1) {
      delete store.sessions[remaining[i][0]];
    }
  }
}

function getSessionKey({ guildId, channelId, userId }) {
  const g = guildId || 'global';
  if (MEMORY_SCOPE === 'channel') {
    return `${g}:channel:${channelId || 'unknown'}`;
  }
  return `${g}:user:${userId || 'unknown'}`;
}

function isExpired(session, now = Date.now()) {
  if (!session || MEMORY_TTL_MS <= 0) return false;
  return now - (session.updatedAt || 0) > MEMORY_TTL_MS;
}

function sanitizeText(text) {
  return String(text || '').trim().slice(0, MAX_STORED_TEXT_LENGTH);
}

/**
 * Normalizes stored history into valid Gemini Content[] (alternating roles, starting with 'user').
 */
function getHistoryContents(context) {
  if (MEMORY_MAX_MESSAGES <= 0) return [];
  const key = getSessionKey(context);
  const session = store.sessions[key];
  if (!session || !Array.isArray(session.messages) || session.messages.length === 0) {
    return [];
  }

  if (isExpired(session)) {
    delete store.sessions[key];
    persistStore();
    return [];
  }

  const normalized = [];
  for (const entry of session.messages) {
    const role = entry?.role === 'model' ? 'model' : entry?.role === 'user' ? 'user' : null;
    const text = sanitizeText(entry?.text);
    if (!role || !text) continue;

    if (normalized.length === 0 && role !== 'user') continue;

    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = `${prev.parts[0].text}\n${text}`.slice(0, MAX_STORED_TEXT_LENGTH);
    } else {
      normalized.push({ role, parts: [{ text }] });
    }
  }

  while (normalized.length > 0 && normalized[normalized.length - 1].role === 'user') {
    normalized.pop();
  }

  return normalized;
}

/**
 * Appends a completed user -> model exchange to persistent memory.
 */
async function appendExchange(context, { userText, modelText, source = 'ask' }) {
  if (MEMORY_MAX_MESSAGES <= 0) return;

  const rawUserText =
    MEMORY_SCOPE === 'channel' && context?.userName
      ? `[${context.userName}]: ${userText}`
      : userText;
  const cleanUser = sanitizeText(rawUserText);
  const cleanModel = sanitizeText(modelText);
  if (!cleanUser || !cleanModel) return;

  const key = getSessionKey(context);
  const now = Date.now();
  const existing = store.sessions[key];
  const baseMessages =
    existing && !isExpired(existing, now) && Array.isArray(existing.messages)
      ? existing.messages
      : [];

  const updatedMessages = [
    ...baseMessages,
    { role: 'user', text: cleanUser, source, ts: now },
    { role: 'model', text: cleanModel, source, ts: now },
  ];

  const maxEntries = Math.max(2, MEMORY_MAX_MESSAGES);
  let trimmed = updatedMessages.slice(-maxEntries);
  while (trimmed.length > 0 && trimmed[0].role !== 'user') {
    trimmed = trimmed.slice(1);
  }

  store.sessions[key] = {
    updatedAt: now,
    messages: trimmed,
  };

  pruneSessions(now);
  await persistStore();
}

/**
 * Clears conversation history for the given user or channel.
 * Returns the number of deleted messages.
 */
async function clearHistory(context) {
  const key = getSessionKey(context);
  const existing = store.sessions[key];
  const count = Array.isArray(existing?.messages) ? existing.messages.length : 0;
  if (existing) {
    delete store.sessions[key];
    await persistStore();
  }
  return count;
}

function getMemoryStats(context) {
  const key = getSessionKey(context);
  const session = store.sessions[key];
  const expired = session ? isExpired(session) : false;
  const activeCount =
    !expired && Array.isArray(session?.messages) ? session.messages.length : 0;

  return {
    enabled: MEMORY_MAX_MESSAGES > 0,
    scope: MEMORY_SCOPE,
    maxMessages: MEMORY_MAX_MESSAGES,
    ttlHours: MEMORY_TTL_HOURS,
    messageCount: activeCount,
    turnCount: Math.floor(activeCount / 2),
    updatedAt: !expired && session?.updatedAt ? session.updatedAt : null,
  };
}

function formatMemoryStatusText(stats) {
  if (!stats.enabled) {
    return '🧠 La memoria conversacional está desactivada (`MEMORY_MAX_MESSAGES=0`).';
  }
  const scopeLabel = stats.scope === 'channel' ? 'por canal' : 'por usuario';
  const maxTurns = Math.floor(stats.maxMessages / 2);
  const ttlText = stats.ttlHours > 0 ? `${stats.ttlHours} h de inactividad` : 'sin caducidad';
  return [
    '🧠 **Estado de la memoria conversacional**',
    `• **Alcance:** ${scopeLabel} (compartida entre \`/ask\`, \`/voz\` y \`/escuchar\`)`,
    `• **Recordando:** \`${stats.turnCount}\` turno(s) (\`${stats.messageCount}/${stats.maxMessages}\` mensajes)`,
    `• **Capacidad máxima:** ${maxTurns} intercambios • **Caducidad:** ${ttlText}`,
    '• Usa `/olvidar` (o `!olvidar`) para reiniciar tu historial.',
  ].join('\n');
}

module.exports = {
  MEMORY_SCOPE,
  MEMORY_MAX_MESSAGES,
  MEMORY_TTL_HOURS,
  MEMORY_FILE,
  getHistoryContents,
  appendExchange,
  clearHistory,
  getMemoryStats,
  formatMemoryStatusText,
};
