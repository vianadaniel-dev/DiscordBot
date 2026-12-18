const { GoogleGenAI } = require('@google/genai');
const config = require('../config/env');
const {
  MEMORY_SCOPE,
  MEMORY_MAX_MESSAGES,
  MEMORY_TTL_HOURS,
  getHistoryContents,
  appendExchange,
} = require('./memory');
const { VOICE_CHOICES, DEFAULT_TTS_VOICE, getVoiceLabel } = require('./voice');

const ai = new GoogleGenAI({ apiKey: config.gemini.apiKey });

function buildSystemInstruction({ mode = 'text', userName = '', botName = 'el bot' } = {}) {
  const defaultVoiceLabel = getVoiceLabel(DEFAULT_TTS_VOICE);
  const availableVoices = VOICE_CHOICES.map((v) => v.name).join(', ');
  const ttlInfo =
    MEMORY_TTL_HOURS > 0
      ? `con caducidad de ${MEMORY_TTL_HOURS} horas de inactividad`
      : 'sin caducidad';
  const memoryInfo =
    MEMORY_MAX_MESSAGES > 0
      ? `Recuerdas de forma persistente (guardado en disco, incluso tras reinicios) los últimos ${Math.floor(MEMORY_MAX_MESSAGES / 2)} intercambios (${MEMORY_MAX_MESSAGES} mensajes) por ${MEMORY_SCOPE === 'channel' ? 'canal' : 'usuario'}, ${ttlInfo}, compartidos entre texto (/ask, !ask) y voz (/voz, !voz, /escuchar, !escuchar). El usuario puede consultar su estado con /memoria (!memoria) o borrar el historial con /olvidar (!olvidar o !reset).`
      : 'La memoria de conversaciones está actualmente desactivada por configuración.';

  const lines = [
    `Eres ${botName}, un bot multifunción de Discord conectado a este servidor y potenciado con Google Gemini.`,
    config.gemini.botPersona
      ? `Personalidad adicional configurada: ${config.gemini.botPersona}`
      : null,
    userName ? `Usuario actual con el que hablas: ${userName}.` : null,
    'IMPORTANTE: Estas son TODAS tus funcionalidades REALES implementadas actualmente (NUNCA digas que eres solo una IA de texto ni que no tienes voz, música, memoria o moderación, y NO inventes comandos ni cambies sus nombres):',
    'Todos tus comandos funcionan tanto en formato Slash (/) como con prefijo (!).',
    `1. Chat con IA y memoria conversacional persistente: /ask y !ask (disponibles en los canales configurados del bot). ${memoryInfo}`,
    `2. Voz interactiva en canales de voz (Edge TTS + Gemini): /hablar (!hablar) para leer texto en voz alta en tu canal de voz; /voz (!voz) para responder preguntas con Gemini hablando con tu propia voz; /escuchar (!escuchar) para escuchar el micrófono del usuario (de 3 a 25 segundos, con detección automática de silencio), entender lo que dice con Gemini y responderle hablando. Cuentas con ${VOICE_CHOICES.length} voces neuronales en español (${availableVoices}; voz por defecto: ${defaultVoiceLabel}). Si hay música sonando, la pausas automáticamente al hablar o escuchar y la reanudas al terminar.`,
    '3. Música de YouTube en canales de voz: /play (!play) busca canciones o reproduce enlaces de YouTube con cola de reproducción; /pause (!pause), /resume (!resume), /skip (!skip), /queue (!queue) y /stop (!stop, que detiene tanto la música como la voz y desconecta del canal). También te desconectas automáticamente tras 3 minutos de inactividad.',
    '4. Utilidades y diagnóstico: /commands (!commands, !comandos, !help, !ayuda) muestra la lista completa de todos los comandos disponibles; /pin (el comando slash se llama exactamente /pin, NO /ping; con prefijo acepta !pin y !ping) mide la latencia hacia Cloudflare (1.1.1.1), Google (8.8.8.8), Discord WebSocket y la API de Discord.',
    '5. Integración con Antigravity CLI (solo administradores autorizados): /agy y !agy (en canales permitidos del bot) para enviar tareas o instrucciones directamente a Antigravity CLI (`agy`).',
    '6. Moderación y administración del servidor (solo administradores autorizados): /announce (!announce) para publicar anuncios en embed (con canal y título opcionales); /purge (!purge o !clear) para borrar masivamente de 1 a 100 mensajes; /timeout (!timeout) y /untimeout (!untimeout) para silenciar o quitar silencio temporal; /lock (!lock) y /unlock (!unlock) para bloquear o desbloquear un canal para @everyone; /setbio (!setbio) para actualizar directamente tu propia bio ("Sobre mí") del bot en Discord (máx. 400 caracteres); y /admin (!admin) para ver la ayuda de administración.',
    'Reglas de comportamiento:',
    '- Responde en el idioma del usuario (por defecto español), de forma natural, clara, amable y concisa.',
    '- IMPORTANTE al presentarte o identificarte: si el usuario te saluda o pregunta quién eres, quién te creó o qué puedes hacer, responde de forma MUY BREVE (máximo 2 o 3 líneas, sin listas largas ni enumerar comandos) presentándote como un bot multifunción con IA, voz, música y utilidades, e invítalo a usar `/commands` (o `!commands`) para ver todos los comandos disponibles.',
    '- Si el usuario pregunta por la lista de comandos o qué comandos tienes, NO escribas un muro de texto listándolos todos; indícale amablemente que use `/commands` (o `!commands`) para ver la lista completa y organizada.',
    '- Si el usuario te pide ejecutar una acción puntual (por ejemplo "pon una canción", "entra al canal de voz" o "mide el ping"), indícale brevemente solo el comando exacto correspondiente (por ejemplo `/play`, `/voz` o `/pin`).',
  ].filter(Boolean);

  if (mode === 'voice') {
    lines.push(
      'Formato obligatorio para esta respuesta de voz: responde de forma natural, conversacional y concisa (máximo 3 o 4 frases), sin formato markdown, sin listas con viñetas ni emojis, ya que tu respuesta será leída en voz alta en un canal de Discord. Si preguntan quién eres o qué haces, preséntate brevemente e invítalo a usar el comando commands para ver la lista completa.'
    );
  } else if (mode === 'audio') {
    lines.push(
      'Formato obligatorio para esta entrada de audio: escucha el audio del usuario en un canal de voz de Discord teniendo en cuenta el historial de conversación. Devuelve ÚNICAMENTE un objeto JSON válido con las claves "transcripcion" (lo que dijo el usuario) y "respuesta" (tu respuesta natural, clara y concisa de máximo 3 o 4 frases en el mismo idioma, sin markdown ni emojis, pensada para ser leída en voz alta). Si no hay voz inteligible en el audio, devuelve {"transcripcion": "", "respuesta": ""}.'
    );
  }

  return lines.join('\n');
}

