const net = require('node:net');
const { EmbedBuilder } = require('discord.js');

function measureTcpLatency(host, port = 443, timeoutMs = 3000) {
  return new Promise((resolve) => {
    let settled = false;
    const start = performance.now();
    const socket = net.createConnection({ host, port });

    const finish = (value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(value);
    };

    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(Math.round(performance.now() - start)));
    socket.once('timeout', () => finish(null));
    socket.once('error', () => finish(null));
  });
}

function buildLatencyEmbed({ apiLatency, wsLatency, cloudflareLatency, googleLatency }) {
  const internetSamples = [cloudflareLatency, googleLatency].filter((v) => v !== null);
  const avgInternet =
    internetSamples.length > 0
      ? Math.round(internetSamples.reduce((sum, v) => sum + v, 0) / internetSamples.length)
      : null;

  let color = 0xe74c3c;
  let status = '🔴 Sin respuesta externa';
  if (avgInternet !== null) {
    if (avgInternet <= 80) {
      color = 0x2ecc71;
      status = `🟢 Excelente (${avgInternet} ms promedio)`;
    } else if (avgInternet <= 180) {
      color = 0xf1c40f;
      status = `🟡 Normal (${avgInternet} ms promedio)`;
    } else {
      color = 0xe74c3c;
      status = `🔴 Alta (${avgInternet} ms promedio)`;
    }
  }

  const fmt = (ms) => (ms !== null && ms >= 0 ? `\`${ms} ms\`` : '`Sin respuesta`');

  return new EmbedBuilder()
    .setColor(color)
    .setTitle('🏓 Latencia de Internet y del Bot')
    .addFields(
      { name: '🌐 Cloudflare (1.1.1.1)', value: fmt(cloudflareLatency), inline: true },
      { name: '🌐 Google (8.8.8.8)', value: fmt(googleLatency), inline: true },
      { name: '📊 Estado de Internet', value: status, inline: false },
      {
        name: '📡 Discord WebSocket',
        value: wsLatency >= 0 ? `\`${wsLatency} ms\`` : '`Calculando...`',
        inline: true,
      },
      { name: '⚡ API de Discord', value: `\`${apiLatency} ms\``, inline: true }
    )
    .setTimestamp();
}

module.exports = {
  measureTcpLatency,
  buildLatencyEmbed,
};
