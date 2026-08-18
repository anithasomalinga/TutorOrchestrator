const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const PROXY_URL = 'https://openrouter.ai/api/v1/chat/completions';
const MODEL = 'qwen/qwen3-8b';
const DEFAULT_GEMINI_MODEL = 'gemini-2.0-flash';
const AGENTS = {
  science: 'Science Scout',
  math: 'Math Coach',
  english: 'English Guide'
};
const SUBJECT_RULES = {
  science: 'Only explain science, nature, experiments, health, space, or living things. Do not solve math or English work.',
  math: 'Only solve or explain math, numbers, measurement, shapes, patterns, or logic. Do not answer science or English work.',
  english: 'Only help with reading, writing, spelling, grammar, vocabulary, or stories. Do not solve science or math work.'
};
const publicDir = path.join(__dirname, 'public');

function createOrchestratorPrompt(prompt, enabledAgents) {
  const enabled = enabledAgents.filter((agent) => Object.hasOwn(AGENTS, agent));
  return [
    'You are the Tutor Orchestrator. Route the child\'s request to the enabled subject agents below.',
    'This is one model call. Simulate each agent as one separate turn in the returned JSON.',
    'Choose only agents that are relevant to the request. Never make an agent do another agent\'s subject.',
    `Enabled agents: ${enabled.join(', ') || 'none'}`,
    ...enabled.map((agent) => `${agent} (${AGENTS[agent]}): ${SUBJECT_RULES[agent]}`),
    'Return JSON only, with this exact shape: {"turns":[{"agent":"science|math|english","label":"short trace label","response":"kid-friendly answer"}]}',
    'Keep each response under 900 characters. Use plain text, warm language, and helpful explanations.',
    'Do not include markdown fences, extra keys, planning text, or responses from disabled agents.',
    `Child's request: ${prompt}`
  ].join('\n');
}

