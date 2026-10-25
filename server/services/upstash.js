'use strict';

// Miroir Upstash actif seulement si les deux variables sont renseignées.
function remoteFromEnv(env = process.env, fetchFn = globalThis.fetch) {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url, token, fetch: fetchFn } : undefined;
}

// Renvoie call(cmd) : une commande Redis via l'API REST d'Upstash.
function createUpstashCall(remote, { timeoutMs = 5000 } = {}) {
  return async function call(cmd) {
    const res = await remote.fetch(remote.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${remote.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cmd),
      signal: AbortSignal.timeout(timeoutMs), // un Upstash muet ne doit pas bloquer la file ni le démarrage
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = await res.json();
    if (body.error) throw new Error(body.error); // Upstash peut répondre 200 avec { error }
    return body.result;
  };
}

module.exports = { remoteFromEnv, createUpstashCall };
