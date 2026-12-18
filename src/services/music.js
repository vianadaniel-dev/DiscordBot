const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EmbedBuilder } = require('discord.js');
const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  NoSubscriberBehavior,
  StreamType,
  entersState,
} = require('@discordjs/voice');
const ffmpegPath = require('ffmpeg-static');
const config = require('../config/env');
const { isAllowedYouTubeUrl } = require('../utils/security');

const YTDLP_BIN = config.audio.ytdlpBin;
const DEFAULT_COOKIES_FILE = path.join(config.ROOT_DIR, 'cookies.txt');
const IDLE_DISCONNECT_MS = config.audio.idleDisconnectMs;
const RESOLVE_TIMEOUT_MS = 25_000;
const MAX_QUERY_LENGTH = 300;
const MAX_QUEUE_LENGTH = 50;
const MAX_YTDLP_STDOUT_BYTES = 2 * 1024 * 1024;
const MAX_YTDLP_STDERR_BYTES = 64 * 1024;

const guildQueues = new Map();

function buildYtdlpAuthArgs() {
  if (config.audio.ytdlpCookiesFile) {
    if (fs.existsSync(config.audio.ytdlpCookiesFile)) {
      return { args: ['--cookies', config.audio.ytdlpCookiesFile], hasCookies: true };
    }
    console.warn(
      `[music] YTDLP_COOKIES_FILE no existe: ${config.audio.ytdlpCookiesFile}`
    );
  }
  if (config.audio.ytdlpCookiesFromBrowser) {
    return {
      args: ['--cookies-from-browser', config.audio.ytdlpCookiesFromBrowser],
      hasCookies: true,
    };
  }
  if (fs.existsSync(DEFAULT_COOKIES_FILE)) {
    return { args: ['--cookies', DEFAULT_COOKIES_FILE], hasCookies: true };
  }
  return { args: [], hasCookies: false };
}

function buildYtdlpBaseArgs() {
  const auth = buildYtdlpAuthArgs();
  return {
    args: ['--js-runtimes', 'node', '--no-playlist', ...auth.args],
    hasCookies: auth.hasCookies,
  };
}

