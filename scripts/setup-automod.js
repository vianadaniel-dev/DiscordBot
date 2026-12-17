const path = require('node:path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });
const {
  Client,
  GatewayIntentBits,
  Events,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  AutoModerationActionType,
} = require('discord.js');

const token = process.env.DISCORD_TOKEN;
const guildId = process.env.DISCORD_GUILD_ID;

if (!token || !guildId) {
  console.error('Missing DISCORD_TOKEN or DISCORD_GUILD_ID in .env');
  process.exit(1);
}

const TIMEOUT_SECONDS = 300; // 5 minutes
const MENTION_LIMIT = 5;

const INVITE_KEYWORDS = [
  '*discord.gg/*',
  '*discord.com/invite/*',
  '*discordapp.com/invite/*',
  '*dsc.gg/*',
  '*invite.gg/*',
  '*discord.me/*',
];

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

client.once(Events.ClientReady, async () => {
  try {
    const guild = await client.guilds.fetch(guildId);
    const [roles, existingRules] = await Promise.all([
      guild.roles.fetch(),
      guild.autoModerationRules.fetch(),
    ]);

    const moderatorRole = [...roles.values()].find((r) =>
      r.name.toLowerCase().includes('moderator')
    );
    const exemptRoles = moderatorRole ? [moderatorRole.id] : [];

    const ruleDefinitions = [
      {
        name: 'Block Spam Mentions',
        triggerType: AutoModerationRuleTriggerType.MentionSpam,
        triggerMetadata: {
          mentionTotalLimit: MENTION_LIMIT,
          mentionRaidProtectionEnabled: true,
        },
        actions: [
          {
            type: AutoModerationActionType.BlockMessage,
            metadata: {
              customMessage: 'Your message was blocked for spam mentions.',
            },
          },
          {
            type: AutoModerationActionType.Timeout,
            metadata: {
              durationSeconds: TIMEOUT_SECONDS,
            },
          },
        ],
      },
      {
        name: 'Block Invite Links',
        triggerType: AutoModerationRuleTriggerType.Keyword,
        triggerMetadata: {
          keywordFilter: INVITE_KEYWORDS,
        },
        actions: [
          {
            type: AutoModerationActionType.BlockMessage,
            metadata: {
              customMessage: 'External invite links are not allowed in this server.',
            },
          },
          {
            type: AutoModerationActionType.Timeout,
            metadata: {
              durationSeconds: TIMEOUT_SECONDS,
            },
          },
        ],
      },
    ];

    for (const def of ruleDefinitions) {
      const existing = [...existingRules.values()].find((r) =>
        def.triggerType === AutoModerationRuleTriggerType.MentionSpam
          ? r.triggerType === AutoModerationRuleTriggerType.MentionSpam
          : r.name === def.name && r.triggerType === def.triggerType
      );

      if (existing) {
        const updated = await existing.edit({
          name: def.name,
          eventType: AutoModerationRuleEventType.MessageSend,
          triggerMetadata: def.triggerMetadata,
          actions: def.actions,
          enabled: true,
          exemptRoles,
        });
        console.log(
          `[updated] AutoMod rule: ${updated.name} (${updated.id}) | triggerType: ${updated.triggerType} | enabled: ${updated.enabled}`
        );
      } else {
        const created = await guild.autoModerationRules.create({
          name: def.name,
          eventType: AutoModerationRuleEventType.MessageSend,
          triggerType: def.triggerType,
          triggerMetadata: def.triggerMetadata,
          actions: def.actions,
          enabled: true,
          exemptRoles,
        });
        console.log(
          `[created] AutoMod rule: ${created.name} (${created.id}) | triggerType: ${created.triggerType} | enabled: ${created.enabled}`
        );
      }
    }

    const finalRules = await guild.autoModerationRules.fetch({ cache: false });
    console.log('');
    console.log(`=== ACTIVE AUTOMOD RULES (${finalRules.size}) ===`);
    for (const rule of finalRules.values()) {
      const actionSummary = rule.actions
        .map((a) =>
          a.type === AutoModerationActionType.Timeout
            ? `Timeout(${a.metadata.durationSeconds}s)`
            : a.type === AutoModerationActionType.BlockMessage
              ? 'BlockMessage'
              : `Action(${a.type})`
        )
        .join(', ');
      console.log(
        `- ${rule.name} (${rule.id}) | enabled: ${rule.enabled} | actions: ${actionSummary} | exemptRoles: [${rule.exemptRoles.map((r) => r.name).join(', ')}]`
      );
    }
  } catch (err) {
    console.error('Error setting up AutoMod rules:', err);
    process.exitCode = 1;
  } finally {
    await client.destroy();
  }
});

client.login(token).catch((err) => {
  console.error('Failed to login:', err.message);
  process.exit(1);
});
