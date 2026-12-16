# Discord AI & Music Bot (Open Source)

Bot multifunción open source para Discord construido con **discord.js v14**. Incluye chat con IA (**Google Gemini**), integración opcional con **Antigravity CLI (`agy`)**, reproducción de **música desde YouTube**, comandos de **moderación/administración**, medición de **latencia** y scripts auxiliares para configurar o respaldar cualquier servidor.

Está diseñado para que cualquier persona pueda clonarlo, configurar su propio archivo `.env` a partir de `.env.example` y conectarlo a **cualquier servidor de Discord** en pocos minutos.

---

## Características

- **Inteligencia Artificial:** Preguntas rápidas a Gemini (`/ask`, `!ask`) y ejecución opcional de tareas con `agy` (`/agy`, `!agy`), restringibles a los canales y administradores que definas.
- **Música en canales de voz:** Reproduce canciones o enlaces de YouTube con cola de reproducción, pausa, reanudar, saltar y desconexión automática tras 3 minutos de inactividad (`/play`, `/pause`, `/resume`, `/skip`, `/stop`, `/queue`).
- **Moderación y administración:** Anuncios en embed, borrado masivo de mensajes, timeouts y bloqueo/desbloqueo de canales, restringido por IDs de usuario.
- **Diagnóstico de red:** Mide latencia hacia Cloudflare, Google, WebSocket y API de Discord (`/pin`, `!ping`).
- **100% configurable por `.env`:** Funciona tanto en un servidor específico como en múltiples servidores a la vez sin tocar el código.

---

## Requisitos previos

- **Node.js** v20+ (recomendado **v22+**).
- **`yt-dlp`** instalado y disponible en el `PATH` (o configurado en `YTDLP_BIN`) para los comandos de música.
  > `ffmpeg` ya viene incluido mediante `ffmpeg-static` al ejecutar `npm install`.