function formatYtdlpFailure(stderr, code, hasCookies) {
  const raw = stderr.trim();
  if (/Sign in to confirm you['’]re not a bot/i.test(raw)) {
    if (hasCookies) {
      return (
        'YouTube solicitó volver a verificar la sesión (las cookies configuradas pueden haber expirado). ' +
        'Vuelve a exportar `cookies.txt` desde una sesión de YouTube y reinicia o vuelve a intentarlo.'
      );
    }
    return (
      'YouTube solicitó autenticación de cookies para reproducir este video. ' +
      'Coloca un archivo `cookies.txt` (formato Netscape) en la raíz del bot o configura `YTDLP_COOKIES_FILE` / `YTDLP_COOKIES_FROM_BROWSER` en `.env`.'
    );
  }
  return raw || `yt-dlp falló con código ${code}`;
}

function formatDuration(seconds, isLive) {
  if (isLive) return '🔴 LIVE';
  if (!Number.isFinite(seconds) || seconds <= 0) return 'Desconocida';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function killProcesses(queue) {
  if (!queue?.activeProcesses) return;
  const { ytdlp, ffmpeg } = queue.activeProcesses;
  queue.activeProcesses = null;
  for (const proc of [ytdlp, ffmpeg]) {
    if (proc && !proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }
}

function clearIdleTimer(queue) {
  if (queue?.idleTimer) {
    clearTimeout(queue.idleTimer);
    queue.idleTimer = null;
  }
}

function destroyQueue(guildId) {
  const queue = guildQueues.get(guildId);
  if (!queue) return;
  clearIdleTimer(queue);
  killProcesses(queue);
  queue.tracks = [];
  queue.current = null;
  try {
    queue.player.stop(true);
  } catch {
    // ignore
  }
  try {
    if (queue.connection.state.status !== VoiceConnectionStatus.Destroyed) {
      queue.connection.destroy();
    }
  } catch {
    // ignore
  }
  guildQueues.delete(guildId);
}

function resolveTrack(query, requestedBy) {
  return new Promise((resolve, reject) => {
    const cleanQuery = String(query || '').trim().slice(0, MAX_QUERY_LENGTH);
    if (!cleanQuery) {
      reject(new Error('Debes indicar el nombre de una canción o un enlace de YouTube.'));
      return;
    }

    const looksLikeUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(cleanQuery);
    if (looksLikeUrl && !isAllowedYouTubeUrl(cleanQuery)) {
      reject(new Error('Solo se permiten enlaces de YouTube (`youtube.com` o `youtu.be`).'));
      return;
    }

    const target = looksLikeUrl ? cleanQuery : `ytsearch1:${cleanQuery}`;
    const { args: baseArgs, hasCookies } = buildYtdlpBaseArgs();

    const child = spawn(
      YTDLP_BIN,
      [
        ...baseArgs,
        '--dump-single-json',
        '--no-warnings',
        '--',
        target,
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let outputOverflow = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, RESOLVE_TIMEOUT_MS);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_YTDLP_STDOUT_BYTES) {
        stdout += chunk.toString('utf8');
      } else if (!outputOverflow) {
        outputOverflow = true;
        child.kill('SIGKILL');
      }
    });
    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_YTDLP_STDERR_BYTES) {
        stderr += chunk.toString('utf8');
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error('Tiempo de espera agotado buscando la canción en YouTube.'));
        return;
      }
      if (outputOverflow) {
        reject(new Error('Respuesta de metadatos demasiado grande desde YouTube.'));
        return;
      }
      if (code !== 0 || !stdout.trim()) {
        if (stderr.trim()) {
          console.error('[music yt-dlp]', stderr.trim());
        }
        reject(new Error(formatYtdlpFailure(stderr, code, hasCookies)));
        return;
      }
      try {
        const parsed = JSON.parse(stdout);
        const entry = Array.isArray(parsed.entries) ? parsed.entries[0] : parsed;
        if (!entry || (!entry.webpage_url && !entry.url)) {
          reject(new Error('No se encontraron resultados en YouTube.'));
          return;
        }
        resolve({
          title: entry.title || 'Sin título',
          url: entry.webpage_url || entry.url,
          duration: entry.duration_string || formatDuration(entry.duration, entry.is_live),
          thumbnail: entry.thumbnail || null,
          requestedBy,
        });
      } catch (err) {
        reject(new Error(`Error leyendo metadatos de YouTube: ${err.message}`));
      }
    });
  });
}

