const { Events } = require('discord.js');
const config = require('../config/env');
const { registerSlashCommands } = require('../commands/definitions');
const { handleSlashCommand, handlePrefixMessage } = require('../commands/router');

function registerEvents(client) {
  client.once(Events.ClientReady, async (readyClient) => {
    console.log(
      `Bot logged in as ${readyClient.user.tag} | /ask & !ask (Gemini: ${config.gemini.model}, memory: ${config.memory.scope}/${config.memory.maxMessages}) & /agy & !agy in [${[...config.discord.botChannelTargets].join(', ')}] | agy & admin commands restricted to ${config.discord.allowedUserIds.size} user(s)`
    );
    try {
      await registerSlashCommands(readyClient);
    } catch (err) {
      console.error('Failed to register slash commands:', err);
    }
  });

  client.on(Events.InteractionCreate, (interaction) => {
    handleSlashCommand(interaction).catch((err) => {
      console.error('Unhandled error in InteractionCreate:', err);
    });
  });

  client.on(Events.MessageCreate, (message) => {
    handlePrefixMessage(message).catch((err) => {
      console.error('Unhandled error in MessageCreate:', err);
    });
  });

  client.on(Events.Error, (err) => {
    console.error('Discord client error:', err);
  });
}

module.exports = {
  registerEvents,
};
