const test = require('node:test');
const assert = require('node:assert/strict');
const { MODEL, orchestrate, validateTurns } = require('../server');

test('uses an active OpenRouter free model by default', () => {
  assert.equal(MODEL, 'qwen/qwen3-8b:free');
});

function mockFetch(content, status = 200) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return { ok: status >= 200 && status < 300, status, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  return { fetchImpl, calls };
}

test('makes exactly one model call and preserves the ordered trace', async () => {
  const mock = mockFetch(JSON.stringify({ turns: [
    { agent: 'math', label: 'Numbers first', response: '3 times 4 makes 12.' },
    { agent: 'english', label: 'Word helper', response: 'The word twelve starts with t.' }
  ] }));
  const result = await orchestrate({ prompt: 'What is 3 times 4 and how do I spell it?', enabledAgents: ['science', 'math', 'english'], providerConfig: [{ type: 'openrouter', name: 'OpenRouter', key: 'openrouter-key', endpoint: 'https://openrouter.example/v1/chat/completions', model: 'free-model' }], fetchImpl: mock.fetchImpl });
  assert.equal(mock.calls.length, 1);
  assert.deepEqual(result.turns.map((turn) => turn.agent), ['math', 'english']);
  assert.equal(mock.calls[0].url, 'https://openrouter.example/v1/chat/completions');
  assert.equal(JSON.parse(mock.calls[0].options.body).model, 'free-model');
  assert.equal(mock.calls[0].options.headers.Authorization, 'Bearer openrouter-key');
    assert.deepEqual(result.connection, {
    provider: 'OpenRouter',
    model: 'free-model',
    endpoint: 'https://openrouter.example/v1/chat/completions',
     keySource: 'Server-configured provider key'
  });
});

test('fails over from OpenRouter to Gemini for a retryable provider error', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    if (url.includes('openrouter')) return { ok: false, status: 429, json: async () => ({ error: { message: 'quota exceeded' } }) };
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: '{"turns":[{"agent":"science","label":"Nature check","response":"Plants need light."}]}' }] } }] }) };
  };
  const result = await orchestrate({
    prompt: 'Why do plants need light?',
    enabledAgents: ['science'],
    providerConfig: [
      { type: 'openrouter', name: 'OpenRouter', key: 'openrouter-key', endpoint: 'https://openrouter.example/v1/chat/completions', model: 'free-router-model' },
      { type: 'gemini', name: 'Gemini', key: 'gemini-key', endpoint: 'https://gemini.example/v1beta', model: 'free-gemini-model' }
    ],
    fetchImpl
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://gemini.example/v1beta/models/free-gemini-model:generateContent');
  assert.equal(calls[1].options.headers['x-goog-api-key'], 'gemini-key');
  assert.equal(JSON.parse(calls[1].options.body).contents[0].parts[0].text.includes('Why do plants need light?'), true);
  assert.equal(result.connection.provider, 'Gemini');
});

test('does not fail over for a non-retryable model error', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: false, status: 400, json: async () => ({ error: { message: 'model not found' } }) };
  };
  await assert.rejects(
    () => orchestrate({ prompt: 'Help me', enabledAgents: ['english'], providerConfig: [
      { type: 'openrouter', name: 'OpenRouter', key: 'first', endpoint: 'https://openrouter.example/v1/chat/completions', model: 'bad-model' },
      { type: 'gemini', name: 'Gemini', key: 'second', endpoint: 'https://gemini.example/v1beta', model: 'good-model' }
    ], fetchImpl }),
    /OpenRouter rejected.*model not found/
  );
  assert.equal(calls.length, 1);
});

test('rejects disabled, unknown, and duplicate agent turns', () => {
  assert.throws(() => validateTurns({ turns: [{ agent: 'math', response: 'x' }] }, ['science']), /invalid agent trace/);
  assert.throws(() => validateTurns({ turns: [{ agent: 'history', response: 'x' }] }, ['science']), /invalid agent trace/);
  assert.throws(() => validateTurns({ turns: [{ agent: 'science', response: 'x' }, { agent: 'science', response: 'y' }] }, ['science']), /invalid response shape/);
});

test('does not retry when the service fails', async () => {
  const mock = mockFetch('', 503);
  await assert.rejects(() => orchestrate({ prompt: 'Help me', enabledAgents: ['english'], providerConfig: [{ type: 'openrouter', name: 'OpenRouter', key: 'openrouter-key', endpoint: 'https://openrouter.example/v1/chat/completions', model: 'free-model' }], fetchImpl: mock.fetchImpl }), /OpenRouter rejected/);
  assert.equal(mock.calls.length, 1);
});

test('explains when LLM providers are not configured', async () => {
  await assert.rejects(
    () => orchestrate({ prompt: 'Help me', enabledAgents: ['english'], providerConfig: [], fetchImpl: async () => { throw new Error('should not call'); } }),
    /No LLM providers are configured/
  );
});