- **Token de un bot de Discord** (desde el [Discord Developer Portal](https://discord.com/developers/applications)).
- **API Key de Gemini** (desde [Google AI Studio](https://aistudio.google.com/apikey)).
- *(Opcional)* **Antigravity CLI (`agy`)** si deseas usar `/agy` o `!agy`.

---

## Instalación rápida

1. Clona el repositorio y entra en la carpeta del proyecto:
   ```bash
   git clone <URL_DEL_REPOSITORIO>
   cd <CARPETA_DEL_REPOSITORIO>
   ```

2. Instala las dependencias:
   ```bash
   npm install
   ```

3. Crea tu archivo `.env` a partir de la plantilla pública y completa tus credenciales:
   ```bash
   cp .env.example .env
   ```

---

## Variables de entorno (`.env`)

El archivo `.env.example` sirve como plantilla pública. Tu `.env` real está incluido en `.gitignore` para que nunca se suban tus credenciales privadas.

```env
# === OBLIGATORIAS ===
DISCORD_TOKEN=tu_token_del_bot_aqui
GEMINI_API_KEY=tu_api_key_de_gemini_aqui
ALLOWED_USER_IDS=123456789012345678,987654321098765432

# === SERVIDOR Y CANALES ===
# Déjalo vacío o coméntalo para que funcione en CUALQUIER servidor donde lo invites
DISCORD_GUILD_ID=123456789012345678

# Canales permitidos para /ask y /agy (IDs o nombres separados por coma)
BOT_CHANNEL_IDS=bot-chat

# === OPCIONALES ===
# GEMINI_MODEL=gemini-3.5-flash-lite
# YTDLP_BIN=yt-dlp
# AGY_BIN=agy
# AGY_TIMEOUT_MS=120000

# === OPCIONALES (solo para setup-channels.js) ===
# MODERATOR_USER_IDS=123456789012345678
# VIP_USER_IDS=987654321098765432
```

### Referencia de variables

| Variable | Obligatoria | Por defecto | Descripción |
| :--- | :---: | :--- | :--- |
| `DISCORD_TOKEN` | Sí | — | Token secreto de tu bot de Discord. |
| `GEMINI_API_KEY` *(o `GOOGLE_API_KEY`)* | Sí | — | API Key de Google Gemini para `/ask` y `!ask`. |
| `ALLOWED_USER_IDS` *(o `ALLOWED_USER_ID`)* | Sí | — | Uno o más IDs de usuario de Discord separados por comas con permiso para usar comandos de administración y `/agy`. |
| `DISCORD_GUILD_ID` | No* | *(vacío = global)* | ID del servidor donde operará el bot. **Si se define**, el bot solo responde en ese servidor y registra los slash commands al instante. **Si se omite**, funciona en cualquier servidor donde esté invitado (registro global). *Requerida para los scripts auxiliares.* |
| `BOT_CHANNEL_IDS` *(o `BOT_CHANNEL_ID`)* | No | `bot-chat` | Lista separada por comas de **IDs o nombres de canal** donde se permiten `/ask`, `!ask`, `/agy` y `!agy`. |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Modelo de Gemini utilizado en `/ask`. |
| `YTDLP_BIN` | No | `yt-dlp` | Ruta o nombre del ejecutable `yt-dlp` para música. |
| `AGY_BIN` | No | `agy` | Ruta o nombre del ejecutable `agy` para `/agy`. |
| `AGY_TIMEOUT_MS` | No | `120000` | Tiempo máximo de espera en milisegundos para `/agy`. |
| `MODERATOR_USER_IDS` / `VIP_USER_IDS` | No | *(vacío)* | IDs de usuario separados por coma para asignar automáticamente roles al ejecutar `setup-channels.js`. |

---

## Cómo conectarlo a cualquier servidor de Discord

### 1. Crear el bot y obtener el token
1. Entra al [Discord Developer Portal](https://discord.com/developers/applications) y crea una **New Application** (o usa una existente).
2. Ve a la pestaña **Bot** y copia tu token para `DISCORD_TOKEN`.
3. En **Bot → Privileged Gateway Intents**, activa obligatoriamente:
   - ✅ **Message Content Intent** *(requerido para iniciar y leer comandos `!`)*.
   - *(Opcional)* **Server Members Intent** solo si vas a asignar roles automáticamente con `setup-channels.js`.

### 2. Invitar el bot a tu servidor
1. Ve a **OAuth2 → URL Generator**.
2. En **Scopes**, marca:
   - ✅ `bot`
   - ✅ `applications.commands`
3. En **Bot Permissions**, selecciona los permisos según las funciones que quieras usar:
   - **Básicos:** `View Channels`, `Send Messages`, `Embed Links`, `Read Message History`
   - **Música:** `Connect`, `Speak`
   - **Moderación:** `Manage Messages`, `Moderate Members`, `Manage Channels`
   - *(O `Administrator` si también ejecutarás los scripts de setup/AutoMod).*
4. Abre la URL generada, selecciona tu servidor y autoriza el bot.

### 3. Obtener tus IDs en Discord
1. Activa **Ajustes de usuario → Avanzado → Modo Desarrollador**.
2. Copia con clic derecho:
   - **ID del servidor** (`DISCORD_GUILD_ID`)
   - **Tu ID de usuario** (`ALLOWED_USER_IDS`)
   - **ID del canal del bot** (`BOT_CHANNEL_IDS`, o simplemente el nombre del canal, por ejemplo `bot-chat`)

### 4. Elegir modo de conexión en `.env`
- **Un solo servidor (recomendado para pruebas o servidores dedicados):**
  Define `DISCORD_GUILD_ID=<ID_DEL_SERVIDOR>`. Los comandos `/` se registran inmediatamente al encender el bot.
- **Múltiples servidores a la vez:**
  Deja `DISCORD_GUILD_ID` vacío (o comenta la línea) y usa nombres de canal en `BOT_CHANNEL_IDS` (ej. `BOT_CHANNEL_IDS=bot-chat,ai-chat`). El bot responderá en cualquier servidor donde esté invitado.
  > Nota: En modo global, los slash commands pueden tardar unos minutos en propagarse en Discord.

### 5. Reiniciar tras cambios en `.env`
Cada vez que cambies variables en `.env`, reinicia el bot:
```bash
./start.sh restart
```

---

## Cómo encender y gestionar el bot

### En segundo plano con `start.sh` (Linux / macOS)

Dale permisos de ejecución la primera vez:
```bash
chmod +x start.sh
```

Comandos disponibles:
```bash
./start.sh          # Enciende el bot en segundo plano (evita duplicados)
./start.sh status   # Muestra si el bot está encendido o apagado
./start.sh logs     # Muestra bot.log en tiempo real (Ctrl + C para salir)
./start.sh restart  # Reinicia el bot
./start.sh stop     # Apaga el bot
```

### En primer plano (cualquier sistema operativo)
```bash
npm start
# o directamente:
node bot.js
```
Presiona `Ctrl + C` para detenerlo.

---

## Comandos del bot

El bot soporta **Slash Commands (`/`)** y **comandos con prefijo (`!`)**.

### Inteligencia Artificial *(solo en canales de `BOT_CHANNEL_IDS`)*
| Slash | Prefijo | Acceso | Descripción |
| :--- | :--- | :--- | :--- |
| `/ask <pregunta>` | `!ask <pregunta>` | Todos | Consulta rápida a Gemini. |
| `/agy <tarea>` | `!agy <tarea>` | Solo `ALLOWED_USER_IDS` | Envía una tarea a Antigravity CLI (`agy`). |

### Música *(requiere estar en un canal de voz)*
| Slash | Prefijo | Descripción |
| :--- | :--- | :--- |
| `/play <cancion>` | `!play <nombre o URL>` | Reproduce o agrega a la cola un audio de YouTube. |
| `/pause` | `!pause` | Pausa la reproducción actual. |
| `/resume` | `!resume` | Reanuda la música pausada. |
| `/skip` | `!skip` | Salta a la siguiente canción de la cola. |
| `/stop` | `!stop` | Detiene la música, limpia la cola y desconecta el bot. |
| `/queue` | `!queue` | Muestra la canción actual y la cola. |

### Red y estado
| Slash | Prefijo | Descripción |
| :--- | :--- | :--- |
| `/pin` | `!pin` / `!ping` | Muestra latencia a Cloudflare, Google, Discord WebSocket y API. |

### Administración *(solo `ALLOWED_USER_IDS`)*
| Slash | Prefijo | Descripción |
| :--- | :--- | :--- |
| `/admin` | `!admin` | Muestra la ayuda de comandos de administración. |
| `/announce` | `!announce [#canal] <mensaje>` | Publica un anuncio en formato embed. |
| `/purge <1-100>` | `!purge <1-100>` / `!clear` | Borra mensajes recientes del canal (menores a 14 días). |
| `/timeout` | `!timeout <@usuario> <min> [razón]` | Silencia temporalmente a un miembro (1–40320 min). |
| `/untimeout` | `!untimeout <@usuario> [razón]` | Retira el silencio temporal de un miembro. |
| `/lock` | `!lock` | Bloquea el envío de mensajes a `@everyone` en el canal actual. |
| `/unlock` | `!unlock` | Desbloquea el canal actual para `@everyone`. |

---

## Scripts auxiliares

Requieren `DISCORD_TOKEN` y `DISCORD_GUILD_ID` configurados en `.env`. Se ejecutan con `node <archivo.js>`:

| Archivo | Función |
| :--- | :--- |
| `setup-channels.js` | Crea una plantilla base de roles (`Moderator`, `VIP`, `Member`), categorías y canales (personalizable editando `STRUCTURE` en el script). |
| `setup-automod.js` | Configura reglas de AutoMod (bloqueo de enlaces de invitación y spam de menciones). |
| `send-rules.js` | Publica un embed genérico de reglas en el canal `#rules` / `#𝑟𝑢𝑙𝑒𝑠`. |
| `list-server.js` | Lista en consola categorías, canales y roles del servidor. |
| `export-backup.js` | Exporta la estructura del servidor a `server-backup.json` (ignorado por Git). |

---

## Seguridad

Nunca subas tu `.env` real ni tus respaldos locales al repositorio. Este proyecto incluye `.gitignore` configurado para ignorar automáticamente `.env`, `node_modules/`, `bot.log`, `.bot.pid` y `server-backup.json`.
