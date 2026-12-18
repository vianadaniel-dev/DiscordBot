const { Client, GatewayIntentBits } = require('discord.js');
const config = require('./config/env');
const { registerEvents } = require('./events/registerEvents');
const { shutdownAllMusic } = require('./services/music');
const { shutdownAllVoice } = require('./services/voice');

function startBot() {
  const configErrors = config.validateRuntimeConfig();
  if (configErrors.length > 0) {
    for (const err of configErrors) {
      console.error(err);
    }
    process.exit(1);
  }

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildVoiceStates,
    ],
    // Prevent prompt injection or untrusted text from triggering @everyone/@here/role pings
    allowedMentions: { parse: [] },
  });

  registerEvents(client);

  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}, shutting down cleanly...`);
    try {
      shutdownAllVoice();
      shutdownAllMusic();
      client.destroy();
    } catch (err) {
      console.error('Error during shutdown:', err);
    } finally {
      process.exit(0);
    }
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  client.login(config.discord.token).catch((err) => {
    if (err?.message?.includes('disallowed intents')) {
      console.error(
        'Failed to login: enable "Message Content Intent" under Bot -> Privileged Gateway Intents in the Discord Developer Portal.'
      );
    } else {
      console.error('Failed to login:', err.message);
    }
    process.exit(1);
  });

  return client;
}

if (require.main === module) {
  startBot();
}

module.exports = {
  startBot,
};
