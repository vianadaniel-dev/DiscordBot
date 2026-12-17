const fs = require('node:fs');
const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });
const {
  Client,
  GatewayIntentBits,
  ChannelType,
  OverwriteType,
  Events,
} = require('discord.js');

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !guildId) {
  console.error('Missing DISCORD_TOKEN or DISCORD_GUILD_ID in .env');
  process.exit(1);
}

const channelTypeNames = Object.fromEntries(
  Object.entries(ChannelType)
    .filter(([, value]) => typeof value === 'number')
    .map(([name, value]) => [value, name])
);

const overwriteTypeNames = Object.fromEntries(
  Object.entries(OverwriteType)
    .filter(([, value]) => typeof value === 'number')
    .map(([name, value]) => [value, name])
);

function serializeOverwrites(channel, rolesById) {
  return [...channel.permissionOverwrites.cache.values()]
    .sort((a, b) => a.type - b.type || a.id.localeCompare(b.id))
    .map((ow) => ({
      id: ow.id,
      type: ow.type,
      typeName: overwriteTypeNames[ow.type] ?? `Unknown(${ow.type})`,
      targetName: ow.type === OverwriteType.Role ? rolesById.get(ow.id)?.name ?? null : null,
      allowBitfield: ow.allow.bitfield.toString(),
      denyBitfield: ow.deny.bitfield.toString(),
      allow: ow.allow.toArray(),
      deny: ow.deny.toArray(),
    }));
}

function serializeChannel(channel, rolesById) {
  const base = {
    id: channel.id,
    name: channel.name,
    type: channel.type,
    typeName: channelTypeNames[channel.type] ?? `Unknown(${channel.type})`,
    position: channel.rawPosition,
    parentId: channel.parentId ?? null,
    permissionOverwrites: serializeOverwrites(channel, rolesById),
  };

  if ('topic' in channel && channel.topic !== undefined) base.topic = channel.topic;
  if ('nsfw' in channel && channel.nsfw !== undefined) base.nsfw = channel.nsfw;
  if ('rateLimitPerUser' in channel && channel.rateLimitPerUser !== undefined) {
    base.rateLimitPerUser = channel.rateLimitPerUser;
  }
  if ('bitrate' in channel && channel.bitrate !== undefined) base.bitrate = channel.bitrate;
  if ('userLimit' in channel && channel.userLimit !== undefined) base.userLimit = channel.userLimit;
  if ('rtcRegion' in channel && channel.rtcRegion !== undefined) base.rtcRegion = channel.rtcRegion;
  if ('defaultAutoArchiveDuration' in channel && channel.defaultAutoArchiveDuration !== undefined) {
    base.defaultAutoArchiveDuration = channel.defaultAutoArchiveDuration;
  }

  return base;
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, async () => {
  try {
    const guild = await client.guilds.fetch(guildId);
    const [channels, roles, autoModRules] = await Promise.all([
      guild.channels.fetch(),
      guild.roles.fetch(),
      guild.autoModerationRules.fetch().catch(() => null),
    ]);

    const rolesById = new Map(roles.entries());
    const serializedRoles = [...roles.values()]
      .sort((a, b) => b.position - a.position || a.id.localeCompare(b.id))
      .map((role) => ({
        id: role.id,
        name: role.name,
        position: role.position,
        color: role.hexColor,
        rawColor: role.color,
        hoist: role.hoist,
        mentionable: role.mentionable,
        managed: role.managed,
        unicodeEmoji: role.unicodeEmoji ?? null,
        permissionsBitfield: role.permissions.bitfield.toString(),
        permissions: role.permissions.toArray(),
      }));

    const allChannels = [...channels.values()].filter(Boolean);
    const categories = allChannels
      .filter((ch) => ch.type === ChannelType.GuildCategory)
      .sort((a, b) => a.rawPosition - b.rawPosition || a.id.localeCompare(b.id));

    const nonCategoryChannels = allChannels
      .filter((ch) => ch.type !== ChannelType.GuildCategory)
      .sort((a, b) => a.rawPosition - b.rawPosition || a.id.localeCompare(b.id));

    const serializedCategories = categories.map((category) => ({
      ...serializeChannel(category, rolesById),
      channels: nonCategoryChannels
        .filter((ch) => ch.parentId === category.id)
        .map((ch) => serializeChannel(ch, rolesById)),
    }));

    const uncategorizedChannels = nonCategoryChannels
      .filter((ch) => !ch.parentId)
      .map((ch) => serializeChannel(ch, rolesById));

    const serializedAutoModRules = autoModRules
      ? [...autoModRules.values()].map((rule) => ({
          id: rule.id,
          name: rule.name,
          enabled: rule.enabled,
          eventType: rule.eventType,
          triggerType: rule.triggerType,
          triggerMetadata: rule.triggerMetadata,
          actions: rule.actions,
          exemptRoles: [...rule.exemptRoles.keys()],
          exemptChannels: [...rule.exemptChannels.keys()],
        }))
      : [];

    const backup = {
      exportedAt: new Date().toISOString(),
      guild: {
        id: guild.id,
        name: guild.name,
        description: guild.description ?? null,
        ownerId: guild.ownerId,
        preferredLocale: guild.preferredLocale,
        verificationLevel: guild.verificationLevel,
        explicitContentFilter: guild.explicitContentFilter,
        defaultMessageNotifications: guild.defaultMessageNotifications,
        afkChannelId: guild.afkChannelId ?? null,
        afkTimeout: guild.afkTimeout,
        systemChannelId: guild.systemChannelId ?? null,
        rulesChannelId: guild.rulesChannelId ?? null,
        publicUpdatesChannelId: guild.publicUpdatesChannelId ?? null,
      },
      roles: serializedRoles,
      categories: serializedCategories,
      uncategorizedChannels,
      autoModerationRules: serializedAutoModRules,
    };

    const outputPath = path.resolve(__dirname, '..', 'server-backup.json');
    fs.writeFileSync(outputPath, `${JSON.stringify(backup, null, 2)}\n`, 'utf8');

    console.log(`[exported] ${outputPath}`);
    console.log(
      `Summary: ${serializedRoles.length} roles, ${serializedCategories.length} categories, ${nonCategoryChannels.length} channels (${uncategorizedChannels.length} uncategorized), ${serializedAutoModRules.length} AutoMod rules`
    );
  } catch (err) {
    console.error('Error exporting server backup:', err);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
});

client.login(token).catch((err) => {
  console.error('Failed to login:', err.message);
  process.exit(1);
});
