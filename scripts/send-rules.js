const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });
const {
  Client,
  GatewayIntentBits,
  ChannelType,
  Events,
  EmbedBuilder,
} = require('discord.js');

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !guildId) {
  console.error('Missing DISCORD_TOKEN or DISCORD_GUILD_ID in .env');
  process.exit(1);
}

const RULES_CHANNEL_NAMES = new Set(['𝑟𝑢𝑙𝑒𝑠', 'rules']);

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, async () => {
  try {
    const guild = await client.guilds.fetch(guildId);
    const channels = await guild.channels.fetch();

    const rulesChannel = [...channels.values()].find(
      (ch) =>
        ch &&
        ch.type === ChannelType.GuildText &&
        RULES_CHANNEL_NAMES.has(ch.name)
    );

    if (!rulesChannel) {
      throw new Error('Could not find #rules / #𝑟𝑢𝑙𝑒𝑠 text channel in the server.');
    }

    const rulesEmbed = new EmbedBuilder()
      .setColor(0x3498DB)
      .setTitle('📌 Server Rules')
      .setDescription(
        [
          `Welcome to **${guild.name}**! Please follow these guidelines to keep the server respectful, organized, and productive:`,
          '',
          '• **Be Respectful:** Treat all members with courtesy. Harassment, hate speech, personal attacks, or discrimination of any kind are strictly prohibited.',
          '• **Stay On-Topic:** Use the appropriate channels for each topic so conversations stay easy to follow.',
          '• **No Spam or Unsolicited Promo:** Avoid flooding channels, excessive mentions, unsolicited advertisements, or off-topic self-promotion.',
          '• **Protect Sensitive Information:** Never share private credentials, API keys, tokens, `.env` secrets, or personal data in any channel.',
          '• **Keep Media & Content Appropriate:** All shared files, links, and media must remain safe for work (SFW) and relevant to the community.',
          '• **Respect Moderators & Roles:** Follow instructions from Moderators and channel permissions. If you have an issue, reach out to a Moderator respectfully.',
          '• **Follow Discord Guidelines:** Adhere to Discord’s Terms of Service and Community Guidelines at all times.',
        ].join('\n')
      )
      .setFooter({ text: `${guild.name} • Read-only rules channel` })
      .setTimestamp();

    const sentMessage = await rulesChannel.send({ embeds: [rulesEmbed] });
    console.log(
      `[sent] Rules embed posted in #${rulesChannel.name} (${rulesChannel.id}) | Message ID: ${sentMessage.id}`
    );
  } catch (err) {
    console.error('Error sending rules embed:', err);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
});

client.login(token).catch((err) => {
  console.error('Failed to login:', err.message);
  process.exit(1);
});
