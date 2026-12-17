const config = require('../config/env');
const { AI_SLASH_COMMANDS, AI_PREFIX_COMMANDS, handleAiSlash, handleAiPrefix } = require('./handlers/ai');
const { MUSIC_COMMANDS, handleMusicSlash, handleMusicPrefix } = require('./handlers/music');
const { VOICE_COMMANDS, handleVoiceSlash, handleVoicePrefix } = require('./handlers/voice');
const { ADMIN_COMMANDS, handleAdminSlash, handleAdminPrefix } = require('./handlers/admin');
const {
  UTILITY_SLASH_COMMANDS,
  UTILITY_PREFIX_COMMANDS,
  handleUtilitySlash,
  handleUtilityPrefix,
} = require('./handlers/utility');

async function handleSlashCommand(interaction) {
  if (!interaction.isChatInputCommand() || !interaction.inGuild()) return;
  if (config.discord.guildId && interaction.guildId !== config.discord.guildId) return;

  const command = interaction.commandName;

  if (UTILITY_SLASH_COMMANDS.has(command)) {
    await handleUtilitySlash(interaction, command);
    return;
  }
  if (AI_SLASH_COMMANDS.has(command)) {
    await handleAiSlash(interaction, command);
    return;
  }
  if (MUSIC_COMMANDS.has(command)) {
    await handleMusicSlash(interaction, command);
    return;
  }
  if (VOICE_COMMANDS.has(command)) {
    await handleVoiceSlash(interaction, command);
    return;
  }
  if (ADMIN_COMMANDS.has(command)) {
    await handleAdminSlash(interaction, command);
  }
}

async function handlePrefixMessage(message) {
  if (message.author.bot || !message.inGuild()) return;
  if (config.discord.guildId && message.guildId !== config.discord.guildId) return;

  const trimmed = message.content.trim();
  const cmdMatch = trimmed.match(/^!([a-z]+)(?:\s+([\s\S]+))?$/i);
  if (!cmdMatch) return;

  const command = cmdMatch[1].toLowerCase();
  const args = cmdMatch[2]?.trim() || '';

  if (UTILITY_PREFIX_COMMANDS.has(command)) {
    await handleUtilityPrefix(message, command);
    return;
  }
  if (AI_PREFIX_COMMANDS.has(command)) {
    await handleAiPrefix(message, command, args);
    return;
  }
  if (MUSIC_COMMANDS.has(command)) {
    await handleMusicPrefix(message, command, args);
    return;
  }
  if (VOICE_COMMANDS.has(command)) {
    await handleVoicePrefix(message, command, args);
    return;
  }
  if (ADMIN_COMMANDS.has(command)) {
    await handleAdminPrefix(message, command, args);
  }
}

module.exports = {
  handleSlashCommand,
  handlePrefixMessage,
};