function createYouTubeResource(queue, track) {
  killProcesses(queue);

  const { args: baseArgs } = buildYtdlpBaseArgs();

  const ytdlp = spawn(
    YTDLP_BIN,
    [
      ...baseArgs,
      '-f',
      'bestaudio/best',
      '-o',
      '-',
      '-q',
      '--',
      track.url,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const ffmpeg = spawn(
    ffmpegPath,
    [
      '-i',
      'pipe:0',
      '-analyzeduration',
      '0',
      '-loglevel',
      'error',
      '-vn',
      '-c:a',
      'libopus',
      '-b:a',
      '128k',
      '-ar',
      '48000',
      '-ac',
      '2',
      '-f',
      'ogg',
      'pipe:1',
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );

  ytdlp.stdout.on('error', () => {});
  ffmpeg.stdin.on('error', () => {});
  ffmpeg.stdout.on('error', () => {});

  ytdlp.stderr.on('data', (d) => {
    const msg = d.toString('utf8').trim();
    if (msg) console.error('[music yt-dlp]', msg);
  });
  ffmpeg.stderr.on('data', (d) => {
    const msg = d.toString('utf8').trim();
    if (msg) console.error('[music ffmpeg]', msg);
  });

  ytdlp.stdout.pipe(ffmpeg.stdin);
  queue.activeProcesses = { ytdlp, ffmpeg };

  return createAudioResource(ffmpeg.stdout, {
    inputType: StreamType.OggOpus,
  });
}

function buildNowPlayingEmbed(track) {
  const embed = new EmbedBuilder()
    .setColor(0xe74c3c)
    .setTitle('🎵 Reproduciendo ahora')
    .setDescription(`**[${track.title}](${track.url})**`)
    .addFields(
      { name: 'Duración', value: track.duration, inline: true },
      { name: 'Pedido por', value: track.requestedBy, inline: true }
    )
    .setTimestamp();
  if (track.thumbnail) {
    embed.setThumbnail(track.thumbnail);
  }
  return embed;
}

async function playNext(queue, { announce = true } = {}) {
  clearIdleTimer(queue);
  killProcesses(queue);

  const nextTrack = queue.tracks.shift();
  if (!nextTrack) {
    queue.current = null;
    queue.idleTimer = setTimeout(() => {
      if (guildQueues.get(queue.guildId) === queue && !queue.current) {
        queue.textChannel
          ?.send('👋 Salí del canal de voz por inactividad.')
          .catch(() => {});
        destroyQueue(queue.guildId);
      }
    }, IDLE_DISCONNECT_MS);
    return;
  }

  queue.current = nextTrack;
  try {
    const resource = createYouTubeResource(queue, nextTrack);
    queue.player.play(resource);

    if (announce) {
      await queue.textChannel?.send({ embeds: [buildNowPlayingEmbed(nextTrack)] }).catch(() => {});
    }
  } catch (err) {
    console.error('[music] Failed to play track:', err);
    await queue.textChannel
      ?.send(`❌ Error reproduciendo **${nextTrack.title}**: ${(err.message || err).toString().slice(0, 300)}`)
      .catch(() => {});
    await playNext(queue, { announce: true });
  }
}

async function getOrCreateQueue(guild, voiceChannel, textChannel) {
  let queue = guildQueues.get(guild.id);

  if (queue && queue.connection.state.status !== VoiceConnectionStatus.Destroyed) {
    queue.textChannel = textChannel;
    if (queue.voiceChannel.id !== voiceChannel.id) {
      queue.voiceChannel = voiceChannel;
      queue.connection = joinVoiceChannel({
        channelId: voiceChannel.id,
        guildId: guild.id,
        adapterCreator: guild.voiceAdapterCreator,
        selfDeaf: true,
      });
      queue.connection.subscribe(queue.player);
    }
    return queue;
  }

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: true,
  });

  const player = createAudioPlayer({
    behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
  });

  queue = {
    guildId: guild.id,
    voiceChannel,
    textChannel,
    connection,
    player,
    tracks: [],
    current: null,
    activeProcesses: null,
    idleTimer: null,
  };

  guildQueues.set(guild.id, queue);
  connection.subscribe(player);

  player.on(AudioPlayerStatus.Idle, () => {
    playNext(queue).catch((err) => console.error('[music] playNext error:', err));
  });

  player.on('error', (err) => {
    console.error('[music] AudioPlayer error:', err);
    queue.textChannel
      ?.send(`❌ Error de audio: ${(err.message || String(err)).slice(0, 300)}`)
      .catch(() => {});
    playNext(queue).catch(() => {});
  });

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      destroyQueue(guild.id);
    }
  });

  connection.on(VoiceConnectionStatus.Destroyed, () => {
    if (guildQueues.get(guild.id) === queue) {
      clearIdleTimer(queue);
      killProcesses(queue);
      guildQueues.delete(guild.id);
    }
  });

  await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
  return queue;
}

async function enqueueAndPlay({ guild, member, textChannel, query }) {
  const voiceChannel = member?.voice?.channel;
  if (!voiceChannel) {
    return { error: 'Debes estar conectado a un canal de voz primero (por ejemplo `General` o `reuniones`).' };
  }

  const existingQueue = guildQueues.get(guild.id);
  if (existingQueue && existingQueue.tracks.length >= MAX_QUEUE_LENGTH) {
    return { error: `La cola alcanzó el límite máximo de ${MAX_QUEUE_LENGTH} canciones.` };
  }

  const track = await resolveTrack(query, member.user.tag);
  const queue = await getOrCreateQueue(guild, voiceChannel, textChannel);

  const wasIdle = !queue.current && queue.player.state.status === AudioPlayerStatus.Idle;
  queue.tracks.push(track);

  if (wasIdle) {
    await playNext(queue, { announce: false });
    return { started: true, track, position: 0 };
  }

  return { started: false, track, position: queue.tracks.length };
}

