require('dotenv').config({ quiet: true });
const { spawn } = require('node:child_process');
const net = require('node:net');
const {
  Client,
  GatewayIntentBits,
  Events,
  EmbedBuilder,
  SlashCommandBuilder,
  ChannelType,
  Routes,
  MessageFlags,
} = require('discord.js');
const { GoogleGenAI } = require('@google/genai');
const {
  enqueueAndPlay,
  pauseMusic,
  resumeMusic,
  skipMusic,
  stopMusic,
  buildNowPlayingEmbed,
  buildQueueEmbed,
  hasActiveMusic,
} = require('./music');
const {
  VOICE_CHOICES,
  DEFAULT_TTS_VOICE,
  getVoiceLabel,
  speakInVoiceChannel,
  listenAndCaptureWav,
  stopVoice,
} = require('./voice');
const {
  MEMORY_SCOPE,
  MEMORY_MAX_MESSAGES,
  MEMORY_TTL_HOURS,
  getHistoryContents,
  appendExchange,
  clearHistory,
  getMemoryStats,
} = require('./memory');

const discordToken = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;
const allowedUserRaw = process.env.ALLOWED_USER_IDS || process.env.ALLOWED_USER_ID;
const botChannelsRaw = process.env.BOT_CHANNEL_IDS || process.env.BOT_CHANNEL_ID || 'bot-chat';
const geminiApiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
const geminiModel = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const botPersona = process.env.BOT_PERSONA?.trim() || '';
const agyBin = process.env.AGY_BIN || 'agy';
const agyTimeoutMs = Number(process.env.AGY_TIMEOUT_MS) || 120_000;

if (!discordToken) {
  console.error('Missing DISCORD_TOKEN in .env');
  process.exit(1);
}

if (!allowedUserRaw) {
  console.error('Missing ALLOWED_USER_IDS in .env');
  process.exit(1);
}

if (!geminiApiKey) {
  console.error('Missing GEMINI_API_KEY (or GOOGLE_API_KEY) in .env');
  process.exit(1);
}

const allowedUserIds = new Set(
  allowedUserRaw
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
);

if (allowedUserIds.size === 0) {
  console.error('ALLOWED_USER_IDS in .env is empty');
  process.exit(1);
}

const botChannelTargets = new Set(
  botChannelsRaw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
);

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

const ai = new GoogleGenAI({ apiKey: geminiApiKey });
const DISCORD_MAX_LENGTH = 1900;

const ADMIN_COMMANDS = new Set([
  'admin',
  'purge',
  'clear',
  'timeout',
  'untimeout',
  'lock',
  'unlock',
  'announce',
  'setbio',
]);

const MUSIC_COMMANDS = new Set([
  'play',
  'pause',
  'resume',
  'skip',
  'stop',
  'queue',
]);

const VOICE_COMMANDS = new Set([
  'hablar',
  'voz',
  'escuchar',
]);

/**
 * Splits long text into chunks of at most 1,900 characters (safely under Discord's 2,000-character limit).
 */
function splitMessage(text, maxLength = DISCORD_MAX_LENGTH) {
  if (text.length <= maxLength) return [text];

  const chunks = [];
  let remaining = text;

  while (remaining.length > maxLength) {
    let splitIdx = remaining.lastIndexOf('\n', maxLength);
    if (splitIdx <= 0) splitIdx = remaining.lastIndexOf(' ', maxLength);
    if (splitIdx <= 0) splitIdx = maxLength;
    const chunk = remaining.slice(0, splitIdx).trimEnd();
    if (chunk) chunks.push(chunk);
    remaining = remaining.slice(splitIdx).trimStart();
  }

  if (remaining.length > 0) chunks.push(remaining);
  return chunks.length > 0 ? chunks : [text.slice(0, maxLength)];
}

async function sendChunkedReply(message, text) {
  const chunks = splitMessage(text);
  await message.reply(chunks[0]);
  for (let i = 1; i < chunks.length; i += 1) {
    await message.channel.send(chunks[i]);
  }
}

async function sendChunkedInteractionReply(interaction, text) {
  const chunks = splitMessage(text);
  await interaction.editReply(chunks[0]);
  for (let i = 1; i < chunks.length; i += 1) {
    await interaction.followUp(chunks[i]);
  }
}

