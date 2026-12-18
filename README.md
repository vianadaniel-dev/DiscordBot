# Discord AI & Music Bot (Open Source)

Bot multifunción open source para Discord construido con **discord.js v14**. Incluye chat con IA (**Google Gemini** con **memoria conversacional persistente** y conocimiento de sus propias funciones), **voz interactiva en canales de voz (Edge TTS + Gemini)**, integración opcional con **Antigravity CLI (`agy`)**, reproducción de **música desde YouTube**, comandos de **moderación/administración** (incluida edición directa de la bio del bot), medición de **latencia** y scripts auxiliares para configurar o respaldar cualquier servidor.

Está diseñado para que cualquier persona pueda clonarlo, configurar su propio archivo `.env` a partir de `.env.example` y conectarlo a **cualquier servidor de Discord** en pocos minutos.

---

## Características

- **Inteligencia Artificial con memoria:** Preguntas a Gemini (`/ask`, `!ask`) con instrucciones de sistema integradas (conoce todas sus funciones reales de voz, música, memoria y moderación) e **historial conversacional persistente** guardado en disco y compartido entre texto (`/ask`) y voz (`/voz`, `/escuchar`), gestionable con `/memoria` y `/olvidar`. También incluye ejecución opcional de tareas con `agy` (`/agy`, `!agy`).
- **Música en canales de voz:** Reproduce canciones o enlaces de YouTube con cola de reproducción, pausa, reanudar, saltar y desconexión automática tras 3 minutos de inactividad (`/play`, `/pause`, `/resume`, `/skip`, `/stop`, `/queue`).
- **Voz con Edge TTS e IA:** El bot lee mensajes en voz alta (`/hablar`), responde preguntas de Gemini hablando (`/voz`) y escucha tu micrófono bajo demanda para contestarte por voz (`/escuchar`), manteniendo el contexto de la conversación.
- **Moderación y administración:** Anuncios en embed, borrado masivo de mensajes, timeouts, bloqueo/desbloqueo de canales y actualización directa de la bio del bot (`/setbio`), restringido por IDs de usuario.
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
# BOT_PERSONA=Amable, directo y con toque técnico
# MEMORY_SCOPE=user
# MEMORY_MAX_MESSAGES=20
# MEMORY_TTL_HOURS=72
# MEMORY_FILE=memory.json
# TTS_VOICE=es-CO-SalomeNeural
# YTDLP_BIN=yt-dlp
# YTDLP_COOKIES_FILE=cookies.txt
# YTDLP_COOKIES_FROM_BROWSER=firefox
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
| `GEMINI_API_KEY` *(o `GOOGLE_API_KEY`)* | Sí | — | API Key de Google Gemini para `/ask`, `!ask`, `/voz` y `/escuchar`. |
| `ALLOWED_USER_IDS` *(o `ALLOWED_USER_ID`)* | Sí | — | Uno o más IDs de usuario de Discord separados por comas con permiso para usar comandos de administración y `/agy`. |
| `DISCORD_GUILD_ID` | No* | *(vacío = global)* | ID del servidor donde operará el bot. **Si se define**, el bot solo responde en ese servidor y registra los slash commands al instante. **Si se omite**, funciona en cualquier servidor donde esté invitado (registro global). *Requerida para los scripts auxiliares.* |
| `BOT_CHANNEL_IDS` *(o `BOT_CHANNEL_ID`)* | No | `bot-chat` | Lista separada por comas de **IDs o nombres de canal** donde se permiten `/ask`, `!ask`, `/agy` y `!agy`. |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Modelo de Gemini utilizado en `/ask`, `/voz` y `/escuchar`. |
| `BOT_PERSONA` | No | *(vacío)* | Personalidad o tono extra que se añade a las instrucciones de sistema de Gemini. |
| `MEMORY_SCOPE` | No | `user` | Alcance de la memoria conversacional: `user` (por usuario, ideal para continuar charlas entre texto y voz) o `channel` (compartida por canal). |
| `MEMORY_MAX_MESSAGES` | No | `20` | Cantidad máxima de mensajes recordados por sesión (`20` = 10 intercambios usuario/bot). Pon `0` para desactivar la memoria. |
| `MEMORY_TTL_HOURS` | No | `72` | Horas de inactividad tras las cuales expira una conversación guardada (`0` = sin caducidad). |
| `MEMORY_FILE` | No | `memory.json` | Ruta del archivo JSON local donde se persiste el historial conversacional. |
| `TTS_VOICE` | No | `es-CO-SalomeNeural` | Voz neural por defecto de Edge TTS para `/hablar`, `/voz` y `/escuchar`. |
| `YTDLP_BIN` | No | `yt-dlp` | Ruta o nombre del ejecutable `yt-dlp` para música. |
| `YTDLP_COOKIES_FILE` *(o `YTDLP_COOKIES`)* | No | `cookies.txt` *(si existe)* | Ruta a un archivo de cookies de YouTube en formato Netscape para autenticar `yt-dlp` si YouTube pide iniciar sesión (`Sign in to confirm you're not a bot`). Si existe `cookies.txt` en la raíz del proyecto se usa automáticamente. |
| `YTDLP_COOKIES_FROM_BROWSER` | No | *(vacío)* | Nombre del navegador local del que `yt-dlp` leerá cookies (`chrome`, `firefox`, `brave`, `chromium`, etc.) si el bot corre en un equipo con navegador. |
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
   - **Música y Voz:** `Connect`, `Speak`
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

