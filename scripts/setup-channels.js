const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });
const {
  Client,
  GatewayIntentBits,
  ChannelType,
  Events,
  PermissionFlagsBits,
  Routes,
} = require('discord.js');

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

const parseIdSet = (raw) =>
  new Set(
    (raw || '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
  );

const moderatorUserIds = parseIdSet(process.env.MODERATOR_USER_IDS);
const vipUserIds = parseIdSet(process.env.VIP_USER_IDS);

if (!token || !guildId) {
  console.error('Missing DISCORD_TOKEN or DISCORD_GUILD_ID in .env');
  process.exit(1);
}

/**
 * Converts ASCII A-Z / a-z to Unicode Mathematical Italic characters.
 * Note: lowercase 'h' maps to U+210E (PLANCK CONSTANT), the reserved slot in that block.
 */
function toMathItalic(text) {
  let result = '';
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code >= 65 && code <= 90) {
      result += String.fromCodePoint(0x1D434 + (code - 65));
    } else if (ch === 'h') {
      result += '\u210E';
    } else if (code >= 97 && code <= 122) {
      result += String.fromCodePoint(0x1D44E + (code - 97));
    } else {
      result += ch;
    }
  }
  return result;
}

function normalizeName(value) {
  return (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function normalizeRoleName(value) {
  return normalizeName(value)
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const ROLE_DEFS = [
  {
    key: 'moderator',
    emoji: '🛡️',
    name: '🛡️ Moderator',
    color: 0x3498DB, // Blue
    hoist: true,
    mentionable: true,
    permissions: [
      PermissionFlagsBits.ViewChannel,
      PermissionFlagsBits.SendMessages,
      PermissionFlagsBits.ReadMessageHistory,
      PermissionFlagsBits.ManageMessages,
    ],
  },
  {
    key: 'vip',
    emoji: '👑',
    name: '👑 VIP',
    color: 0xF1C40F, // Gold
    hoist: true,
    mentionable: true,
    permissions: [],
  },
  {
    key: 'member',
    emoji: '👤',
    name: '👤 Member',
    color: 0x2ECC71, // Emerald Green
    hoist: true,
    mentionable: false,
    permissions: [],
  },
];

const READ_ONLY_CHANNEL_NAMES = new Set([
  toMathItalic('rules'),
  toMathItalic('announcements'),
  'rules',
  'announcements',
]);

// Customize categories and channels to fit your Discord server
const STRUCTURE = [
  {
    name: `📌 ${toMathItalic('INFO')}`,
    channels: [
      { name: toMathItalic('rules'), type: ChannelType.GuildText },
      { name: toMathItalic('announcements'), type: ChannelType.GuildText },
    ],
  },
  {
    name: `💬 ${toMathItalic('GENERAL')}`,
    channels: [
      { name: toMathItalic('chat'), type: ChannelType.GuildText },
      { name: toMathItalic('media'), type: ChannelType.GuildText },
      { name: 'bot-chat', type: ChannelType.GuildText },
    ],
  },
  {
    name: `🔊 ${toMathItalic('VOICE')}`,
    channels: [
      { name: toMathItalic('General'), type: ChannelType.GuildVoice },
    ],
  },
];

async function ensureRoles(guild) {
  const existingRoles = [...(await guild.roles.fetch()).values()];
  const supportsRoleIcons = guild.features.includes('ROLE_ICONS');
  const createdOrFound = {};

  for (const def of ROLE_DEFS) {
    let role = existingRoles.find(
      (r) => normalizeRoleName(r.name) === normalizeRoleName(def.name)
    );

    const rolePayload = {
      name: def.name,
      colors: { primaryColor: def.color },
      hoist: def.hoist,
      mentionable: def.mentionable,
      permissions: def.permissions,
      ...(supportsRoleIcons && def.emoji ? { unicodeEmoji: def.emoji } : {}),
    };

    if (role) {
      role = await role.edit(rolePayload);
      console.log(`[updated] Role: ${role.name} (${role.id}) color: ${role.hexColor}`);
    } else {
      role = await guild.roles.create(rolePayload);
      console.log(`[created] Role: ${role.name} (${role.id}) color: ${role.hexColor}`);
    }

    createdOrFound[def.key] = role;
  }

  return createdOrFound;
}

async function ensureStructure(guild) {
  const existingChannels = [...(await guild.channels.fetch()).values()].filter(Boolean);
  const managedCategories = [];

  for (const categoryDef of STRUCTURE) {
    let category = existingChannels.find(
      (ch) => ch.type === ChannelType.GuildCategory && ch.name === categoryDef.name
    );

    if (category) {
      console.log(`[skip] Category already exists: ${category.name} (${category.id})`);
    } else {
      category = await guild.channels.create({
        name: categoryDef.name,
        type: ChannelType.GuildCategory,
      });
      existingChannels.push(category);
      console.log(`[created] Category: ${category.name} (${category.id})`);
    }
    managedCategories.push(category);

    for (const channelDef of categoryDef.channels) {
      const existingChannel = existingChannels.find((ch) =>
        channelDef.id
          ? ch.id === channelDef.id
          : ch.parentId === category.id &&
            ch.type === channelDef.type &&
            ch.name === channelDef.name
      );

      if (existingChannel) {
        let changed = false;

        if (existingChannel.parentId !== category.id) {
          await existingChannel.setParent(category.id, { lockPermissions: false });
          console.log(
            `  [moved] Channel: ${existingChannel.name} (${existingChannel.id}) -> ${category.name}`
          );
          changed = true;
        }

        if (!channelDef.preserveName && existingChannel.name !== channelDef.name) {
          const previousName = existingChannel.name;
          await existingChannel.setName(channelDef.name);
          console.log(
            `  [renamed] Channel: ${previousName} -> ${channelDef.name} (${existingChannel.id})`
          );
          changed = true;
        }

        if (!changed) {
          console.log(
            `  [skip] Channel already exists: ${existingChannel.name} (${existingChannel.id})`
          );
        }
        continue;
      }

      const created = await guild.channels.create({
        name: channelDef.name,
        type: channelDef.type,
        parent: category.id,
      });
      existingChannels.push(created);
      console.log(`  [created] Channel: ${created.name} (${created.id})`);
    }
  }

  // Keep managed categories ordered as defined in STRUCTURE, after any unmanaged categories
  const managedIds = new Set(managedCategories.map((c) => c.id));
  const unmanagedCategories = existingChannels
    .filter((ch) => ch.type === ChannelType.GuildCategory && !managedIds.has(ch.id))
    .sort((a, b) => a.rawPosition - b.rawPosition || a.id.localeCompare(b.id));

  const categoryPositions = [...unmanagedCategories, ...managedCategories].map((cat, idx) => ({
    channel: cat.id,
    position: idx,
  }));
  await guild.channels.setPositions(categoryPositions);

  return [...(await guild.channels.fetch()).values()].filter(Boolean);
}

async function applyChannelPermissions(guild, channels, roles) {
  const everyoneId = guild.roles.everyone.id;
  const { moderator, vip, member } = roles;

  for (const channel of channels) {
    const isReadOnly =
      channel.type !== ChannelType.GuildCategory &&
      READ_ONLY_CHANNEL_NAMES.has(channel.name);

    const nonModBase = {
      ManageMessages: false,
      ...(isReadOnly
        ? {
            SendMessages: false,
            SendMessagesInThreads: false,
            CreatePublicThreads: false,
            CreatePrivateThreads: false,
          }
        : {}),
    };

    await channel.permissionOverwrites.edit(everyoneId, {
      ...nonModBase,
      ...(isReadOnly
        ? {
            ViewChannel: true,
            ReadMessageHistory: true,
          }
        : {}),
    });

    await channel.permissionOverwrites.edit(member.id, nonModBase);
    await channel.permissionOverwrites.edit(vip.id, nonModBase);

    await channel.permissionOverwrites.edit(moderator.id, {
      ManageMessages: true,
      ...(isReadOnly
        ? {
            ViewChannel: true,
            SendMessages: true,
            ReadMessageHistory: true,
          }
        : {}),
    });

    // Ensure any pre-existing non-Moderator role overwrites cannot manage messages
    for (const overwrite of channel.permissionOverwrites.cache.values()) {
      if (
        overwrite.type === 0 &&
        overwrite.id !== everyoneId &&
        overwrite.id !== moderator.id &&
        overwrite.id !== vip.id &&
        overwrite.id !== member.id &&
        overwrite.allow.has(PermissionFlagsBits.ManageMessages)
      ) {
        await channel.permissionOverwrites.edit(overwrite.id, {
          ManageMessages: false,
        });
      }
    }

    console.log(
      `[perms] ${channel.name} (${channel.id}): only Moderator can ManageMessages${
        isReadOnly ? '; read-only for @everyone/Member/VIP' : ''
      }`
    );
  }
}

async function assignMemberRoles(client, guild, roles) {
  let rawMembers;
  try {
    rawMembers = await client.rest.get(Routes.guildMembers(guild.id), {
      query: new URLSearchParams({ limit: '1000' }),
    });
  } catch (err) {
    if (err?.code === 50001 || err?.status === 403) {
      console.warn(
        '[warn] Cannot list server members (Discord returned 403 Missing Access). ' +
          'Enable "Server Members Intent" in the Discord Developer Portal if you want automatic role assignment.'
      );
      return;
    }
    throw err;
  }

  for (const m of rawMembers) {
    if (m.user.bot) continue;

    let targetRole = roles.member;
    if (moderatorUserIds.has(m.user.id)) {
      targetRole = roles.moderator;
    } else if (vipUserIds.has(m.user.id)) {
      targetRole = roles.vip;
    }

    const displayName = m.nick || m.user.global_name || m.user.username;
    if (m.roles.includes(targetRole.id)) {
      console.log(`[skip] ${displayName} (${m.user.id}) already has ${targetRole.name}`);
      continue;
    }

    await client.rest.put(Routes.guildMemberRole(guild.id, m.user.id, targetRole.id));
    console.log(`[assigned] ${displayName} (${m.user.id}) -> ${targetRole.name}`);
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, async () => {
  try {
    const guild = await client.guilds.fetch(guildId);
    console.log(`Connected to ${guild.name} (${guild.id})`);
    console.log('');

    const roles = await ensureRoles(guild);
    console.log('');

    const allChannels = await ensureStructure(guild);
    console.log('');

    await applyChannelPermissions(guild, allChannels, roles);
    console.log('');

    await assignMemberRoles(client, guild, roles);
  } catch (err) {
    console.error('Error setting up server:', err);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
});

client.login(token).catch((err) => {
  console.error('Failed to login:', err.message);
  process.exit(1);
});
