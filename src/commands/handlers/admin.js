const { EmbedBuilder, MessageFlags } = require('discord.js');
const config = require('../../config/env');
const { updateBotBio } = require('../../services/botProfile');
const { extractSnowflake } = require('../../utils/discord');
const { formatSafeError } = require('../../utils/security');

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

function adminHelpText() {
  return [
    '**Admin Commands** (restricted to `ALLOWED_USER_IDS`):',
    '• `!admin` / `!admin help` — Show this command list',
    '• `!purge <1-100>` (alias `!clear`) — Bulk-delete recent messages in this channel',
    '• `!timeout <@user|userId> <minutes> [reason]` — Timeout a member (1–40320 min)',
    '• `!untimeout <@user|userId> [reason]` — Remove a member timeout',
    '• `!lock` / `!unlock` — Deny or reset `SendMessages` for `@everyone` in this channel',
    '• `!announce [#channel] <message>` — Post an announcement embed',
    "• `!setbio <description>` — Update the bot's Discord About Me bio (max 400 chars)",
  ].join('\n');
}

async function handleAdminSlash(interaction, command) {
  if (!config.isAuthorizedAdmin(interaction.user.id)) {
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
      if (!member.moderatable) {
        await interaction.editReply(
          `⚠️ No tengo jerarquía o permisos suficientes para silenciar a **${member.user.tag}**.`
        );
        return;
      }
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
      if (!member.moderatable) {
        await interaction.editReply(
          `⚠️ No tengo jerarquía o permisos suficientes para quitar el silencio a **${member.user.tag}**.`
        );
        return;
      }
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
        .setColor(0x3498db)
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
      const result = await updateBotBio(interaction.client, rawDescription);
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
    const errText = `Admin command failed: ${formatSafeError(err)}`;
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(errText).catch(() => {});
    } else {
      await interaction
        .reply({ content: errText, flags: MessageFlags.Ephemeral })
        .catch(() => {});
    }
  }
}

async function executeAdminPrefix(message, command, rawArgs) {
  const parts = rawArgs.split(/\s+/).filter(Boolean);

  if (command === 'admin') {
    const sub = parts[0]?.toLowerCase();
    if (!sub || sub === 'help') {
      await message.reply(adminHelpText());
      return;
    }
    const subArgs = rawArgs.slice(parts[0].length).trim();
    if (ADMIN_COMMANDS.has(sub) && sub !== 'admin') {
      await executeAdminPrefix(message, sub, subArgs);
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
    if (!member.moderatable) {
      await message.reply(
        `⚠️ No tengo jerarquía o permisos suficientes para silenciar a **${member.user.tag}**.`
      );
      return;
    }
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
    if (!member.moderatable) {
      await message.reply(
        `⚠️ No tengo jerarquía o permisos suficientes para quitar el silencio a **${member.user.tag}**.`
      );
      return;
    }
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
      .setColor(0x3498db)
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
    const result = await updateBotBio(message.client, rawArgs);
    if (result.error) {
      await message.reply(`⚠️ ${result.error}`);
      return;
    }
    await message.reply(
      `✅ Bio del bot actualizada (${result.description.length}/400 caracteres):\n>>> ${result.description}`
    );
  }
}

async function handleAdminPrefix(message, command, rawArgs) {
  if (!config.isAuthorizedAdmin(message.author.id)) {
    await message.reply('You are not authorized to run admin commands.');
    return;
  }
  try {
    await executeAdminPrefix(message, command, rawArgs);
  } catch (err) {
    console.error(`Error handling !${command}:`, err);
    await message
      .reply(`Admin command failed: ${formatSafeError(err)}`)
      .catch(() => {});
  }
}

module.exports = {
  ADMIN_COMMANDS,
  adminHelpText,
  handleAdminSlash,
  handleAdminPrefix,
};