### Inteligencia Artificial y Memoria
| Slash | Prefijo | Acceso | Descripción |
| :--- | :--- | :--- | :--- |
| `/ask <pregunta>` | `!ask <pregunta>` | Todos *(canales `BOT_CHANNEL_IDS`)* | Consulta a Gemini con conocimiento de las funciones del bot y memoria de conversación. |
| `/memoria` | `!memoria` | Todos | Muestra cuántos mensajes recuerda la IA en tu sesión actual y su configuración. |
| `/olvidar` | `!olvidar` / `!reset` | Todos | Borra tu historial de conversación guardado para empezar desde cero. |
| `/agy <tarea>` | `!agy <tarea>` | Solo `ALLOWED_USER_IDS` *(canales `BOT_CHANNEL_IDS`)* | Envía una tarea a Antigravity CLI (`agy`). |

### Música *(requiere estar en un canal de voz)*
| Slash | Prefijo | Descripción |
| :--- | :--- | :--- |
| `/play <cancion>` | `!play <nombre o URL>` | Reproduce o agrega a la cola un audio de YouTube. |
| `/pause` | `!pause` | Pausa la reproducción actual. |
| `/resume` | `!resume` | Reanuda la música pausada. |
| `/skip` | `!skip` | Salta a la siguiente canción de la cola. |
| `/stop` | `!stop` | Detiene la música o la voz, limpia la cola y desconecta el bot. |
| `/queue` | `!queue` | Muestra la canción actual y la cola. |

### Voz (Edge TTS + Gemini) *(requiere estar en un canal de voz)*
| Slash | Prefijo | Descripción |
| :--- | :--- | :--- |
| `/hablar <texto> [voz]` | `!hablar <texto>` | El bot entra a tu canal de voz y dice tu texto con Edge TTS. |
| `/voz <pregunta> [voz]` | `!voz <pregunta>` | Consulta a Gemini y reproduce la respuesta hablando en tu canal de voz. |
| `/escuchar [segundos] [voz]` | `!escuchar [segundos]` | Escucha tu micrófono un turno (se detiene al hacer silencio), lo envía a Gemini y responde hablando. |

### Utilidades, red y estado
| Slash | Prefijo | Descripción |
| :--- | :--- | :--- |
| `/commands` | `!commands` / `!comandos` / `!help` / `!ayuda` | Muestra en un embed la lista completa de todos los comandos disponibles del bot. |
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
| `/setbio <descripcion>` | `!setbio <descripcion>` | Actualiza la descripción (*Sobre mí / Bio*) del bot en Discord (máx. 400 caracteres; admite `\n`). |