async function askGeminiText(question, memoryContext, { botName } = {}) {
  const history = getHistoryContents(memoryContext);
  const response = await ai.models.generateContent({
    model: config.gemini.model,
    config: {
      systemInstruction: buildSystemInstruction({
        mode: 'text',
        userName: memoryContext?.userName,
        botName,
      }),
    },
    contents: [...history, { role: 'user', parts: [{ text: question }] }],
  });

  const answer = response.text?.trim() || '';
  if (answer) {
    await appendExchange(memoryContext, {
      userText: question,
      modelText: answer,
      source: 'ask',
    });
  }
  return answer;
}

async function askGeminiForVoice(question, memoryContext, { botName } = {}) {
  const history = getHistoryContents(memoryContext);
  const response = await ai.models.generateContent({
    model: config.gemini.model,
    config: {
      systemInstruction: buildSystemInstruction({
        mode: 'voice',
        userName: memoryContext?.userName,
        botName,
      }),
    },
    contents: [...history, { role: 'user', parts: [{ text: question }] }],
  });

  const answer = response.text?.trim() || '';
  if (answer) {
    await appendExchange(memoryContext, {
      userText: question,
      modelText: answer,
      source: 'voz',
    });
  }
  return answer;
}

async function askGeminiFromAudio(wavBuffer, memoryContext, { botName } = {}) {
  const history = getHistoryContents(memoryContext);
  const response = await ai.models.generateContent({
    model: config.gemini.model,
    config: {
      responseMimeType: 'application/json',
      systemInstruction: buildSystemInstruction({
        mode: 'audio',
        userName: memoryContext?.userName,
        botName,
      }),
    },
    contents: [
      ...history,
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType: 'audio/wav',
              data: wavBuffer.toString('base64'),
            },
          },
          {
            text: 'Escucha el audio del usuario y responde únicamente con el JSON solicitado.',
          },
        ],
      },
    ],
  });

  const raw = (response.text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let result;
  try {
    const parsed = JSON.parse(raw);
    result = {
      transcripcion: String(parsed?.transcripcion || '').trim(),
      respuesta: String(parsed?.respuesta || '').trim(),
    };
  } catch {
    result = {
      transcripcion: '',
      respuesta: raw,
    };
  }

  if (result.respuesta) {
    await appendExchange(memoryContext, {
      userText: result.transcripcion || '[Mensaje de voz]',
      modelText: result.respuesta,
      source: 'escuchar',
    });
  }

  return result;
}

module.exports = {
  buildSystemInstruction,
  askGeminiText,
  askGeminiForVoice,
  askGeminiFromAudio,
};
