const { MessageFlags } = require('discord.js');
const { getVoiceConnection } = require('@discordjs/voice');
const config = require('../../config/env');
const {
  enqueueAndPlay,
  pauseMusic,
  resumeMusic,
  skipMusic,
  buildNowPlayingEmbed,
  buildQueueEmbed,
} = require('../../services/music');
const { stopAllAudio } = require('../../services/voice');
const { withTyping } = require('../../utils/discord');
const { formatSafeError } = require('../../utils/security');

const MUSIC_COMMANDS = new Set(['play', 'pause', 'resume', 'skip', 'stop', 'queue']);

function canControlActiveVoice(guildId, member, userId) {
  if (config.isAuthorizedAdmin(userId)) return { ok: true };
  const conn = getVoiceConnection(guildId);
  const botChannelId = conn?.joinConfig?.channelId;
  if (!botChannelId) return { ok: true };
  const memberChannelId = member?.voice?.channelId;
  if (memberChannelId !== botChannelId) {
    return {
      ok: false,
      error: '⚠️ Debes estar en el mismo canal de voz que el bot para controlar el audio.',
    };
  }
  return { ok: true };
}

async function handleMusicSlash(interaction, command) {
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

    if (command === 'pause' || command === 'resume' || command === 'skip' || command === 'stop') {
      const access = canControlActiveVoice(
        interaction.guildId,
        interaction.member,
        interaction.user.id
      );
      if (!access.ok) {
        await interaction.reply({ content: access.error, flags: MessageFlags.Ephemeral });
        return;
      }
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
    }
  } catch (err) {
    console.error(`Error handling /${command}:`, err);
    const errText = `❌ Error de música: ${formatSafeError(err)}`;
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(errText).catch(() => {});
    } else {
      await interaction.reply({ content: errText, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
}

async function handleMusicPrefix(message, command, args) {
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

    if (command === 'pause' || command === 'resume' || command === 'skip' || command === 'stop') {
      const access = canControlActiveVoice(message.guildId, message.member, message.author.id);
      if (!access.ok) {
        await message.reply(access.error);
        return;
      }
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
    }
  } catch (err) {
    console.error(`Error handling !${command}:`, err);
    await message
      .reply(`❌ Error de música: ${formatSafeError(err)}`)
      .catch(() => {});
  }
}

module.exports = {
  MUSIC_COMMANDS,
  handleMusicSlash,
  handleMusicPrefix,
};