---

## Guía de funciones de voz (Edge TTS + Gemini)

El módulo [voice.js](voice.js) añade interacción por voz en canales de Discord con **consumo mínimo de recursos** (sin modelos locales de IA ni escucha permanente).

### Cómo funcionan los comandos

1. **`/hablar <texto> [voz]`** *(o `!hablar <texto>`)*
   - El bot entra a tu canal de voz y lee el mensaje usando **Edge TTS** (hasta 600 caracteres por comando).
   - Limpia automáticamente enlaces, menciones, emojis personalizados y formato markdown antes de pronunciar el texto.
   - Si varias personas usan `/hablar` seguidas, los mensajes se encolan y se reproducen en orden sin pisarse.

2. **`/voz <pregunta> [voz]`** *(o `!voz <pregunta>`)*
   - Envía tu pregunta a **Gemini** con formato conversacional breve y natural.
   - Reproduce la respuesta en tu canal de voz con **Edge TTS** y deja el resumen en un embed en el canal de texto.

3. **`/escuchar [segundos] [voz]`** *(o `!escuchar [segundos]`)*
   - El bot entra a tu canal de voz, se quita el ensordecimiento (`selfDeaf: false`) únicamente mientras graba y te avisa cuando está listo para escucharte.
   - Graba tu micrófono y **se detiene automáticamente** tras **1.5 segundos de silencio** o al cumplir el máximo configurado (`3–25` segundos; por defecto `15`s). Si no detecta voz en `10` segundos, cancela sin consumir cuota.
   - Al terminar la grabación, vuelve inmediatamente a `selfDeaf: true` para no recibir ni procesar audio en segundo plano.
   - Convierte tu voz en memoria a WAV mono 16 kHz, la envía a **Gemini** para transcribir y responder, reproduce la respuesta con **Edge TTS** y publica tanto la transcripción como la respuesta en un embed.

### Voces disponibles en español (`TTS_VOICE`)

Puedes elegir la voz en cada comando slash con la opción `voz`, o cambiar la voz por defecto definiendo `TTS_VOICE` en tu `.env`:

| Voz | País / Género | Valor para `TTS_VOICE` |
| :--- | :--- | :--- |
| Salomé *(por defecto)* | Colombia — Mujer | `es-CO-SalomeNeural` |
| Gonzalo | Colombia — Hombre | `es-CO-GonzaloNeural` |
| Dalia | México — Mujer | `es-MX-DaliaNeural` |
| Jorge | México — Hombre | `es-MX-JorgeNeural` |
| Álvaro | España — Hombre | `es-ES-AlvaroNeural` |
| Elvira | España — Mujer | `es-ES-ElviraNeural` |
| Elena | Argentina — Mujer | `es-AR-ElenaNeural` |
| Tomás | Argentina — Hombre | `es-AR-TomasNeural` |

> También puedes configurar en `TTS_VOICE` cualquier otra voz neural soportada por Microsoft Edge TTS (por ejemplo `es-PE-CamilaNeural`, `es-CL-CatalinaNeural`, `en-US-JennyNeural`).

### Convivencia con música y ahorro de recursos

- **Pausa inteligente de música:** Si hay una canción sonando con `/play`, los comandos `/hablar`, `/voz` y `/escuchar` pausan la música automáticamente mientras el bot habla o escucha y la reanudan al terminar.
- **Detención inmediata:** Usa `/stop` (o `!stop`) en cualquier momento para cortar el audio/escucha actual y desconectar el bot del canal de voz.
- **Desconexión por inactividad:** Si no hay música ni mensajes de voz activos durante **3 minutos**, el bot abandona automáticamente el canal de voz.
- **Solución de problemas rápida:**
  - Verifica que estás conectado a un canal de voz antes de usar `/hablar`, `/voz` o `/escuchar`.
  - Confirma que el bot tiene permisos `Connect` y `Speak` en ese canal.
  - En `/escuchar`, asegúrate de tener el micrófono sin silenciar en Discord y hablar después del aviso `🎙️ Escuchando...`.

