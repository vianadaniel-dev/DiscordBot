const { EmbedBuilder, MessageFlags } = require('discord.js');
const { measureTcpLatency, buildLatencyEmbed } = require('../../utils/latency');
const { checkCooldown, formatCooldownMessage } = require('../../utils/rateLimit');
const { formatSafeError } = require('../../utils/security');

const PIN_COOLDOWN_MS = 5_000;
const UTILITY_SLASH_COMMANDS = new Set(['pin', 'commands']);
const UTILITY_PREFIX_COMMANDS = new Set(['pin', 'ping', 'commands', 'comandos', 'help', 'ayuda']);
const COMMANDS_PREFIX_ALIASES = new Set(['commands', 'comandos', 'help', 'ayuda']);

function buildCommandsEmbed(botName = 'el bot') {
  return new EmbedBuilder()
    .setColor(0x5865f2)
    .setTitle(`📋 Comandos disponibles de ${botName}`)
    .setDescription('Todos los comandos funcionan con slash (`/`) y con prefijo (`!`).')
    .addFields(
      {
        name: '🧠 IA y Memoria',
        value: [
          '`/ask <pregunta>` (`!ask`) — Conversa con Gemini (con memoria persistente)',
          '`/memoria` (`!memoria`) — Ver el estado de tu historial guardado',
          '`/olvidar` (`!olvidar`, `!reset`) — Borrar tu historial de conversación',
        ].join('\n'),
      },
      {
        name: '🎙️ Voz Interactiva',
        value: [
          '`/hablar <texto> [voz]` (`!hablar`) — Lee texto en voz alta en tu canal de voz',
          '`/voz <pregunta> [voz]` (`!voz`) — Pregunta a Gemini y responde hablando',
          '`/escuchar [segundos] [voz]` (`!escuchar`) — Escucha tu micrófono y responde hablando',
        ].join('\n'),
      },
      {
        name: '🎵 Música (YouTube)',
        value: [
          '`/play <cancion>` (`!play`) — Reproduce o agrega una canción a la cola',
          '`/pause` (`!pause`) • `/resume` (`!resume`) • `/skip` (`!skip`) — Controles',
          '`/queue` (`!queue`) — Ver la cola actual',
          '`/stop` (`!stop`) — Detiene música/voz y desconecta del canal',
        ].join('\n'),
      },
      {
        name: '🛠️ Utilidades',
        value: [
          '`/commands` (`!commands`, `!comandos`, `!help`) — Muestra esta lista de comandos',
          '`/pin` (`!pin`, `!ping`) — Mide latencia de red y Discord',
        ].join('\n'),
      },
      {
        name: '🛡️ Administración y CLI *(solo admins)*',
        value: [
          '`/agy <tarea>` (`!agy`) — Enviar tarea a Antigravity CLI',
          '`/announce` (`!announce`) — Publicar anuncio en embed',
          '`/purge <1-100>` (`!purge`, `!clear`) — Borrar mensajes del canal',
          '`/timeout` • `/untimeout` — Silenciar o quitar silencio temporal',
          '`/lock` • `/unlock` — Bloquear o desbloquear canal para `@everyone`',
          '`/setbio <texto>` (`!setbio`) — Actualizar bio del bot en Discord',
          '`/admin` (`!admin`) — Ayuda detallada de administración',
        ].join('\n'),
      }
    )
    .setFooter({ text: 'Usa /commands o !commands cuando necesites consultar esta lista.' })
    .setTimestamp();
}

async function handleUtilitySlash(interaction, command) {
  if (command === 'commands') {
    const botName = interaction.client.user?.username || 'el bot';
    await interaction.reply({ embeds: [buildCommandsEmbed(botName)] });
    return;
  }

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

  if (COMMANDS_PREFIX_ALIASES.has(command)) {
    const botName = message.client.user?.username || 'el bot';
    await message.reply({ embeds: [buildCommandsEmbed(botName)] });
    return;
  }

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