const SLASH_COMMANDS = [
  new SlashCommandBuilder()
    .setName('ask')
    .setDescription('Pregúntale algo a Gemini (con memoria de conversación)')
    .addStringOption((opt) =>
      opt.setName('pregunta').setDescription('Tu pregunta para Gemini').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('olvidar')
    .setDescription('Borra tu historial de conversación recordado por la IA'),
  new SlashCommandBuilder()
    .setName('memoria')
    .setDescription('Muestra el estado de tu historial de conversación con la IA'),
  new SlashCommandBuilder()
    .setName('agy')
    .setDescription('Asigna una tarea a Antigravity CLI (solo admins)')
    .addStringOption((opt) =>
      opt.setName('tarea').setDescription('Instrucción o tarea para agy').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Publica un anuncio en formato embed (solo admins)')
    .addStringOption((opt) =>
      opt
        .setName('mensaje')
        .setDescription('Contenido del anuncio (usa \\n para saltos de línea)')
        .setRequired(true)
    )
    .addChannelOption((opt) =>
      opt
        .setName('canal')
        .setDescription('Canal destino (por defecto, este canal)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('titulo')
        .setDescription('Título del embed (por defecto: 📢 Announcement)')
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Elimina mensajes recientes del canal actual (solo admins)')
    .addIntegerOption((opt) =>
      opt
        .setName('cantidad')
        .setDescription('Número de mensajes a borrar (1-100)')
        .setMinValue(1)
        .setMaxValue(100)
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Silencia temporalmente a un miembro (solo admins)')
    .addUserOption((opt) =>
      opt.setName('usuario').setDescription('Miembro a silenciar').setRequired(true)
    )
    .addIntegerOption((opt) =>
      opt
        .setName('minutos')
        .setDescription('Duración en minutos (1-40320)')
        .setMinValue(1)
        .setMaxValue(40320)
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName('razon').setDescription('Motivo del timeout').setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription('Quita el silencio temporal a un miembro (solo admins)')
    .addUserOption((opt) =>
      opt.setName('usuario').setDescription('Miembro a desilenciar').setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName('razon').setDescription('Motivo').setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Bloquea el canal actual para @everyone (solo admins)'),
  new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Desbloquea el canal actual para @everyone (solo admins)'),
  new SlashCommandBuilder()
    .setName('admin')
    .setDescription('Muestra la lista de comandos de administración'),
  new SlashCommandBuilder()
    .setName('setbio')
    .setDescription('Actualiza la descripción (bio) del bot en Discord (solo admins)')
    .addStringOption((opt) =>
      opt
        .setName('descripcion')
        .setDescription('Nueva bio del bot (máx. 400 caracteres; usa \\n para saltos de línea)')
        .setMaxLength(400)
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Reproduce música de YouTube en tu canal de voz')
    .addStringOption((opt) =>
      opt
        .setName('cancion')
        .setDescription('Nombre de la canción o enlace de YouTube')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('pause')
    .setDescription('Pausa la música actual'),
  new SlashCommandBuilder()
    .setName('resume')
    .setDescription('Reanuda la música pausada'),
  new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Salta a la siguiente canción de la cola'),
  new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Detiene la música o la voz y sale del canal de voz'),
  new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Muestra la canción actual y la cola de reproducción'),
  new SlashCommandBuilder()
    .setName('hablar')
    .setDescription('El bot entra a tu canal de voz y dice tu texto (Edge TTS)')
    .addStringOption((opt) =>
      opt
        .setName('texto')
        .setDescription('Texto que dirá el bot en voz alta')
        .setMaxLength(600)
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName('voz')
        .setDescription('Voz en español a usar (opcional)')
        .addChoices(...VOICE_CHOICES)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('voz')
    .setDescription('Pregúntale a Gemini y te responderá hablando en tu canal de voz')
    .addStringOption((opt) =>
      opt
        .setName('pregunta')
        .setDescription('Tu pregunta para Gemini')
        .setMaxLength(1000)
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName('voz')
        .setDescription('Voz en español a usar (opcional)')
        .addChoices(...VOICE_CHOICES)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('escuchar')
    .setDescription('Escucha tu micrófono en el canal de voz y Gemini responde hablando')
    .addIntegerOption((opt) =>
      opt
        .setName('segundos')
        .setDescription('Duración máxima de grabación en segundos (3-25, por defecto 15)')
        .setMinValue(3)
        .setMaxValue(25)
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('voz')
        .setDescription('Voz en español con la que responderá (opcional)')
        .addChoices(...VOICE_CHOICES)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('pin')
    .setDescription('Muestra la latencia del internet y del bot'),
].map((cmd) => cmd.toJSON());

async function registerSlashCommands(readyClient) {
  const route = guildId
    ? Routes.applicationGuildCommands(readyClient.user.id, guildId)
    : Routes.applicationCommands(readyClient.user.id);
  const registered = await readyClient.rest.put(route, { body: SLASH_COMMANDS });
  console.log(
    `Registered ${Array.isArray(registered) ? registered.length : SLASH_COMMANDS.length} slash command(s) ${guildId ? `in guild ${guildId}` : 'globally'}`
  );
}

async function withTyping(channel, fn) {
  await channel.sendTyping().catch(() => {});
  const interval = setInterval(() => {
    channel.sendTyping().catch(() => {});
  }, 8000);
  try {
    return await fn();
  } finally {
    clearInterval(interval);
  }
}

function runAgy(prompt) {
  return new Promise((resolve, reject) => {
    const child = spawn(agyBin, ['-p', prompt], {
      cwd: __dirname,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, agyTimeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });

    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`agy timed out after ${agyTimeoutMs}ms`));
        return;
      }
      if (code !== 0) {
        reject(new Error(`agy exited with code ${code}: ${stderr.trim() || 'no stderr'}`));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function extractSnowflake(token) {
  const match = token?.match(/^(?:<[@#]!?)?(\d{17,20})>?$/);
  return match ? match[1] : null;
}

function measureTcpLatency(host, port = 443, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const start = performance.now();
    const socket = net.createConnection({ host, port });

    const finish = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(Math.round(performance.now() - start)));
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));
  });
}

function buildLatencyEmbed({ apiLatency, wsLatency, cloudflareLatency, googleLatency }) {
  const internetSamples = [cloudflareLatency, googleLatency].filter((v) => v !== null);
  const avgInternet =
    internetSamples.length > 0
      ? Math.round(internetSamples.reduce((sum, v) => sum + v, 0) / internetSamples.length)
      : null;

  let color = 0xe74c3c;
  let status = '🔴 Sin respuesta externa';
  if (avgInternet !== null) {
    if (avgInternet <= 80) {
      color = 0x2ecc71;
      status = `🟢 Excelente (${avgInternet} ms promedio)`;
    } else if (avgInternet <= 180) {
      color = 0xf1c40f;
      status = `🟡 Normal (${avgInternet} ms promedio)`;
    } else {
      color = 0xe74c3c;
      status = `🔴 Alta (${avgInternet} ms promedio)`;
    }
  }

  const fmt = (ms) => (ms !== null && ms >= 0 ? `\`${ms} ms\`` : '`Sin respuesta`');

  return new EmbedBuilder()
    .setColor(color)
    .setTitle('🏓 Latencia de Internet y del Bot')
    .addFields(
      { name: '🌐 Cloudflare (1.1.1.1)', value: fmt(cloudflareLatency), inline: true },
      { name: '🌐 Google (8.8.8.8)', value: fmt(googleLatency), inline: true },
      { name: '📊 Estado de Internet', value: status, inline: false },
      {
        name: '📡 Discord WebSocket',
        value: wsLatency >= 0 ? `\`${wsLatency} ms\`` : '`Calculando...`',
        inline: true,
      },
      { name: '⚡ API de Discord', value: `\`${apiLatency} ms\``, inline: true }
    )
    .setTimestamp();
}

function buildSystemInstruction({ mode = 'text', userName = '' } = {}) {
  const botName = client.user?.username || 'el bot';
  const defaultVoiceLabel = getVoiceLabel(DEFAULT_TTS_VOICE);
  const availableVoices = VOICE_CHOICES.map((v) => v.name).join(', ');
  const ttlInfo =
    MEMORY_TTL_HOURS > 0
      ? `con caducidad de ${MEMORY_TTL_HOURS} horas de inactividad`
      : 'sin caducidad';
  const memoryInfo =
    MEMORY_MAX_MESSAGES > 0
      ? `Recuerdas de forma persistente (guardado en disco, incluso tras reinicios) los últimos ${Math.floor(MEMORY_MAX_MESSAGES / 2)} intercambios (${MEMORY_MAX_MESSAGES} mensajes) por ${MEMORY_SCOPE === 'channel' ? 'canal' : 'usuario'}, ${ttlInfo}, compartidos entre texto (/ask, !ask) y voz (/voz, !voz, /escuchar, !escuchar). El usuario puede consultar su estado con /memoria (!memoria) o borrar el historial con /olvidar (!olvidar o !reset).`
      : 'La memoria de conversaciones está actualmente desactivada por configuración.';

  const lines = [
    `Eres ${botName}, un bot multifunción de Discord conectado a este servidor y potenciado con Google Gemini.`,
    botPersona ? `Personalidad adicional configurada: ${botPersona}` : null,
    userName ? `Usuario actual con el que hablas: ${userName}.` : null,
    'IMPORTANTE: Estas son TODAS tus funcionalidades REALES implementadas actualmente (NUNCA digas que eres solo una IA de texto ni que no tienes voz, música, memoria o moderación, y NO inventes comandos ni cambies sus nombres):',
    'Todos tus comandos funcionan tanto en formato Slash (/) como con prefijo (!).',
    `1. Chat con IA y memoria conversacional persistente: /ask y !ask (disponibles en los canales configurados del bot). ${memoryInfo}`,
    `2. Voz interactiva en canales de voz (Edge TTS + Gemini): /hablar (!hablar) para leer texto en voz alta en tu canal de voz; /voz (!voz) para responder preguntas con Gemini hablando con tu propia voz; /escuchar (!escuchar) para escuchar el micrófono del usuario (de 3 a 25 segundos, con detección automática de silencio), entender lo que dice con Gemini y responderle hablando. Cuentas con ${VOICE_CHOICES.length} voces neuronales en español (${availableVoices}; voz por defecto: ${defaultVoiceLabel}). Si hay música sonando, la pausas automáticamente al hablar o escuchar y la reanudas al terminar.`,
    '3. Música de YouTube en canales de voz: /play (!play) busca canciones o reproduce enlaces de YouTube con cola de reproducción; /pause (!pause), /resume (!resume), /skip (!skip), /queue (!queue) y /stop (!stop, que detiene tanto la música como la voz y desconecta del canal). También te desconectas automáticamente tras 3 minutos de inactividad.',
    '4. Diagnóstico de red y latencia: /pin (el comando slash se llama exactamente /pin, NO /ping; con prefijo acepta !pin y !ping). Mide la latencia hacia Cloudflare (1.1.1.1), Google (8.8.8.8), Discord WebSocket y la API de Discord.',
    '5. Integración con Antigravity CLI (solo administradores autorizados): /agy y !agy (en canales permitidos del bot) para enviar tareas o instrucciones directamente a Antigravity CLI (`agy`).',
    '6. Moderación y administración del servidor (solo administradores autorizados): /announce (!announce) para publicar anuncios en embed (con canal y título opcionales); /purge (!purge o !clear) para borrar masivamente de 1 a 100 mensajes; /timeout (!timeout) y /untimeout (!untimeout) para silenciar o quitar silencio temporal; /lock (!lock) y /unlock (!unlock) para bloquear o desbloquear un canal para @everyone; /setbio (!setbio) para actualizar directamente tu propia bio ("Sobre mí") del bot en Discord (máx. 400 caracteres); y /admin (!admin) para ver la ayuda de administración.',
    'Reglas de comportamiento:',
    '- Responde en el idioma del usuario (por defecto español), de forma natural, clara, amable y útil.',
    '- Cuando el usuario te pregunte qué haces, cuáles son tus funciones, qué puedes hacer o qué se te ha implementado, responde con un resumen completo y bien organizado que incluya TODAS las 6 categorías anteriores y sus comandos exactos (recordando que /pin es el slash command correcto y aclarando los permisos de administrador cuando aplique).',
    '- Si el usuario te pide ejecutar una acción de música, voz, latencia o administración desde una pregunta de IA (por ejemplo "pon una canción" o "entra al canal de voz"), recuérdale amablemente que sí tienes esa función e indícale el comando exacto que debe usar.',
  ].filter(Boolean);

  if (mode === 'voice') {
    lines.push(
      'Formato obligatorio para esta respuesta de voz: responde de forma natural, conversacional y concisa (máximo 3 o 4 frases), sin formato markdown, sin listas con viñetas ni emojis, ya que tu respuesta será leída en voz alta en un canal de Discord. Si preguntan qué haces, resume todas tus áreas (IA con memoria, voz y micrófono, música de YouTube, latencia, Antigravity CLI y moderación) de forma fluida.'
    );
  } else if (mode === 'audio') {
    lines.push(
      'Formato obligatorio para esta entrada de audio: escucha el audio del usuario en un canal de voz de Discord teniendo en cuenta el historial de conversación. Devuelve ÚNICAMENTE un objeto JSON válido con las claves "transcripcion" (lo que dijo el usuario) y "respuesta" (tu respuesta natural, clara y concisa de máximo 3 o 4 frases en el mismo idioma, sin markdown ni emojis, pensada para ser leída en voz alta). Si no hay voz inteligible en el audio, devuelve {"transcripcion": "", "respuesta": ""}.'
    );
  }

  return lines.join('\n');
}

function getMemoryContextFromMessage(message) {
  return {
    guildId: message.guildId,
    channelId: message.channelId,
    userId: message.author.id,
    userName: message.member?.displayName || message.author.username,
  };
}

function getMemoryContextFromInteraction(interaction) {
  return {
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    userId: interaction.user.id,
    userName: interaction.member?.displayName || interaction.user.username,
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

async function askGeminiText(question, memoryContext) {
  const history = getHistoryContents(memoryContext);
  const response = await ai.models.generateContent({
    model: geminiModel,
    config: {
      systemInstruction: buildSystemInstruction({
        mode: 'text',
        userName: memoryContext?.userName,
      }),
    },
    contents: [...history, { role: 'user', parts: [{ text: question }] }],
  });
  const answer = response.text?.trim() || '';
  if (answer) {
    await appendExchange(memoryContext, {
      userText: question,
      modelText: answer,
      source: 'ask',
    });
  }
  return answer;
}

async function askGeminiForVoice(question, memoryContext) {
  const history = getHistoryContents(memoryContext);
  const response = await ai.models.generateContent({
    model: geminiModel,
    config: {
      systemInstruction: buildSystemInstruction({
        mode: 'voice',
        userName: memoryContext?.userName,
      }),
    },
    contents: [...history, { role: 'user', parts: [{ text: question }] }],
  });
  const answer = response.text?.trim() || '';
  if (answer) {
    await appendExchange(memoryContext, {
      userText: question,
      modelText: answer,
      source: 'voz',
    });
  }
  return answer;
}

async function askGeminiFromAudio(wavBuffer, memoryContext) {
  const history = getHistoryContents(memoryContext);
  const response = await ai.models.generateContent({
    model: geminiModel,
    config: {
      responseMimeType: 'application/json',
      systemInstruction: buildSystemInstruction({
        mode: 'audio',
        userName: memoryContext?.userName,
      }),
    },
    contents: [
      ...history,
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: 'audio/wav',
              data: wavBuffer.toString('base64'),
            },
          },
          {
            text: 'Escucha el audio del usuario y responde únicamente con el JSON solicitado.',
          },
        ],
      },
    ],
  });

  const raw = (response.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let result;
  try {
    const parsed = JSON.parse(raw);
    result = {
      transcripcion: String(parsed?.transcripcion || '').trim(),
      respuesta: String(parsed?.respuesta || '').trim(),
    };
  } catch {
    result = {
      transcripcion: '',
      respuesta: raw,
    };
  }

  if (result.respuesta) {
    await appendExchange(memoryContext, {
      userText: result.transcripcion || '[Mensaje de voz]',
      modelText: result.respuesta,
      source: 'escuchar',
    });
  }

  return result;
}

async function updateBotBio(rawDescription) {
  const description = rawDescription.replace(/\\n/g, '\n').trim();
  if (!description) {
    return { error: 'La descripción no puede estar vacía.' };
  }
  if (description.length > 400) {
    return {
      error: `La descripción excede el límite de Discord (${description.length}/400 caracteres).`,
    };
  }
  if (!client.application) {
    return { error: 'No se pudo obtener la aplicación del bot.' };
  }
  await client.application.fetch();
  await client.application.edit({ description });
  return { description };
}

function stopAllAudio(guildId) {
  const hadMusic = hasActiveMusic(guildId);
  const musicMsg = hadMusic ? stopMusic(guildId) : null;
  const stoppedVoice = stopVoice(guildId);
  if (musicMsg) return musicMsg;
  if (stoppedVoice) return '⏹️ Voz detenida y desconectado del canal de voz.';
  return 'El bot no está reproduciendo música ni hablando en voz.';
}

async function handleAsk(message, question) {
  if (!question) {
    await message.reply('Usage: `!ask <question>`');
    return;
  }

  try {
    const memoryContext = getMemoryContextFromMessage(message);
    const answer = await withTyping(message.channel, () => askGeminiText(question, memoryContext));

    await sendChunkedReply(message, answer || 'Gemini returned an empty response.');
  } catch (err) {
    console.error('Error handling !ask command:', err);
    const errorMessage = (err?.message || String(err)).slice(0, 1800);
    await message
      .reply(`Error calling Gemini: ${errorMessage}`)
      .catch(() => {});
  }
}

async function handleAgy(message, prompt) {
  if (!prompt) {
    await message.reply('Usage: `!agy <prompt>`');
    return;
  }

  try {
    const output = await withTyping(message.channel, () => runAgy(prompt));
    await sendChunkedReply(message, output || '(agy returned no output)');
  } catch (err) {
    console.error('Error running agy:', err);
    await message
      .reply(`Error running \`agy\`: ${err.message.slice(0, 1800)}`)
      .catch(() => {});
  }
}

function adminHelpText() {
  return [
    '**Admin Commands** (restricted to `ALLOWED_USER_IDS`):',
    '• `!admin` / `!admin help` — Show this command list',
    '• `!purge <1-100>` (alias `!clear`) — Bulk-delete recent messages in this channel',
    '• `!timeout <@user|userId> <minutes> [reason]` — Timeout a member (1–40320 min)',
    '• `!untimeout <@user|userId> [reason]` — Remove a member timeout',
    '• `!lock` / `!unlock` — Deny or reset `SendMessages` for `@everyone` in this channel',
    '• `!announce [#channel] <message>` — Post an announcement embed',
    '• `!setbio <description>` — Update the bot\'s Discord About Me bio (max 400 chars)',
  ].join('\n');
}

async function handleAdmin(message, command, rawArgs) {
  const parts = rawArgs.split(/\s+/).filter(Boolean);

  if (command === 'admin') {
    const sub = parts[0]?.toLowerCase();
    if (!sub || sub === 'help') {
      await message.reply(adminHelpText());
      return;
    }
    const subArgs = rawArgs.slice(parts[0].length).trim();
    if (ADMIN_COMMANDS.has(sub) && sub !== 'admin') {
      await handleAdmin(message, sub, subArgs);
      return;
    }
    await message.reply(`Unknown admin subcommand \`${sub}\`.\n\n${adminHelpText()}`);
    return;
  }

  if (command === 'purge' || command === 'clear') {
    const count = Number.parseInt(parts[0], 10);
    if (!Number.isInteger(count) || count < 1 || count > 100) {
      await message.reply(`Usage: \`!${command} <1-100>\``);
      return;
    }
    const deleted = await message.channel.bulkDelete(count, true);
    const notice = await message.channel.send(
      `Deleted ${deleted.size} message(s) (messages older than 14 days cannot be bulk-deleted).`
    );
    setTimeout(() => notice.delete().catch(() => {}), 5000);
    return;
  }

  if (command === 'timeout') {
    const targetId = extractSnowflake(parts[0]);
    const minutes = Number(parts[1]);
    if (!targetId || !Number.isFinite(minutes) || minutes <= 0 || minutes > 40320) {
      await message.reply('Usage: `!timeout <@user|userId> <minutes (1-40320)> [reason]`');
      return;
    }
    const reason = parts.slice(2).join(' ') || `Timed out by ${message.author.tag}`;
    const member = await message.guild.members.fetch(targetId);
    await member.timeout(Math.round(minutes * 60 * 1000), reason);
    await message.reply(`Timed out **${member.user.tag}** for ${minutes} minute(s).`);
    return;
  }

  if (command === 'untimeout') {
    const targetId = extractSnowflake(parts[0]);
    if (!targetId) {
      await message.reply('Usage: `!untimeout <@user|userId> [reason]`');
      return;
    }
    const reason = parts.slice(1).join(' ') || `Timeout removed by ${message.author.tag}`;
    const member = await message.guild.members.fetch(targetId);
    await member.timeout(null, reason);
    await message.reply(`Removed timeout from **${member.user.tag}**.`);
    return;
  }

  if (command === 'lock' || command === 'unlock') {
    const locking = command === 'lock';
    await message.channel.permissionOverwrites.edit(message.guild.roles.everyone.id, {
      SendMessages: locking ? false : null,
    });
    await message.reply(
      locking
        ? 'Channel locked (`@everyone` cannot send messages).'
        : 'Channel unlocked (`SendMessages` reset for `@everyone`).'
    );
    return;
  }

  if (command === 'announce') {
    if (!rawArgs) {
      await message.reply('Usage: `!announce [#channel] <message>`');
      return;
    }

    let targetChannel = message.channel;
    let body = rawArgs;
    const maybeChannelId = extractSnowflake(parts[0]);
    if (maybeChannelId && parts[0].startsWith('<#')) {
      const fetched = await message.guild.channels.fetch(maybeChannelId).catch(() => null);
      if (fetched?.isTextBased()) {
        targetChannel = fetched;
        body = rawArgs.slice(parts[0].length).trim();
      }
    }

    if (!body) {
      await message.reply('Usage: `!announce [#channel] <message>`');
      return;
    }

    const embed = new EmbedBuilder()
      .setColor(0x3498DB)
      .setTitle('📢 Announcement')
      .setDescription(body)
      .setFooter({ text: `Posted by ${message.author.tag}` })
      .setTimestamp();

    await targetChannel.send({ embeds: [embed] });
    if (targetChannel.id !== message.channel.id) {
      await message.reply(`Announcement posted in <#${targetChannel.id}>.`);
    }
    return;
  }

  if (command === 'setbio') {
    if (!rawArgs) {
      await message.reply('Uso: `!setbio <nueva descripción del bot (máx. 400 caracteres)>`');
      return;
    }
    const result = await updateBotBio(rawArgs);
    if (result.error) {
      await message.reply(`⚠️ ${result.error}`);
      return;
    }
    await message.reply(
      `✅ Bio del bot actualizada (${result.description.length}/400 caracteres):\n>>> ${result.description}`
    );
  }
}

async function handleSlashCommand(interaction) {
  if (!interaction.isChatInputCommand() || !interaction.inGuild()) return;
  if (guildId && interaction.guildId !== guildId) return;

  const command = interaction.commandName;

  if (command === 'pin') {
    try {
      const apiStart = performance.now();
      await interaction.deferReply();
      const apiLatency = Math.round(performance.now() - apiStart);

      const [cloudflareLatency, googleLatency] = await Promise.all([
        measureTcpLatency('1.1.1.1'),
        measureTcpLatency('8.8.8.8'),
      ]);

      const embed = buildLatencyEmbed({
        apiLatency,
        wsLatency: Math.round(client.ws.ping),
        cloudflareLatency,
        googleLatency,
      });

      await interaction.editReply({ embeds: [embed] });
    } catch (err) {
      console.error('Error handling /pin:', err);
      const errText = `❌ Error al medir la latencia: ${(err?.message || String(err)).slice(0, 1800)}`;
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(errText).catch(() => {});
      } else {
        await interaction.reply({ content: errText, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
    return;
  }

  if (command === 'ask') {
    if (!isAllowedBotChannel(interaction.channel)) {
      await interaction.reply({
        content: `Usa \`/ask\` en un canal permitido del bot (${formatBotChannelsHint()}).`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const question = interaction.options.getString('pregunta', true).trim();
    const memoryContext = getMemoryContextFromInteraction(interaction);
    await interaction.deferReply();
    try {
      const answer = (await askGeminiText(question, memoryContext)) || 'Gemini returned an empty response.';
      await sendChunkedInteractionReply(interaction, answer);
    } catch (err) {
      console.error('Error handling /ask command:', err);
      const errorMessage = (err?.message || String(err)).slice(0, 1800);
      await interaction.editReply(`Error calling Gemini: ${errorMessage}`).catch(() => {});
    }
    return;
  }

  if (command === 'olvidar') {
    const memoryContext = getMemoryContextFromInteraction(interaction);
    const deleted = await clearHistory(memoryContext);
    const scopeLabel = MEMORY_SCOPE === 'channel' ? 'de este canal' : 'tuyo';
    await interaction.reply({
      content:
        deleted > 0
          ? `🧹 Listo, borré \`${deleted}\` mensaje(s) del historial ${scopeLabel}. Empezamos desde cero.`
          : `🧹 No había historial guardado ${scopeLabel}.`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (command === 'memoria') {
    const memoryContext = getMemoryContextFromInteraction(interaction);
    const stats = getMemoryStats(memoryContext);
    await interaction.reply({
      content: formatMemoryStatusText(stats),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (command === 'agy') {
    if (!isAllowedBotChannel(interaction.channel)) {
      await interaction.reply({
        content: `Usa \`/agy\` en un canal permitido del bot (${formatBotChannelsHint()}).`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (!allowedUserIds.has(interaction.user.id)) {
      await interaction.reply({
        content: 'You are not authorized to use `/agy`.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const prompt = interaction.options.getString('tarea', true).trim();
    await interaction.deferReply();
    try {
      const output = await runAgy(prompt);
      await sendChunkedInteractionReply(interaction, output || '(agy returned no output)');
    } catch (err) {
      console.error('Error running /agy:', err);
      await interaction
        .editReply(`Error running \`agy\`: ${(err?.message || String(err)).slice(0, 1800)}`)
        .catch(() => {});
    }
    return;
  }

  if (MUSIC_COMMANDS.has(command)) {
    try {
      if (command === 'play') {
        const query = interaction.options.getString('cancion', true).trim();
        await interaction.deferReply();
        const result = await enqueueAndPlay({
          guild: interaction.guild,
          member: interaction.member,
          textChannel: interaction.channel,
          query,
        });
        if (result.error) {
          await interaction.editReply(`⚠️ ${result.error}`);
          return;
        }
        if (result.started) {
          await interaction.editReply({ embeds: [buildNowPlayingEmbed(result.track)] });
        } else {
          await interaction.editReply(
            `➕ Agregada a la cola (#${result.position}): **[${result.track.title}](${result.track.url})** \`[${result.track.duration}]\``
          );
        }
        return;
      }

      if (command === 'pause') {
        await interaction.reply(pauseMusic(interaction.guildId));
        return;
      }
      if (command === 'resume') {
        await interaction.reply(resumeMusic(interaction.guildId));
        return;
      }
      if (command === 'skip') {
        await interaction.reply(skipMusic(interaction.guildId));
        return;
      }
      if (command === 'stop') {
        await interaction.reply(stopAllAudio(interaction.guildId));
        return;
      }
      if (command === 'queue') {
        const embed = buildQueueEmbed(interaction.guildId);
        if (!embed) {
          await interaction.reply('La cola de música está vacía.');
          return;
        }
        await interaction.reply({ embeds: [embed] });
        return;
      }
    } catch (err) {
      console.error(`Error handling /${command}:`, err);
      const errText = `❌ Error de música: ${(err?.message || String(err)).slice(0, 1800)}`;
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(errText).catch(() => {});
      } else {
        await interaction.reply({ content: errText, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
    return;
  }

  if (VOICE_COMMANDS.has(command)) {
    try {
      if (command === 'hablar') {
        const text = interaction.options.getString('texto', true).trim();
        const voice = interaction.options.getString('voz') || undefined;
        await interaction.deferReply();

        const result = await speakInVoiceChannel({
          guild: interaction.guild,
          member: interaction.member,
          text,
          voice,
        });

        if (result.error) {
          await interaction.editReply(`⚠️ ${result.error}`);
          return;
        }

        const embed = new EmbedBuilder()
          .setColor(0x5865F2)
          .setTitle('🔊 Mensaje hablado')
          .setDescription(result.spokenText.slice(0, 1000))
          .addFields(
            { name: 'Canal', value: result.channelName, inline: true },
            { name: 'Voz', value: result.voiceLabel, inline: true }
          )
          .setFooter({ text: `Pedido por ${interaction.user.tag}` })
          .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
        return;
      }

      if (command === 'voz') {
        const question = interaction.options.getString('pregunta', true).trim();
        const voice = interaction.options.getString('voz') || undefined;

        if (!interaction.member?.voice?.channel) {
          await interaction.reply({
            content: '⚠️ Debes estar conectado a un canal de voz primero.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        await interaction.deferReply();
        const memoryContext = getMemoryContextFromInteraction(interaction);
        const answer = await askGeminiForVoice(question, memoryContext);
        if (!answer) {
          await interaction.editReply('⚠️ Gemini devolvió una respuesta vacía.');
          return;
        }

        const result = await speakInVoiceChannel({
          guild: interaction.guild,
          member: interaction.member,
          text: answer,
          voice,
        });

        if (result.error) {
          await interaction.editReply(`⚠️ ${result.error}\n\n**Respuesta:** ${answer.slice(0, 1500)}`);
          return;
        }

        const embed = new EmbedBuilder()
          .setColor(0x2ECC71)
          .setTitle('🗣️ Respuesta de Gemini por voz')
          .addFields(
            { name: '❓ Pregunta', value: question.slice(0, 1000) },
            { name: '🔊 Respuesta', value: answer.slice(0, 1000) },
            { name: 'Canal', value: result.channelName, inline: true },
            { name: 'Voz', value: result.voiceLabel, inline: true }
          )
          .setFooter({ text: `Pedido por ${interaction.user.tag}` })
          .setTimestamp();

        await interaction.editReply({ embeds: [embed] });
        return;
      }

      if (command === 'escuchar') {
        const maxSeconds = interaction.options.getInteger('segundos') || 15;
        const voice = interaction.options.getString('voz') || undefined;

        if (!interaction.member?.voice?.channel) {
          await interaction.reply({
            content: '⚠️ Debes estar conectado a un canal de voz primero.',
            flags: MessageFlags.Ephemeral,
          });
          return;
        }

        await interaction.deferReply();

        const capture = await listenAndCaptureWav({
          guild: interaction.guild,
          member: interaction.member,
          maxSeconds,
          onListeningStart: async (channelName, secs) => {
            await interaction.editReply(
              `🎙️ **Escuchando en \`${channelName}\`...** Habla ahora (me detengo automáticamente al hacer silencio o tras ${secs}s).`
            );
          },
        });

        if (capture.error) {
          await interaction.editReply(`⚠️ ${capture.error}`);
          return;
        }

        try {
          await interaction.editReply(
            `🧠 Audio capturado (${capture.durationSec}s). Procesando con Gemini...`
          );

          const memoryContext = getMemoryContextFromInteraction(interaction);
          const { transcripcion, respuesta } = await askGeminiFromAudio(
            capture.wavBuffer,
            memoryContext
          );
          if (!transcripcion && !respuesta) {
            await interaction.editReply(
              '⚠️ No pude entender lo que dijiste en el audio. Inténtalo de nuevo hablando un poco más claro.'
            );
            return;
          }

          const finalReply = respuesta || 'No pude generar una respuesta para ese audio.';
          const speakResult = await speakInVoiceChannel({
            guild: interaction.guild,
            member: interaction.member,
            text: finalReply,
            voice,
          });

          const embed = new EmbedBuilder()
            .setColor(0x9B59B6)
            .setTitle('🎙️ Conversación por voz')
            .addFields(
              { name: '🎤 Dijiste', value: (transcripcion || '*(sin transcripción)*').slice(0, 1000) },
              { name: '🔊 Gemini respondió', value: finalReply.slice(0, 1000) },
              { name: 'Canal', value: capture.channelName, inline: true },
              {
                name: 'Voz',
                value: speakResult.voiceLabel || 'Edge TTS',
                inline: true,
              }
            )
            .setFooter({ text: `Pedido por ${interaction.user.tag} • Audio: ${capture.durationSec}s` })
            .setTimestamp();

          await interaction.editReply({ content: '', embeds: [embed] });
        } finally {
          capture.restoreMusic();
        }
        return;
      }
    } catch (err) {
      console.error(`Error handling /${command}:`, err);
      const errText = `❌ Error de voz: ${(err?.message || String(err)).slice(0, 1800)}`;
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(errText).catch(() => {});
      } else {
        await interaction.reply({ content: errText, flags: MessageFlags.Ephemeral }).catch(() => {});
      }
    }
    return;
  }

  if (ADMIN_COMMANDS.has(command)) {
    if (!allowedUserIds.has(interaction.user.id)) {
      await interaction.reply({
        content: 'You are not authorized to run admin commands.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    try {
      if (command === 'admin') {
        await interaction.reply({
          content: adminHelpText(),
          flags: MessageFlags.Ephemeral,
        });
        return;
      }

      if (command === 'purge') {
        const count = interaction.options.getInteger('cantidad', true);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const deleted = await interaction.channel.bulkDelete(count, true);
        await interaction.editReply(
          `Deleted ${deleted.size} message(s) (messages older than 14 days cannot be bulk-deleted).`
        );
        return;
      }

      if (command === 'timeout') {
        const user = interaction.options.getUser('usuario', true);
        const minutes = interaction.options.getInteger('minutos', true);
        const reason =
          interaction.options.getString('razon')?.trim() || `Timed out by ${interaction.user.tag}`;
        await interaction.deferReply();
        const member = await interaction.guild.members.fetch(user.id);
        await member.timeout(Math.round(minutes * 60 * 1000), reason);
        await interaction.editReply(`Timed out **${member.user.tag}** for ${minutes} minute(s).`);
        return;
      }

      if (command === 'untimeout') {
        const user = interaction.options.getUser('usuario', true);
        const reason =
          interaction.options.getString('razon')?.trim() ||
          `Timeout removed by ${interaction.user.tag}`;
        await interaction.deferReply();
        const member = await interaction.guild.members.fetch(user.id);
        await member.timeout(null, reason);
        await interaction.editReply(`Removed timeout from **${member.user.tag}**.`);
        return;
      }

      if (command === 'lock' || command === 'unlock') {
        const locking = command === 'lock';
        await interaction.deferReply();
        await interaction.channel.permissionOverwrites.edit(
          interaction.guild.roles.everyone.id,
          { SendMessages: locking ? false : null }
        );
        await interaction.editReply(
          locking
            ? 'Channel locked (`@everyone` cannot send messages).'
            : 'Channel unlocked (`SendMessages` reset for `@everyone`).'
        );
        return;
      }

      if (command === 'announce') {
        const rawMessage = interaction.options.getString('mensaje', true);
        const body = rawMessage.replace(/\\n/g, '\n').trim();
        const title = interaction.options.getString('titulo')?.trim() || '📢 Announcement';
        const targetChannel = interaction.options.getChannel('canal') || interaction.channel;

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const embed = new EmbedBuilder()
          .setColor(0x3498DB)
          .setTitle(title)
          .setDescription(body)
          .setFooter({ text: `Posted by ${interaction.user.tag}` })
          .setTimestamp();

        await targetChannel.send({ embeds: [embed] });
        await interaction.editReply(`Announcement posted in <#${targetChannel.id}>.`);
        return;
      }

      if (command === 'setbio') {
        const rawDescription = interaction.options.getString('descripcion', true);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const result = await updateBotBio(rawDescription);
        if (result.error) {
          await interaction.editReply(`⚠️ ${result.error}`);
          return;
        }
        await interaction.editReply(
          `✅ Bio del bot actualizada (${result.description.length}/400 caracteres):\n>>> ${result.description}`
        );
      }
    } catch (err) {
      console.error(`Error handling /${command}:`, err);
      const errText = `Admin command failed: ${(err?.message || String(err)).slice(0, 1800)}`;
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply(errText).catch(() => {});
      } else {
        await interaction
          .reply({ content: errText, flags: MessageFlags.Ephemeral })
          .catch(() => {});
      }
    }
  }
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates,
  ],
});

client.once(Events.ClientReady, async (readyClient) => {
  console.log(
    `Bot logged in as ${readyClient.user.tag} | /ask & !ask (Gemini: ${geminiModel}, memory: ${MEMORY_SCOPE}/${MEMORY_MAX_MESSAGES}) & /agy & !agy in [${[...botChannelTargets].join(', ')}] | agy & admin commands restricted to ${allowedUserIds.size} user(s)`
  );
  try {
    await registerSlashCommands(readyClient);
  } catch (err) {
    console.error('Failed to register slash commands:', err);
  }
});

client.on(Events.InteractionCreate, handleSlashCommand);

client.on(Events.MessageCreate, async (message) => {
  if (message.author.bot || !message.inGuild()) return;
  if (guildId && message.guildId !== guildId) return;

  const trimmed = message.content.trim();
  const cmdMatch = trimmed.match(/^!([a-z]+)(?:\s+([\s\S]+))?$/i);
  if (!cmdMatch) return;

  const command = cmdMatch[1].toLowerCase();
  const args = cmdMatch[2]?.trim() || '';
  const inBotChannel = isAllowedBotChannel(message.channel);

  if (command === 'pin' || command === 'ping') {
    try {
      const apiStart = performance.now();
      const sent = await message.reply('🏓 Midiendo latencia...');
      const apiLatency = Math.round(performance.now() - apiStart);

      const [cloudflareLatency, googleLatency] = await Promise.all([
        measureTcpLatency('1.1.1.1'),
        measureTcpLatency('8.8.8.8'),
      ]);

      const embed = buildLatencyEmbed({
        apiLatency,
        wsLatency: Math.round(client.ws.ping),
        cloudflareLatency,
        googleLatency,
      });

      await sent.edit({ content: '', embeds: [embed] });
    } catch (err) {
      console.error(`Error handling !${command}:`, err);
      await message
        .reply(`❌ Error al medir la latencia: ${(err?.message || String(err)).slice(0, 1800)}`)
        .catch(() => {});
    }
    return;
  }

  if (command === 'ask') {
    if (!inBotChannel) return;
    await handleAsk(message, args);
    return;
  }

  if (command === 'olvidar' || command === 'reset') {
    const memoryContext = getMemoryContextFromMessage(message);
    const deleted = await clearHistory(memoryContext);
    const scopeLabel = MEMORY_SCOPE === 'channel' ? 'de este canal' : 'tuyo';
    await message.reply(
      deleted > 0
        ? `🧹 Listo, borré \`${deleted}\` mensaje(s) del historial ${scopeLabel}. Empezamos desde cero.`
        : `🧹 No había historial guardado ${scopeLabel}.`
    );
    return;
  }

  if (command === 'memoria') {
    const memoryContext = getMemoryContextFromMessage(message);
    const stats = getMemoryStats(memoryContext);
    await message.reply(formatMemoryStatusText(stats));
    return;
  }

  if (command === 'agy') {
    if (!inBotChannel) return;
    if (!allowedUserIds.has(message.author.id)) {
      await message.reply('You are not authorized to use `!agy`.');
      return;
    }
    await handleAgy(message, args);
    return;
  }

  if (MUSIC_COMMANDS.has(command)) {
    try {
      if (command === 'play') {
        if (!args) {
          await message.reply('Uso: `!play <nombre de canción o link de YouTube>`');
          return;
        }
        const result = await withTyping(message.channel, () =>
          enqueueAndPlay({
            guild: message.guild,
            member: message.member,
            textChannel: message.channel,
            query: args,
          })
        );
        if (result.error) {
          await message.reply(`⚠️ ${result.error}`);
          return;
        }
        if (result.started) {
          await message.reply({ embeds: [buildNowPlayingEmbed(result.track)] });
        } else {
          await message.reply(
            `➕ Agregada a la cola (#${result.position}): **[${result.track.title}](${result.track.url})** \`[${result.track.duration}]\``
          );
        }
        return;
      }
      if (command === 'pause') {
        await message.reply(pauseMusic(message.guildId));
        return;
      }
      if (command === 'resume') {
        await message.reply(resumeMusic(message.guildId));
        return;
      }
      if (command === 'skip') {
        await message.reply(skipMusic(message.guildId));
        return;
      }
      if (command === 'stop') {
        await message.reply(stopAllAudio(message.guildId));
        return;
      }
      if (command === 'queue') {
        const embed = buildQueueEmbed(message.guildId);
        if (!embed) {
          await message.reply('La cola de música está vacía.');
          return;
        }
        await message.reply({ embeds: [embed] });
        return;
      }
    } catch (err) {
      console.error(`Error handling !${command}:`, err);
      await message
        .reply(`❌ Error de música: ${(err?.message || String(err)).slice(0, 1800)}`)
        .catch(() => {});
    }
    return;
  }

  if (VOICE_COMMANDS.has(command)) {
    try {
      if (command === 'hablar') {
        if (!args) {
          await message.reply('Uso: `!hablar <texto>`');
          return;
        }
        const result = await withTyping(message.channel, () =>
          speakInVoiceChannel({
            guild: message.guild,
            member: message.member,
            text: args.slice(0, 600),
          })
        );
        if (result.error) {
          await message.reply(`⚠️ ${result.error}`);
          return;
        }
        await message.reply(`🔊 Dicho en **${result.channelName}** (${result.voiceLabel}).`);
        return;
      }

      if (command === 'voz') {
        if (!args) {
          await message.reply('Uso: `!voz <pregunta>`');
          return;
        }
        if (!message.member?.voice?.channel) {
          await message.reply('⚠️ Debes estar conectado a un canal de voz primero.');
          return;
        }
        const memoryContext = getMemoryContextFromMessage(message);
        const answer = await withTyping(message.channel, () =>
          askGeminiForVoice(args, memoryContext)
        );
        if (!answer) {
          await message.reply('⚠️ Gemini devolvió una respuesta vacía.');
          return;
        }
        const result = await speakInVoiceChannel({
          guild: message.guild,
          member: message.member,
          text: answer,
        });
        if (result.error) {
          await message.reply(`⚠️ ${result.error}\n\n${answer.slice(0, 1500)}`);
          return;
        }
        await sendChunkedReply(message, `🗣️ **(${result.channelName})** ${answer}`);
        return;
      }

      if (command === 'escuchar') {
        if (!message.member?.voice?.channel) {
          await message.reply('⚠️ Debes estar conectado a un canal de voz primero.');
          return;
        }
        const maxSeconds = Number.parseInt(args, 10) || 15;
        let statusMsg = null;

        const capture = await listenAndCaptureWav({
          guild: message.guild,
          member: message.member,
          maxSeconds,
          onListeningStart: async (channelName, secs) => {
            statusMsg = await message.reply(
              `🎙️ **Escuchando en \`${channelName}\`...** Habla ahora (me detengo automáticamente al hacer silencio o tras ${secs}s).`
            );
          },
        });

        if (capture.error) {
          if (statusMsg) await statusMsg.edit(`⚠️ ${capture.error}`).catch(() => {});
          else await message.reply(`⚠️ ${capture.error}`);
          return;
        }

        try {
          if (statusMsg) {
            await statusMsg
              .edit(`🧠 Audio capturado (${capture.durationSec}s). Procesando con Gemini...`)
              .catch(() => {});
          }
          const memoryContext = getMemoryContextFromMessage(message);
          const { transcripcion, respuesta } = await askGeminiFromAudio(
            capture.wavBuffer,
            memoryContext
          );
          if (!transcripcion && !respuesta) {
            const msg = '⚠️ No pude entender lo que dijiste en el audio.';
            if (statusMsg) await statusMsg.edit(msg).catch(() => {});
            else await message.reply(msg);
            return;
          }

          const finalReply = respuesta || 'No pude generar una respuesta para ese audio.';
          const speakResult = await speakInVoiceChannel({
            guild: message.guild,
            member: message.member,
            text: finalReply,
          });

          const embed = new EmbedBuilder()
            .setColor(0x9B59B6)
            .setTitle('🎙️ Conversación por voz')
            .addFields(
              { name: '🎤 Dijiste', value: (transcripcion || '*(sin transcripción)*').slice(0, 1000) },
              { name: '🔊 Gemini respondió', value: finalReply.slice(0, 1000) },
              { name: 'Canal', value: capture.channelName, inline: true },
              { name: 'Voz', value: speakResult.voiceLabel || 'Edge TTS', inline: true }
            )
            .setFooter({ text: `Pedido por ${message.author.tag} • Audio: ${capture.durationSec}s` })
            .setTimestamp();

          if (statusMsg) await statusMsg.edit({ content: '', embeds: [embed] }).catch(() => {});
          else await message.reply({ embeds: [embed] });
        } finally {
          capture.restoreMusic();
        }
        return;
      }
    } catch (err) {
      console.error(`Error handling !${command}:`, err);
      await message
        .reply(`❌ Error de voz: ${(err?.message || String(err)).slice(0, 1800)}`)
        .catch(() => {});
    }
    return;
  }

  if (ADMIN_COMMANDS.has(command)) {
    if (!allowedUserIds.has(message.author.id)) {
      await message.reply('You are not authorized to run admin commands.');
      return;
    }
    try {
      await handleAdmin(message, command, args);
    } catch (err) {
      console.error(`Error handling !${command}:`, err);
      await message
        .reply(`Admin command failed: ${err.message.slice(0, 1800)}`)
        .catch(() => {});
    }
  }
});

client.login(discordToken).catch((err) => {
  if (err?.message?.includes('disallowed intents')) {
    console.error(
      'Failed to login: enable "Message Content Intent" under Bot -> Privileged Gateway Intents in the Discord Developer Portal.'
    );
  } else {
    console.error('Failed to login:', err.message);
  }
  process.exit(1);
});