---

## Memoria conversacional y conocimiento del bot

El módulo [src/services/memory.js](src/services/memory.js) guarda el historial reciente en disco (`memory.json`, ignorado por Git) para que el bot **recuerde conversaciones anteriores incluso tras reiniciarse**:

- **Contexto unificado entre texto y voz:** Por defecto (`MEMORY_SCOPE=user`), puedes iniciar una conversación con `/ask` y continuarla hablando en un canal de voz con `/voz` o `/escuchar`.
- **Conocimiento de sus propias funciones:** Todas las consultas a Gemini ([src/services/gemini.js](src/services/gemini.js)) incluyen instrucciones de sistema con la identidad del bot y su lista real de comandos (IA con memoria, voz, escucha por micrófono, música de YouTube, latencia, Antigravity CLI y administración), evitando respuestas genéricas de "solo texto".
- **Control total:** Usa `/memoria` para ver cuántos turnos está recordando y `/olvidar` (o `!olvidar` / `!reset`) para limpiar el historial en cualquier momento.

---

## Arquitectura y estructura del proyecto

El proyecto sigue una **arquitectura modular por capas** (`config`, `services`, `commands`, `events`, `utils` y `scripts`), manteniendo `bot.js` como punto de entrada compatible con `npm start` y `./start.sh`:

```text
├── bot.js                        # Punto de entrada raíz (arranca src/index.js)
├── start.sh                      # Gestión del proceso en segundo plano (start/stop/restart/status/logs)
├── src/
│   ├── index.js                  # Bootstrap del cliente Discord y apagado limpio (SIGINT/SIGTERM)
│   ├── config/
│   │   └── env.js                # Carga y validación centralizada de variables de entorno y permisos
│   ├── events/
│   │   └── registerEvents.js     # Registro de eventos (ClientReady, InteractionCreate, MessageCreate)
│   ├── commands/
│   │   ├── definitions.js        # Definición y registro de los 22 Slash Commands
│   │   ├── router.js             # Enrutador unificado para comandos Slash (/) y prefijo (!)
│   │   └── handlers/
│   │       ├── ai.js             # /ask, /memoria, /olvidar (!reset), /agy
│   │       ├── voice.js          # /hablar, /voz, /escuchar
│   │       ├── music.js          # /play, /pause, /resume, /skip, /stop, /queue
│   │       ├── admin.js          # /admin, /purge (!clear), /timeout, /untimeout, /lock, /unlock, /announce, /setbio
│   │       └── utility.js        # /pin (!pin / !ping)
│   ├── services/
│   │   ├── gemini.js             # Cliente Google Gemini, prompt de autoconocimiento y llamadas texto/voz/audio
│   │   ├── memory.js             # Memoria conversacional persistente en JSON con TTL y escrituras atómicas
│   │   ├── voice.js              # Síntesis Edge TTS, captura de micrófono (OpusScript) y control de audio
│   │   ├── music.js              # Reproducción y cola de YouTube (yt-dlp + ffmpeg-static)
│   │   ├── agy.js                # Ejecución segura de tareas con Antigravity CLI (agy)
│   │   └── botProfile.js         # Actualización de la bio ("Sobre mí") del bot en Discord
│   └── utils/
│       ├── discord.js            # Fragmentación de mensajes, indicador "escribiendo..." y helpers de contexto
│       ├── latency.js            # Medición TCP (Cloudflare/Google) y embed de diagnóstico
│       ├── rateLimit.js          # Cooldown por usuario para proteger cuotas de API y recursos
│       └── security.js           # Redacción de secretos en errores y validación de URLs de YouTube (anti-SSRF)
├── scripts/                      # Scripts CLI independientes para administrar el servidor
└── media/                        # Recursos multimedia del proyecto
```

