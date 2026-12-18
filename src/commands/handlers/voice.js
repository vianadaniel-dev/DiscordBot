const { EmbedBuilder, MessageFlags } = require('discord.js');
const { speakInVoiceChannel, listenAndCaptureWav } = require('../../services/voice');
const { askGeminiForVoice, askGeminiFromAudio } = require('../../services/gemini');
const {
  sendChunkedReply,
  withTyping,
  getMemoryContextFromMessage,
  getMemoryContextFromInteraction,
} = require('../../utils/discord');
const { checkCooldown, formatCooldownMessage } = require('../../utils/rateLimit');
const { formatSafeError } = require('../../utils/security');

const VOICE_COOLDOWN_MS = 4_000;
const MAX_VOICE_QUESTION_LENGTH = 1000;
const VOICE_COMMANDS = new Set(['hablar', 'voz', 'escuchar']);

async function handleVoiceSlash(interaction, command) {
  const botName = interaction.client.user?.username || 'el bot';
  const remainingMs = checkCooldown(`voice:${interaction.user.id}`, VOICE_COOLDOWN_MS);
  if (remainingMs > 0) {
    await interaction.reply({
      content: formatCooldownMessage(remainingMs),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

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
        .setColor(0x5865f2)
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
      const answer = await askGeminiForVoice(question, memoryContext, { botName });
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
        .setColor(0x2ecc71)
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
          memoryContext,
          { botName }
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
          .setColor(0x9b59b6)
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
    }
  } catch (err) {
    console.error(`Error handling /${command}:`, err);
    const errText = `❌ Error de voz: ${formatSafeError(err)}`;
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(errText).catch(() => {});
    } else {
      await interaction.reply({ content: errText, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
}

async function handleVoicePrefix(message, command, args) {
  const botName = message.client.user?.username || 'el bot';
  const remainingMs = checkCooldown(`voice:${message.author.id}`, VOICE_COOLDOWN_MS);
  if (remainingMs > 0) {
    await message.reply(formatCooldownMessage(remainingMs));
    return;
  }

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
      const question = args.slice(0, MAX_VOICE_QUESTION_LENGTH);
      const answer = await withTyping(message.channel, () =>
        askGeminiForVoice(question, memoryContext, { botName })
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
          memoryContext,
          { botName }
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
          .setColor(0x9b59b6)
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
    }
  } catch (err) {
    console.error(`Error handling !${command}:`, err);
    await message
      .reply(`❌ Error de voz: ${formatSafeError(err)}`)
      .catch(() => {});
  }
}

module.exports = {
  VOICE_COMMANDS,
  handleVoiceSlash,
  handleVoicePrefix,
};
