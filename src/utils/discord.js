const config = require('../config/env');

const DISCORD_MAX_LENGTH = config.discord.maxMessageLength;

/**
 * Splits long text into chunks safely under Discord's 2,000-character limit.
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

const SAFE_ALLOWED_MENTIONS = { parse: [] };

async function sendChunkedReply(message, text) {
  const chunks = splitMessage(text);
  await message.reply({ content: chunks[0], allowedMentions: SAFE_ALLOWED_MENTIONS });
  for (let i = 1; i < chunks.length; i += 1) {
    await message.channel.send({ content: chunks[i], allowedMentions: SAFE_ALLOWED_MENTIONS });
  }
}

async function sendChunkedInteractionReply(interaction, text) {
  const chunks = splitMessage(text);
  await interaction.editReply({ content: chunks[0], allowedMentions: SAFE_ALLOWED_MENTIONS });
  for (let i = 1; i < chunks.length; i += 1) {
    await interaction.followUp({ content: chunks[i], allowedMentions: SAFE_ALLOWED_MENTIONS });
  }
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

function extractSnowflake(token) {
  const match = token?.match(/^(?:<[@#]!?)?(\d{17,20})>?$/);
  return match ? match[1] : null;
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

module.exports = {
  splitMessage,
  sendChunkedReply,
  sendChunkedInteractionReply,
  withTyping,
  extractSnowflake,
  getMemoryContextFromMessage,
  getMemoryContextFromInteraction,
};