---

## Scripts auxiliares

Requieren `DISCORD_TOKEN` y `DISCORD_GUILD_ID` configurados en `.env`. Se ejecutan con `node scripts/<archivo.js>` o mediante los scripts de `npm`:

| Archivo | Comando `npm` | Función |
| :--- | :--- | :--- |
| `scripts/setup-channels.js` | `npm run setup:channels` | Crea una plantilla base de roles (`Moderator`, `VIP`, `Member`), categorías y canales (personalizable editando `STRUCTURE`). |
| `scripts/setup-automod.js` | `npm run setup:automod` | Configura reglas de AutoMod (bloqueo de enlaces de invitación y spam de menciones). |
| `scripts/send-rules.js` | `npm run send:rules` | Publica un embed genérico de reglas en el canal `#rules` / `#𝑟𝑢𝑙𝑒𝑠`. |
| `scripts/list-server.js` | `npm run server:list` | Lista en consola categorías, canales y roles del servidor. |
| `scripts/export-backup.js` | `npm run backup:export` | Exporta la estructura del servidor a `server-backup.json` en la raíz (ignorado por Git). |

---

## Seguridad y manejo de credenciales

### Protección de secretos (`.env` y `.gitignore`)
- **Solo `.env.example` se sube al repositorio:** `.gitignore` bloquea automáticamente `.env`, cualquier variante `.env.*` (con excepción explícita de `!.env.example`), llaves (`*.pem`, `*.key`, `credentials*.json`), cookies (`cookies.txt`, `*cookies*.txt`), logs (`*.log`, `bot.log`), `.bot.pid`, historial conversacional (`memory*.json`, `*.tmp`) y respaldos (`*backup*.json`).
- **Buenas prácticas al desplegar:**
  1. Copia la plantilla localmente (`cp .env.example .env`) y restringe sus permisos en Linux/macOS (`chmod 600 .env`).
  2. Nunca compartas capturas ni pegues `DISCORD_TOKEN` o `GEMINI_API_KEY` en canales públicos. Si llegaran a exponerse, rótalos de inmediato en el [Discord Developer Portal](https://discord.com/developers/applications) y [Google AI Studio](https://aistudio.google.com/apikey).
  3. Mantén `ALLOWED_USER_IDS` limitado estrictamente a administradores de confianza (controla moderación, `/setbio` y `/agy`).

### Protecciones integradas en el código
- **Anti-ping masivo (`allowedMentions: { parse: [] }`):** Configurado globalmente en el cliente de Discord y en las respuestas de IA para impedir que un usuario abuse de `@everyone`, `@here` o menciones de rol mediante *prompt injection*.
- **Protección anti-SSRF e inyección en música:** `/play` valida que cualquier URL apunte únicamente a dominios oficiales de YouTube (`youtube.com`, `youtu.be`, `music.youtube.com`, `m.youtube.com`), usa `--` antes del argumento pasado a `yt-dlp` y limita longitud de búsqueda, salida de metadatos y cola máxima (50 canciones).
- **Redacción automática de secretos:** Cualquier error devuelto en Discord pasa por `formatSafeError()` / `redactSecrets()`, evitando fugas accidentales de tokens o API keys; además `agy` se ejecuta sin heredar `DISCORD_TOKEN` en su entorno.
- **Límites de frecuencia (rate limiting):** Cooldown por usuario en `/ask` (3 s), comandos de voz (4 s) y `/pin` (5 s) para evitar spam y proteger la cuota de Gemini/TTS.
- **Control de canal de voz y jerarquía:** `/pause`, `/resume`, `/skip` y `/stop` exigen estar en el mismo canal de voz que el bot (salvo administradores), y `/timeout` / `/untimeout` validan `member.moderatable`.
- **Almacenamiento seguro de memoria:** `memory.json` se escribe de forma atómica con permisos `0600` (solo lectura/escritura para el propietario del proceso), caducidad automática y tope máximo de sesiones.
