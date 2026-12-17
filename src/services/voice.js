const { spawn } = require('node:child_process');
const { Readable } = require('node:stream');
const {
  joinVoiceChannel,
  getVoiceConnection,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  NoSubscriberBehavior,
  EndBehaviorType,
  StreamType,
  entersState,
} = require('@discordjs/voice');
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const OpusScript = require('opusscript');
const ffmpegPath = require('ffmpeg-static');
const config = require('../config/env');
const {
  hasActiveMusic,
  pauseForSpeech,
  resumeAfterSpeech,
  stopMusic,
} = require('./music');

const DEFAULT_TTS_VOICE = config.audio.defaultTtsVoice;
const IDLE_DISCONNECT_MS = config.audio.idleDisconnectMs;
const TTS_FETCH_TIMEOUT_MS = 15_000;
const TTS_PLAY_TIMEOUT_MS = 90_000;
const MAX_TTS_TOTAL_CHARS = 900;
const MAX_TTS_CHUNK_CHARS = 360;
const OPUS_SILENCE_FRAME = Buffer.from([0xf8, 0xff, 0xfe]);

const VOICE_CHOICES = [
  { name: 'Salomé — Colombia (Mujer)', value: 'es-CO-SalomeNeural' },
  { name: 'Gonzalo — Colombia (Hombre)', value: 'es-CO-GonzaloNeural' },
  { name: 'Dalia — México (Mujer)', value: 'es-MX-DaliaNeural' },
  { name: 'Jorge — México (Hombre)', value: 'es-MX-JorgeNeural' },
  { name: 'Álvaro — España (Hombre)', value: 'es-ES-AlvaroNeural' },
  { name: 'Elvira — España (Mujer)', value: 'es-ES-ElviraNeural' },
  { name: 'Elena — Argentina (Mujer)', value: 'es-AR-ElenaNeural' },
  { name: 'Tomás — Argentina (Hombre)', value: 'es-AR-TomasNeural' },
];

const VALID_VOICE_SET = new Set(VOICE_CHOICES.map((v) => v.value));
const guildStates = new Map();
const boundConnections = new WeakSet();

function resolveVoice(requestedVoice) {
  if (
    requestedVoice &&
    (VALID_VOICE_SET.has(requestedVoice) || /^[a-z]{2}-[A-Z]{2}-[A-Za-z0-9]+$/.test(requestedVoice))
  ) {
    return requestedVoice;
  }
  return DEFAULT_TTS_VOICE;
}

function getVoiceLabel(voiceId) {
  const found = VOICE_CHOICES.find((v) => v.value === voiceId);
  return found ? found.name : voiceId;
}

function getOrCreateState(guildId) {
  let state = guildStates.get(guildId);
  if (!state) {
    const player = createAudioPlayer({
      behaviors: { noSubscriber: NoSubscriberBehavior.Pause },
    });
    player.on('error', (err) => {
      console.error('[voice] AudioPlayer error:', err.message || err);
    });
    state = {
      guildId,
      player,
      tail: Promise.resolve(),
      pendingCount: 0,
      listening: false,
      activeFfmpeg: null,
      cancelActive: null,
      idleTimer: null,
      stopGeneration: 0,
    };
    guildStates.set(guildId, state);
  }
  return state;
}

function clearIdleTimer(state) {
  if (state?.idleTimer) {
    clearTimeout(state.idleTimer);
    state.idleTimer = null;
  }
}

