const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });
const { Client, GatewayIntentBits, ChannelType, Events } = require('discord.js');

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !guildId) {
  console.error('Missing DISCORD_TOKEN or DISCORD_GUILD_ID in .env');
  process.exit(1);
}

const channelTypeLabels = Object.fromEntries(
  Object.entries(ChannelType)
    .filter(([, value]) => typeof value === 'number')
    .map(([name, value]) => [value, name])
);

function formatChannelType(type) {
  return channelTypeLabels[type] ?? `Unknown(${type})`;
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, async () => {
  try {
    const guild = await client.guilds.fetch(guildId);
    const [channels, roles] = await Promise.all([
      guild.channels.fetch(),
      guild.roles.fetch(),
    ]);

    console.log(`Server: ${guild.name} (${guild.id})`);
    console.log('');

    const allChannels = [...channels.values()].filter(Boolean);
    const categories = allChannels
      .filter((ch) => ch.type === ChannelType.GuildCategory)
      .sort((a, b) => a.rawPosition - b.rawPosition || a.id.localeCompare(b.id));

    const nonCategoryChannels = allChannels
      .filter((ch) => ch.type !== ChannelType.GuildCategory)
      .sort((a, b) => a.rawPosition - b.rawPosition || a.id.localeCompare(b.id));

    console.log(`=== CATEGORIES (${categories.length}) ===`);
    if (categories.length === 0) {
      console.log('(none)');
    } else {
      for (const category of categories) {
        console.log(`[Category] ${category.name} (ID: ${category.id}, pos: ${category.rawPosition})`);
        const children = nonCategoryChannels.filter((ch) => ch.parentId === category.id);
        for (const ch of children) {
          console.log(`  - ${ch.name} [${formatChannelType(ch.type)}] (ID: ${ch.id}, pos: ${ch.rawPosition})`);
        }
      }
    }

    const uncategorized = nonCategoryChannels.filter((ch) => !ch.parentId);
    console.log('');
    console.log(`=== UNCATEGORIZED CHANNELS (${uncategorized.length}) ===`);
    if (uncategorized.length === 0) {
      console.log('(none)');
    } else {
      for (const ch of uncategorized) {
        console.log(`- ${ch.name} [${formatChannelType(ch.type)}] (ID: ${ch.id}, pos: ${ch.rawPosition})`);
      }
    }

    console.log('');
    console.log(`=== ALL CHANNELS SUMMARY (${allChannels.length} total) ===`);
    for (const ch of [...allChannels].sort((a, b) => a.rawPosition - b.rawPosition || a.id.localeCompare(b.id))) {
      const parentName = ch.parentId
        ? categories.find((c) => c.id === ch.parentId)?.name ?? ch.parentId
        : 'none';
      console.log(
        `- ${ch.name} | type: ${formatChannelType(ch.type)} | id: ${ch.id} | parent: ${parentName} | pos: ${ch.rawPosition}`
      );
    }

    const sortedRoles = [...roles.values()].sort(
      (a, b) => b.position - a.position || a.id.localeCompare(b.id)
    );
    console.log('');
    console.log(`=== ROLES (${sortedRoles.length}) ===`);
    for (const role of sortedRoles) {
      const flags = [];
      if (role.hoist) flags.push('hoisted');
      if (role.mentionable) flags.push('mentionable');
      if (role.managed) flags.push('managed');
      const flagStr = flags.length ? ` | ${flags.join(', ')}` : '';
      console.log(
        `- ${role.name} | id: ${role.id} | pos: ${role.position} | color: ${role.hexColor}${flagStr}`
      );
    }
  } catch (err) {
    console.error('Error fetching guild data:', err);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
});

client.login(token).catch((err) => {
  console.error('Failed to login:', err.message);
  process.exit(1);
});