function parseModelJson(content) {
  const text = String(content || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
  try {
    return JSON.parse(text);
  } catch {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(text.slice(start, end + 1));
    throw new Error('The orchestrator returned invalid JSON.');
  }
}

function validateTurns(payload, enabledAgents) {
  if (!payload || !Array.isArray(payload.turns) || payload.turns.length > enabledAgents.length) {
    throw new Error('The orchestrator returned an invalid response shape.');
  }
  const seen = new Set();
  return payload.turns.map((turn) => {
    if (!turn || !Object.hasOwn(AGENTS, turn.agent) || !enabledAgents.includes(turn.agent) || seen.has(turn.agent)) {
      throw new Error('The orchestrator returned an invalid agent trace.');
    }
    const response = String(turn.response || '').trim();
    const label = String(turn.label || 'Ready to help').trim();
    if (!response || response.length > 900 || label.length > 100) {
      throw new Error('The orchestrator returned an oversized or empty agent response.');
    }
    seen.add(turn.agent);
    return { agent: turn.agent, label, response };
  });
}

function normalizeApiKey(value) {
  return String(value || '').trim().replace(/^Bearer\s+/i, '').replace(/^['"]|['"]$/g, '').trim();
}

function configuredProviders(config = {}) {
  if (Array.isArray(config)) return config.filter(Boolean);
  const providers = [];
  const openRouterKey = normalizeApiKey(config.openRouterKey ?? process.env.OPENROUTER_API_KEY);
  const geminiKey = normalizeApiKey(config.geminiKey ?? process.env.GEMINI_API_KEY);
  if (openRouterKey) {
    providers.push({
      type: 'openrouter',
      name: 'OpenRouter',
      key: openRouterKey,
      endpoint: config.openRouterEndpoint || process.env.OPENROUTER_ENDPOINT || PROXY_URL,
      model: config.openRouterModel || process.env.OPENROUTER_MODEL || MODEL
    });
  }
  if (geminiKey) {
    providers.push({
      type: 'gemini',
      name: 'Gemini',
      key: geminiKey,
      endpoint: config.geminiEndpoint || process.env.GEMINI_ENDPOINT || 'https://generativelanguage.googleapis.com/v1beta',
      model: config.geminiModel || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL
    });
  }
  return providers;
}

function retryableStatus(status) {
  return status === 401 || status === 403 || status === 408 || status === 429 || status >= 500;
}

function responseDetail(data) {
  return data?.error?.message || data?.error?.status || data?.message || data?.error || '';
}

class ProviderRequestError extends Error {
  constructor(message, retryable) {
    super(message);
    this.retryable = retryable;
  }
}

async function requestProvider(provider, prompt, enabledAgents, fetchImpl) {
  let parsedUrl;
  try {
    parsedUrl = new URL(provider.endpoint);
  } catch {
    throw new ProviderRequestError(`The ${provider.name} endpoint must be a valid HTTPS URL.`, false);
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new ProviderRequestError(`The ${provider.name} endpoint must use HTTPS.`, false);
  }

  const orchestratorPrompt = createOrchestratorPrompt(prompt, enabledAgents);
  let requestUrl = provider.endpoint;
  let requestHeaders = { 'Content-Type': 'application/json' };
  let requestBody;
  if (provider.type === 'gemini') {
    requestUrl = `${provider.endpoint.replace(/\/$/, '')}/models/${encodeURIComponent(provider.model)}:generateContent`;
    requestHeaders['x-goog-api-key'] = provider.key;
    requestBody = { contents: [{ role: 'user', parts: [{ text: orchestratorPrompt }] }], generationConfig: { maxOutputTokens: 1200 } };
  } else {
    requestHeaders.Authorization = `Bearer ${provider.key}`;
    requestBody = { model: provider.model, messages: [{ role: 'user', content: orchestratorPrompt }] };
  }

  let response;
  try {
    response = await fetchImpl(requestUrl, { method: 'POST', headers: requestHeaders, body: JSON.stringify(requestBody), signal: AbortSignal.timeout(15000) });
  } catch (error) {
    throw new ProviderRequestError(`${provider.name} request failed: ${error.message || 'network error'}`, true);
  }
  let data = {};
  if (!response.ok) {
    try { data = await response.json(); } catch {}
    const detail = responseDetail(data) || `request failed (${response.status})`;
    throw new ProviderRequestError(`${provider.name} rejected the request: ${detail}`, retryableStatus(response.status));
  }
  try {
    data = await response.json();
  } catch {
    throw new ProviderRequestError(`${provider.name} returned invalid JSON.`, false);
  }
  const content = provider.type === 'gemini'
    ? data?.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('')
    : data?.choices?.[0]?.message?.content;
  return { content, provider };
}

async function orchestrate({ prompt, enabledAgents = Object.keys(AGENTS), providerConfig, fetchImpl = fetch }) {
  const cleanPrompt = String(prompt || '').trim();
  const cleanAgents = [...new Set(enabledAgents)].filter((agent) => Object.hasOwn(AGENTS, agent));
  if (!cleanPrompt || cleanPrompt.length > 2000) throw new Error('Please enter a question up to 2,000 characters.');
  if (!cleanAgents.length) throw new Error('Turn on at least one subject agent.');
  const providers = configuredProviders(providerConfig);
  if (!providers.length) throw new Error('No LLM providers are configured. Set OPENROUTER_API_KEY or GEMINI_API_KEY on the server.');
  let responseData;
  let connection;
  let lastError;
  for (let index = 0; index < providers.length; index += 1) {
    const candidate = providers[index];
    try {
      responseData = (await requestProvider(candidate, cleanPrompt, cleanAgents, fetchImpl)).content;
      connection = { provider: candidate.name, model: candidate.model, endpoint: candidate.endpoint, keySource: 'Server-configured provider key' };
      break;
    } catch (error) {
      lastError = error;
      if (!error.retryable || index === providers.length - 1) break;
    }
  }
  if (!connection) throw new Error(`Configured LLM providers failed. ${lastError.message}`);
  const turns = validateTurns(parseModelJson(responseData), cleanAgents);
  return {
    prompt: cleanPrompt,
    turns,
    enabledAgents: cleanAgents,
    connection
  };
}

function sendJson(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
      if (body.length > 10000) reject(new Error('Request is too large.'));
    });
    request.on('end', () => resolve(JSON.parse(body || '{}')));
    request.on('error', reject);
  });
}

function serveStatic(request, response) {
  const requested = request.url === '/' ? '/index.html' : request.url;
  const filePath = path.normalize(path.join(publicDir, requested));
  if (!filePath.startsWith(publicDir)) return sendJson(response, 404, { error: 'Not found.' });
  fs.readFile(filePath, (error, content) => {
    if (error) return sendJson(response, 404, { error: 'Not found.' });
    const type = filePath.endsWith('.css') ? 'text/css' : filePath.endsWith('.js') ? 'text/javascript' : 'text/html';
    response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
    response.end(content);
  });
}

function createServer({ fetchImpl = fetch } = {}) {
  return http.createServer(async (request, response) => {
    if (request.method === 'POST' && request.url === '/api/chat') {
      try {
        const body = await readBody(request);
        const result = await orchestrate({ ...body, fetchImpl });
        return sendJson(response, 200, result);
      } catch (error) {
        return sendJson(response, 400, { error: error.message || 'Something went wrong.' });
      }
    }
    if (request.method === 'GET') return serveStatic(request, response);
    return sendJson(response, 405, { error: 'Method not allowed.' });
  });
}

if (require.main === module) {
  createServer().listen(PORT, () => console.log(`Tutor Orchestrator is ready at http://localhost:${PORT}`));
}

module.exports = { AGENTS, MODEL, PROXY_URL, createOrchestratorPrompt, createServer, orchestrate, parseModelJson, validateTurns };
