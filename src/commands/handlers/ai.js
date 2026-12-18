const { MessageFlags } = require('discord.js');
const config = require('../../config/env');
const { askGeminiText } = require('../../services/gemini');
const { runAgy } = require('../../services/agy');
const {
  MEMORY_SCOPE,
  clearHistory,
  getMemoryStats,
  formatMemoryStatusText,
} = require('../../services/memory');
const {
  sendChunkedReply,
  sendChunkedInteractionReply,
  withTyping,
  getMemoryContextFromMessage,
  getMemoryContextFromInteraction,
} = require('../../utils/discord');
const { checkCooldown, formatCooldownMessage } = require('../../utils/rateLimit');
const { formatSafeError } = require('../../utils/security');

const AI_COOLDOWN_MS = 3_000;
const MAX_ASK_LENGTH = 2000;
const AI_SLASH_COMMANDS = new Set(['ask', 'olvidar', 'memoria', 'agy']);
const AI_PREFIX_COMMANDS = new Set(['ask', 'olvidar', 'reset', 'memoria', 'agy']);

async function handleAiSlash(interaction, command) {
  const botName = interaction.client.user?.username || 'el bot';

  if (command === 'ask') {
    if (!config.isAllowedBotChannel(interaction.channel)) {
      await interaction.reply({
        content: `Usa \`/ask\` en un canal permitido del bot (${config.formatBotChannelsHint()}).`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const remainingMs = checkCooldown(`ask:${interaction.user.id}`, AI_COOLDOWN_MS);
    if (remainingMs > 0) {
      await interaction.reply({
        content: formatCooldownMessage(remainingMs),
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const question = interaction.options.getString('pregunta', true).trim().slice(0, MAX_ASK_LENGTH);
    const memoryContext = getMemoryContextFromInteraction(interaction);
    await interaction.deferReply();
    try {
      const answer =
        (await askGeminiText(question, memoryContext, { botName })) ||
        'Gemini returned an empty response.';
      await sendChunkedInteractionReply(interaction, answer);
    } catch (err) {
      console.error('Error handling /ask command:', err);
      await interaction.editReply(`Error calling Gemini: ${formatSafeError(err)}`).catch(() => {});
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
    if (!config.isAllowedBotChannel(interaction.channel)) {
      await interaction.reply({
        content: `Usa \`/agy\` en un canal permitido del bot (${config.formatBotChannelsHint()}).`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    if (!config.isAuthorizedAdmin(interaction.user.id)) {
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
        .editReply(`Error running \`agy\`: ${formatSafeError(err)}`)
        .catch(() => {});
    }
  }
}

async function handleAiPrefix(message, command, args) {
  const inBotChannel = config.isAllowedBotChannel(message.channel);
  const botName = message.client.user?.username || 'el bot';

  if (command === 'ask') {
    if (!inBotChannel) return;
    if (!args) {
      await message.reply('Usage: `!ask <question>`');
      return;
    }
    const remainingMs = checkCooldown(`ask:${message.author.id}`, AI_COOLDOWN_MS);
    if (remainingMs > 0) {
      await message.reply(formatCooldownMessage(remainingMs));
      return;
    }
    try {
      const memoryContext = getMemoryContextFromMessage(message);
      const question = args.slice(0, MAX_ASK_LENGTH);
      const answer = await withTyping(message.channel, () =>
        askGeminiText(question, memoryContext, { botName })
      );
      await sendChunkedReply(message, answer || 'Gemini returned an empty response.');
    } catch (err) {
      console.error('Error handling !ask command:', err);
      await message.reply(`Error calling Gemini: ${formatSafeError(err)}`).catch(() => {});
    }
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
    if (!config.isAuthorizedAdmin(message.author.id)) {
      await message.reply('You are not authorized to use `!agy`.');
      return;
    }
    if (!args) {
      await message.reply('Usage: `!agy <prompt>`');
      return;
    }
    try {
      const output = await withTyping(message.channel, () => runAgy(args));
      await sendChunkedReply(message, output || '(agy returned no output)');
    } catch (err) {
      console.error('Error running agy:', err);
      await message
        .reply(`Error running \`agy\`: ${formatSafeError(err)}`)
        .catch(() => {});
    }
  }
}

module.exports = {
  AI_SLASH_COMMANDS,
  AI_PREFIX_COMMANDS,
  handleAiSlash,
  handleAiPrefix,
};
