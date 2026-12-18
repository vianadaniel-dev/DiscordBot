const { MessageFlags } = require('discord.js');
const { measureTcpLatency, buildLatencyEmbed } = require('../../utils/latency');
const { checkCooldown, formatCooldownMessage } = require('../../utils/rateLimit');
const { formatSafeError } = require('../../utils/security');

const PIN_COOLDOWN_MS = 5_000;
const UTILITY_SLASH_COMMANDS = new Set(['pin']);
const UTILITY_PREFIX_COMMANDS = new Set(['pin', 'ping']);

async function handleUtilitySlash(interaction, command) {
  if (command !== 'pin') return;

  const remainingMs = checkCooldown(`pin:${interaction.user.id}`, PIN_COOLDOWN_MS);
  if (remainingMs > 0) {
    await interaction.reply({
      content: formatCooldownMessage(remainingMs),
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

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
      wsLatency: Math.round(interaction.client.ws.ping),
      cloudflareLatency,
      googleLatency,
    });

    await interaction.editReply({ embeds: [embed] });
  } catch (err) {
    console.error('Error handling /pin:', err);
    const errText = `❌ Error al medir la latencia: ${formatSafeError(err)}`;
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(errText).catch(() => {});
    } else {
      await interaction.reply({ content: errText, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
}

async function handleUtilityPrefix(message, command) {
  if (!UTILITY_PREFIX_COMMANDS.has(command)) return;

  const remainingMs = checkCooldown(`pin:${message.author.id}`, PIN_COOLDOWN_MS);
  if (remainingMs > 0) {
    await message.reply(formatCooldownMessage(remainingMs));
    return;
  }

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
      wsLatency: Math.round(message.client.ws.ping),
      cloudflareLatency,
      googleLatency,
    });

    await sent.edit({ content: '', embeds: [embed] });
  } catch (err) {
    console.error(`Error handling !${command}:`, err);
    await message
      .reply(`❌ Error al medir la latencia: ${formatSafeError(err)}`)
      .catch(() => {});
  }
}

module.exports = {
  UTILITY_SLASH_COMMANDS,
  UTILITY_PREFIX_COMMANDS,
  handleUtilitySlash,
  handleUtilityPrefix,
};
