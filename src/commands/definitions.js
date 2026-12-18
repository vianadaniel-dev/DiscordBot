const { SlashCommandBuilder, ChannelType, Routes } = require('discord.js');
const config = require('../config/env');
const { VOICE_CHOICES } = require('../services/voice');

const SLASH_COMMANDS = [
  new SlashCommandBuilder()
    .setName('ask')
    .setDescription('Pregúntale algo a Gemini (con memoria de conversación)')
    .addStringOption((opt) =>
      opt.setName('pregunta').setDescription('Tu pregunta para Gemini').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('olvidar')
    .setDescription('Borra tu historial de conversación recordado por la IA'),
  new SlashCommandBuilder()
    .setName('memoria')
    .setDescription('Muestra el estado de tu historial de conversación con la IA'),
  new SlashCommandBuilder()
    .setName('agy')
    .setDescription('Asigna una tarea a Antigravity CLI (solo admins)')
    .addStringOption((opt) =>
      opt.setName('tarea').setDescription('Instrucción o tarea para agy').setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('announce')
    .setDescription('Publica un anuncio en formato embed (solo admins)')
    .addStringOption((opt) =>
      opt
        .setName('mensaje')
        .setDescription('Contenido del anuncio (usa \\n para saltos de línea)')
        .setRequired(true)
    )
    .addChannelOption((opt) =>
      opt
        .setName('canal')
        .setDescription('Canal destino (por defecto, este canal)')
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('titulo')
        .setDescription('Título del embed (por defecto: 📢 Announcement)')
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Elimina mensajes recientes del canal actual (solo admins)')
    .addIntegerOption((opt) =>
      opt
        .setName('cantidad')
        .setDescription('Número de mensajes a borrar (1-100)')
        .setMinValue(1)
        .setMaxValue(100)
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Silencia temporalmente a un miembro (solo admins)')
    .addUserOption((opt) =>
      opt.setName('usuario').setDescription('Miembro a silenciar').setRequired(true)
    )
    .addIntegerOption((opt) =>
      opt
        .setName('minutos')
        .setDescription('Duración en minutos (1-40320)')
        .setMinValue(1)
        .setMaxValue(40320)
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName('razon').setDescription('Motivo del timeout').setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription('Quita el silencio temporal a un miembro (solo admins)')
    .addUserOption((opt) =>
      opt.setName('usuario').setDescription('Miembro a desilenciar').setRequired(true)
    )
    .addStringOption((opt) =>
      opt.setName('razon').setDescription('Motivo').setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Bloquea el canal actual para @everyone (solo admins)'),
  new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Desbloquea el canal actual para @everyone (solo admins)'),
  new SlashCommandBuilder()
    .setName('admin')
    .setDescription('Muestra la lista de comandos de administración'),
  new SlashCommandBuilder()
    .setName('setbio')
    .setDescription('Actualiza la descripción (bio) del bot en Discord (solo admins)')
    .addStringOption((opt) =>
      opt
        .setName('descripcion')
        .setDescription('Nueva bio del bot (máx. 400 caracteres; usa \\n para saltos de línea)')
        .setMaxLength(400)
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('play')
    .setDescription('Reproduce música de YouTube en tu canal de voz')
    .addStringOption((opt) =>
      opt
        .setName('cancion')
        .setDescription('Nombre de la canción o enlace de YouTube')
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName('pause')
    .setDescription('Pausa la música actual'),
  new SlashCommandBuilder()
    .setName('resume')
    .setDescription('Reanuda la música pausada'),
  new SlashCommandBuilder()
    .setName('skip')
    .setDescription('Salta a la siguiente canción de la cola'),
  new SlashCommandBuilder()
    .setName('stop')
    .setDescription('Detiene la música o la voz y sale del canal de voz'),
  new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Muestra la canción actual y la cola de reproducción'),
  new SlashCommandBuilder()
    .setName('hablar')
    .setDescription('El bot entra a tu canal de voz y dice tu texto (Edge TTS)')
    .addStringOption((opt) =>
      opt
        .setName('texto')
        .setDescription('Texto que dirá el bot en voz alta')
        .setMaxLength(600)
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName('voz')
        .setDescription('Voz en español a usar (opcional)')
        .addChoices(...VOICE_CHOICES)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('voz')
    .setDescription('Pregúntale a Gemini y te responderá hablando en tu canal de voz')
    .addStringOption((opt) =>
      opt
        .setName('pregunta')
        .setDescription('Tu pregunta para Gemini')
        .setMaxLength(1000)
        .setRequired(true)
    )
    .addStringOption((opt) =>
      opt
        .setName('voz')
        .setDescription('Voz en español a usar (opcional)')
        .addChoices(...VOICE_CHOICES)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('escuchar')
    .setDescription('Escucha tu micrófono en el canal de voz y Gemini responde hablando')
    .addIntegerOption((opt) =>
      opt
        .setName('segundos')
        .setDescription('Duración máxima de grabación en segundos (3-25, por defecto 15)')
        .setMinValue(3)
        .setMaxValue(25)
        .setRequired(false)
    )
    .addStringOption((opt) =>
      opt
        .setName('voz')
        .setDescription('Voz en español con la que responderá (opcional)')
        .addChoices(...VOICE_CHOICES)
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName('pin')
    .setDescription('Muestra la latencia del internet y del bot'),
  new SlashCommandBuilder()
    .setName('commands')
    .setDescription('Muestra la lista completa de comandos disponibles del bot'),
].map((cmd) => cmd.toJSON());

async function registerSlashCommands(readyClient) {
  const { guildId } = config.discord;
  const route = guildId
    ? Routes.applicationGuildCommands(readyClient.user.id, guildId)
    : Routes.applicationCommands(readyClient.user.id);
  const registered = await readyClient.rest.put(route, { body: SLASH_COMMANDS });
  console.log(
    `Registered ${Array.isArray(registered) ? registered.length : SLASH_COMMANDS.length} slash command(s) ${guildId ? `in guild ${guildId}` : 'globally'}`
  );
}

module.exports = {
  SLASH_COMMANDS,
  registerSlashCommands,
};