function pauseMusic(guildId) {
  const queue = guildQueues.get(guildId);
  if (!queue || !queue.current) return 'No hay ninguna canción reproduciéndose.';
  if (queue.player.state.status === AudioPlayerStatus.Paused) {
    return 'La música ya está en pausa.';
  }
  queue.player.pause();
  return `⏸️ Pausado: **${queue.current.title}**`;
}

function resumeMusic(guildId) {
  const queue = guildQueues.get(guildId);
  if (!queue || !queue.current) return 'No hay ninguna canción en pausa.';
  if (queue.player.state.status !== AudioPlayerStatus.Paused) {
    return 'La música ya se está reproduciendo.';
  }
  queue.player.unpause();
  return `▶️ Reanudado: **${queue.current.title}**`;
}

function skipMusic(guildId) {
  const queue = guildQueues.get(guildId);
  if (!queue || !queue.current) return 'No hay ninguna canción reproduciéndose para saltar.';
  const skipped = queue.current.title;
  killProcesses(queue);
  queue.player.stop();
  return `⏭️ Saltada: **${skipped}**`;
}

function stopMusic(guildId) {
  const queue = guildQueues.get(guildId);
  if (!queue) return 'El bot no está reproduciendo música.';
  destroyQueue(guildId);
  return '⏹️ Música detenida, cola vaciada y desconectado del canal de voz.';
}

function buildQueueEmbed(guildId) {
  const queue = guildQueues.get(guildId);
  if (!queue || (!queue.current && queue.tracks.length === 0)) {
    return null;
  }

  const lines = [];
  if (queue.current) {
    const status = queue.player.state.status === AudioPlayerStatus.Paused ? '⏸️ (Pausado)' : '▶️';
    lines.push(
      `**Sonando ahora:** ${status} [${queue.current.title}](${queue.current.url}) \`[${queue.current.duration}]\` — *${queue.current.requestedBy}*`
    );
  }

  if (queue.tracks.length > 0) {
    lines.push('', '**Próximas en la cola:**');
    queue.tracks.slice(0, 10).forEach((t, idx) => {
      lines.push(`${idx + 1}. [${t.title}](${t.url}) \`[${t.duration}]\` — *${t.requestedBy}*`);
    });
    if (queue.tracks.length > 10) {
      lines.push(`...y ${queue.tracks.length - 10} canción(es) más.`);
    }
  } else {
    lines.push('', '*No hay más canciones en la cola.*');
  }

  return new EmbedBuilder()
    .setColor(0xe74c3c)
    .setTitle('🎶 Cola de música')
    .setDescription(lines.join('\n'))
    .setTimestamp();
}

function hasActiveMusic(guildId) {
  const queue = guildQueues.get(guildId);
  return Boolean(queue && (queue.current || queue.tracks.length > 0));
}

function getMusicQueue(guildId) {
  return guildQueues.get(guildId) || null;
}

function pauseForSpeech(guildId) {
  const queue = guildQueues.get(guildId);
  if (!queue) return { hasQueue: false, wasPlaying: false };
  const status = queue.player.state.status;
  const wasPlaying =
    status === AudioPlayerStatus.Playing || status === AudioPlayerStatus.Buffering;
  if (wasPlaying) {
    queue.player.pause();
  }
  return { hasQueue: true, wasPlaying, connection: queue.connection };
}

function resumeAfterSpeech(guildId, wasPlaying) {
  const queue = guildQueues.get(guildId);
  if (!queue || queue.connection.state.status === VoiceConnectionStatus.Destroyed) {
    return;
  }
  queue.connection.subscribe(queue.player);
  if (wasPlaying && queue.current) {
    queue.player.unpause();
  }
}

function shutdownAllMusic() {
  for (const guildId of [...guildQueues.keys()]) {
    destroyQueue(guildId);
  }
}

module.exports = {
  enqueueAndPlay,
  pauseMusic,
  resumeMusic,
  skipMusic,
  stopMusic,
  buildNowPlayingEmbed,
  buildQueueEmbed,
  hasActiveMusic,
  getMusicQueue,
  pauseForSpeech,
  resumeAfterSpeech,
  shutdownAllMusic,
};