function killActiveFfmpeg(state) {
  if (state?.activeFfmpeg) {
    const proc = state.activeFfmpeg;
    state.activeFfmpeg = null;
    if (!proc.killed) {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  }
}

function scheduleIdleDisconnect(guildId) {
  const state = guildStates.get(guildId);
  if (!state) return;
  clearIdleTimer(state);

  state.idleTimer = setTimeout(() => {
    const current = guildStates.get(guildId);
    if (!current || current.pendingCount > 0 || current.listening || hasActiveMusic(guildId)) {
      return;
    }
    const conn = getVoiceConnection(guildId);
    if (conn && conn.state.status !== VoiceConnectionStatus.Destroyed) {
      try {
        conn.destroy();
      } catch {
        // ignore
      }
    }
  }, IDLE_DISCONNECT_MS);
}

function sanitizeForTts(text) {
  if (!text) return '';
  return String(text)
    .replace(/```[\s\S]*?```/g, ' bloque de código ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/<a?:\w+:\d+>/g, '')
    .replace(/<[@#][!&]?\d+>/g, '')
    .replace(/[*_~#>|]/g, ' ')
    .replace(/&/g, ' y ')
    .replace(/[<>]/g, ' ')
    .replace(/[\r\n]+/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitForTts(cleanText, maxChunk = MAX_TTS_CHUNK_CHARS, maxTotal = MAX_TTS_TOTAL_CHARS) {
  let text = cleanText.trim();
  if (!text) return [];
  if (text.length > maxTotal) {
    let cut = text.lastIndexOf('.', maxTotal);
    if (cut < maxTotal * 0.5) cut = text.lastIndexOf(' ', maxTotal);
    if (cut <= 0) cut = maxTotal;
    text = text.slice(0, cut).trim();
  }

  if (text.length <= maxChunk) return [text];

  const chunks = [];
  let remaining = text;
  while (remaining.length > maxChunk) {
    let splitIdx = -1;
    for (const sep of ['. ', '! ', '? ', '; ', ', ', ' ']) {
      const idx = remaining.lastIndexOf(sep, maxChunk);
      if (idx > maxChunk * 0.35) {
        splitIdx = idx + sep.length;
        break;
      }
    }
    if (splitIdx <= 0) splitIdx = maxChunk;
    const part = remaining.slice(0, splitIdx).trim();
    if (part) chunks.push(part);
    remaining = remaining.slice(splitIdx).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function synthesizeEdgeTtsMp3(text, voice) {
  const tts = new MsEdgeTTS();
  let timer = null;

  try {
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text);

    const mp3Buffer = await new Promise((resolve, reject) => {
      const chunks = [];
      let settled = false;

      const finish = (err, buf) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        if (err) reject(err);
        else resolve(buf);
      };

      timer = setTimeout(() => {
        audioStream.destroy();
        finish(new Error('Tiempo de espera agotado generando audio con Edge TTS.'));
      }, TTS_FETCH_TIMEOUT_MS);

      audioStream.on('data', (chunk) => chunks.push(chunk));
      audioStream.on('end', () => finish(null, Buffer.concat(chunks)));
      audioStream.on('error', (err) => finish(err));
    });

    if (!mp3Buffer || mp3Buffer.length === 0) {
      throw new Error('Edge TTS devolvió audio vacío.');
    }
    return mp3Buffer;
  } finally {
    if (timer) clearTimeout(timer);
    try {
      tts.close();
    } catch {
      // ignore
    }
  }
}

function attachConnectionHandlers(connection, guildId) {
  if (boundConnections.has(connection)) return;
  boundConnections.add(connection);

  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    try {
      await Promise.race([
        entersState(connection, VoiceConnectionStatus.Signalling, 5_000),
        entersState(connection, VoiceConnectionStatus.Connecting, 5_000),
      ]);
    } catch {
      if (connection.state.status !== VoiceConnectionStatus.Destroyed) {
        try {
          connection.destroy();
        } catch {
          // ignore
        }
      }
    }
  });

  connection.on(VoiceConnectionStatus.Destroyed, () => {
    const state = guildStates.get(guildId);
    if (state) {
      clearIdleTimer(state);
      killActiveFfmpeg(state);
      if (state.cancelActive) state.cancelActive();
    }
  });
}

async function ensureVoiceConnection(guild, voiceChannel, { selfDeaf = true } = {}) {
  if (!voiceChannel.joinable) {
    throw new Error(`No tengo permiso para unirme al canal de voz **${voiceChannel.name}**.`);
  }
  if (!voiceChannel.speakable) {
    throw new Error(`No tengo permiso para hablar en el canal de voz **${voiceChannel.name}**.`);
  }

  let connection = getVoiceConnection(guild.id);
  const needsJoin =
    !connection ||
    connection.state.status === VoiceConnectionStatus.Destroyed ||
    connection.state.status === VoiceConnectionStatus.Disconnected ||
    connection.joinConfig.channelId !== voiceChannel.id ||
    connection.joinConfig.selfDeaf !== selfDeaf;

  if (needsJoin) {
    connection = joinVoiceChannel({
      channelId: voiceChannel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf,
      selfMute: false,
    });
    attachConnectionHandlers(connection, guild.id);
  }

  if (connection.state.status !== VoiceConnectionStatus.Ready) {
    await entersState(connection, VoiceConnectionStatus.Ready, 15_000);
  }

  return connection;
}

function playMp3Buffer(player, mp3Buffer, state) {
  return new Promise((resolve, reject) => {
    killActiveFfmpeg(state);

    const ffmpeg = spawn(
      ffmpegPath,
      [
        '-f',
        'mp3',
        '-i',
        'pipe:0',
        '-loglevel',
        'error',
        '-vn',
        '-c:a',
        'libopus',
        '-b:a',
        '64k',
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

    state.activeFfmpeg = ffmpeg;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timeout);
      player.off(AudioPlayerStatus.Idle, onIdle);
      player.off('error', onPlayerError);
      if (state.cancelActive === onCancel) {
        state.cancelActive = null;
      }
      killActiveFfmpeg(state);
    };

    const finish = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };

    const onIdle = () => finish(null);
    const onPlayerError = (err) => finish(err);
    const onCancel = () => {
      try {
        player.stop(true);
      } catch {
        // ignore
      }
      finish(null);
    };

    state.cancelActive = onCancel;

    const timeout = setTimeout(() => {
      try {
        player.stop(true);
      } catch {
        // ignore
      }
      finish(new Error('Tiempo de espera agotado reproduciendo el audio de voz.'));
    }, TTS_PLAY_TIMEOUT_MS);

    ffmpeg.stdin.on('error', () => {});
    ffmpeg.stdout.on('error', () => {});
    ffmpeg.stderr.on('data', (d) => {
      const msg = d.toString('utf8').trim();
      if (msg) console.error('[voice ffmpeg]', msg);
    });
    ffmpeg.on('error', (err) => finish(err));

    player.once(AudioPlayerStatus.Idle, onIdle);
    player.once('error', onPlayerError);

    const resource = createAudioResource(ffmpeg.stdout, {
      inputType: StreamType.OggOpus,
    });

    player.play(resource);
    ffmpeg.stdin.end(mp3Buffer);
  });
}

function sendBriefSilence(connection, player) {
  return new Promise((resolve) => {
    const stream = Readable.from([
      OPUS_SILENCE_FRAME,
      OPUS_SILENCE_FRAME,
      OPUS_SILENCE_FRAME,
    ]);
    const resource = createAudioResource(stream, { inputType: StreamType.Opus });
    const done = () => {
      clearTimeout(timer);
      player.off(AudioPlayerStatus.Idle, done);
      player.off('error', done);
      resolve();
    };
    const timer = setTimeout(done, 400);
    connection.subscribe(player);
    player.once(AudioPlayerStatus.Idle, done);
    player.once('error', done);
    player.play(resource);
  });
}

/**
 * Downsamples 48kHz 16-bit LE mono PCM to 16kHz 16-bit LE mono WAV (pure JS, ~32 KB/s).
 */
function pcm48kMonoToWav16k(pcmBuffer) {
  const totalSamples48k = Math.floor(pcmBuffer.length / 2);
  const totalSamples16k = Math.floor(totalSamples48k / 3);
  const dataByteLength = totalSamples16k * 2;
  const wav = Buffer.allocUnsafe(44 + dataByteLength);

  wav.write('RIFF', 0);
  wav.writeUInt32LE(36 + dataByteLength, 4);
  wav.write('WAVE', 8);
  wav.write('fmt ', 12);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16000, 24);
  wav.writeUInt32LE(16000 * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(dataByteLength, 40);

  let outOffset = 44;
  for (let i = 0; i < totalSamples16k; i += 1) {
    const base = i * 6;
    const s0 = pcmBuffer.readInt16LE(base);
    const s1 = pcmBuffer.readInt16LE(base + 2);
    const s2 = pcmBuffer.readInt16LE(base + 4);
    const avg = Math.round((s0 + s1 + s2) / 3);
    wav.writeInt16LE(avg, outOffset);
    outOffset += 2;
  }

  return wav;
}

function enqueueGuildTask(guildId, taskFn) {
  const state = getOrCreateState(guildId);
  state.pendingCount += 1;
  clearIdleTimer(state);

  const run = state.tail.then(taskFn, taskFn);
  state.tail = run.catch(() => {});

  return run.finally(() => {
    state.pendingCount = Math.max(0, state.pendingCount - 1);
    if (state.pendingCount === 0 && !state.listening && !hasActiveMusic(guildId)) {
      scheduleIdleDisconnect(guildId);
    }
  });
}

async function speakInVoiceChannel({ guild, member, text, voice }) {
  const voiceChannel = member?.voice?.channel;
  if (!voiceChannel) {
    return {
      error: 'Debes estar conectado a un canal de voz primero.',
    };
  }

  const chosenVoice = resolveVoice(voice);
  const cleaned = sanitizeForTts(text);
  const chunks = splitForTts(cleaned);
  if (chunks.length === 0) {
    return { error: 'No hay texto válido para pronunciar.' };
  }

  const mp3Buffers = [];
  for (const chunk of chunks) {
    mp3Buffers.push(await synthesizeEdgeTtsMp3(chunk, chosenVoice));
  }

  const state = getOrCreateState(guild.id);
  const myGeneration = state.stopGeneration;

  await enqueueGuildTask(guild.id, async () => {
    if (state.stopGeneration !== myGeneration) return;

    const musicState = pauseForSpeech(guild.id);
    try {
      const connection = await ensureVoiceConnection(guild, voiceChannel, { selfDeaf: true });
      connection.subscribe(state.player);

      for (const mp3 of mp3Buffers) {
        if (state.stopGeneration !== myGeneration) break;
        await playMp3Buffer(state.player, mp3, state);
      }
    } finally {
      if (musicState.hasQueue) {
        resumeAfterSpeech(guild.id, musicState.wasPlaying);
      }
    }
  });

  return {
    ok: true,
    voice: chosenVoice,
    voiceLabel: getVoiceLabel(chosenVoice),
    channelName: voiceChannel.name,
    spokenText: chunks.join(' '),
  };
}

async function listenAndCaptureWav({
  guild,
  member,
  maxSeconds = 15,
  silenceMs = 1500,
  waitStartMs = 10_000,
  onListeningStart,
}) {
  const voiceChannel = member?.voice?.channel;
  if (!voiceChannel) {
    return { error: 'Debes estar conectado a un canal de voz primero.' };
  }

  const state = getOrCreateState(guild.id);
  if (state.listening) {
    return { error: 'Ya estoy escuchando en este servidor. Espera a que termine.' };
  }

  const safeMaxSeconds = Math.min(25, Math.max(3, Number(maxSeconds) || 15));
  const maxPcmBytes = safeMaxSeconds * 48000 * 2;

  state.listening = true;
  clearIdleTimer(state);

  const musicState = pauseForSpeech(guild.id);
  let connection = null;

  try {
    connection = await ensureVoiceConnection(guild, voiceChannel, { selfDeaf: false });
    await sendBriefSilence(connection, state.player);

    if (typeof onListeningStart === 'function') {
      await onListeningStart(voiceChannel.name, safeMaxSeconds).catch(() => {});
    }

    const pcmBuffer = await new Promise((resolve, reject) => {
      const decoder = new OpusScript(48000, 1, OpusScript.Application.VOIP);
      const pcmChunks = [];
      let totalBytes = 0;
      let hasSpoken = false;
      let settled = false;
      let maxDurationTimer = null;

      const opusStream = connection.receiver.subscribe(member.id, {
        end: {
          behavior: EndBehaviorType.AfterSilence,
          duration: silenceMs,
        },
      });

      const cleanup = () => {
        clearTimeout(startTimer);
        if (maxDurationTimer) clearTimeout(maxDurationTimer);
        if (state.cancelActive === onCancel) {
          state.cancelActive = null;
        }
        try {
          opusStream.destroy();
        } catch {
          // ignore
        }
        try {
          decoder.delete();
        } catch {
          // ignore
        }
      };

      const finish = (err, buf) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (err) reject(err);
        else resolve(buf);
      };

      const onCancel = () => {
        finish(new Error('Escucha cancelada.'));
      };
      state.cancelActive = onCancel;

      const startTimer = setTimeout(() => {
        if (!hasSpoken) {
          finish(null, Buffer.alloc(0));
        }
      }, waitStartMs);

      opusStream.on('data', (packet) => {
        if (settled || !packet || packet.length === 0) return;
        try {
          const decoded = decoder.decode(packet);
          if (!decoded || decoded.length === 0) return;

          if (!hasSpoken) {
            hasSpoken = true;
            clearTimeout(startTimer);
            maxDurationTimer = setTimeout(() => {
              finish(null, Buffer.concat(pcmChunks));
            }, safeMaxSeconds * 1000);
          }

          const copy = Buffer.from(decoded);
          pcmChunks.push(copy);
          totalBytes += copy.length;

          if (totalBytes >= maxPcmBytes) {
            finish(null, Buffer.concat(pcmChunks));
          }
        } catch {
          // Skip malformed or DAVE transition Opus packets without crashing
        }
      });

      opusStream.once('end', () => finish(null, Buffer.concat(pcmChunks)));
      opusStream.once('close', () => finish(null, Buffer.concat(pcmChunks)));
      opusStream.once('error', (err) => finish(err));
    });

    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
      try {
        joinVoiceChannel({
          channelId: voiceChannel.id,
          guildId: guild.id,
          adapterCreator: guild.voiceAdapterCreator,
          selfDeaf: true,
          selfMute: false,
        });
      } catch {
        // ignore
      }
    }

    const durationSec = pcmBuffer.length / (48000 * 2);
    if (durationSec < 0.35) {
      if (musicState.hasQueue) {
        resumeAfterSpeech(guild.id, musicState.wasPlaying);
      }
      return {
        error: `No te escuché hablar en ${Math.round(waitStartMs / 1000)} segundos (verifica que tu micrófono no esté silenciado).`,
      };
    }

    const wavBuffer = pcm48kMonoToWav16k(pcmBuffer);
    return {
      ok: true,
      wavBuffer,
      durationSec: Number(durationSec.toFixed(1)),
      channelName: voiceChannel.name,
      restoreMusic: () => {
        if (musicState.hasQueue) {
          resumeAfterSpeech(guild.id, musicState.wasPlaying);
        }
      },
    };
  } catch (err) {
    if (connection && connection.state.status !== VoiceConnectionStatus.Destroyed) {
      try {
        joinVoiceChannel({
          channelId: voiceChannel.id,
          guildId: guild.id,
          adapterCreator: guild.voiceAdapterCreator,
          selfDeaf: true,
          selfMute: false,
        });
      } catch {
        // ignore
      }
    }
    if (musicState.hasQueue) {
      resumeAfterSpeech(guild.id, musicState.wasPlaying);
    }
    throw err;
  } finally {
    state.listening = false;
    if (state.pendingCount === 0 && !hasActiveMusic(guild.id)) {
      scheduleIdleDisconnect(guild.id);
    }
  }
}

function stopVoice(guildId) {
  const state = guildStates.get(guildId);
  const conn = getVoiceConnection(guildId);
  let didStop = false;

  if (state) {
    state.stopGeneration += 1;
    clearIdleTimer(state);
    if (state.cancelActive) {
      state.cancelActive();
      didStop = true;
    }
    killActiveFfmpeg(state);
    try {
      if (state.player.state.status !== AudioPlayerStatus.Idle) {
        state.player.stop(true);
        didStop = true;
      }
    } catch {
      // ignore
    }
  }

  if (conn && conn.state.status !== VoiceConnectionStatus.Destroyed) {
    try {
      conn.destroy();
      didStop = true;
    } catch {
      // ignore
    }
  }

  return didStop;
}

function stopAllAudio(guildId) {
  const hadMusic = hasActiveMusic(guildId);
  const musicMsg = hadMusic ? stopMusic(guildId) : null;
  const stoppedVoice = stopVoice(guildId);
  if (musicMsg) return musicMsg;
  if (stoppedVoice) return '⏹️ Voz detenida y desconectado del canal de voz.';
  return 'El bot no está reproduciendo música ni hablando en voz.';
}

function shutdownAllVoice() {
  for (const guildId of [...guildStates.keys()]) {
    stopVoice(guildId);
  }
}

module.exports = {
  VOICE_CHOICES,
  DEFAULT_TTS_VOICE,
  resolveVoice,
  getVoiceLabel,
  sanitizeForTts,
  splitForTts,
  pcm48kMonoToWav16k,
  speakInVoiceChannel,
  listenAndCaptureWav,
  stopVoice,
  stopAllAudio,
  shutdownAllVoice,
};
