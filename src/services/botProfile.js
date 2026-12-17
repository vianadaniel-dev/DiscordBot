async function updateBotBio(client, rawDescription) {
  const description = String(rawDescription || '').replace(/\\n/g, '\n').trim();
  if (!description) {
    return { error: 'La descripción no puede estar vacía.' };
  }
  if (description.length > 400) {
    return {
      error: `La descripción excede el límite de Discord (${description.length}/400 caracteres).`,
    };
  }
  if (!client?.application) {
    return { error: 'No se pudo obtener la aplicación del bot.' };
  }
  await client.application.fetch();
  await client.application.edit({ description });
  return { description };
}

module.exports = {
  updateBotBio,
};
