# BrightBridge Tutor Orchestrator

A kid-friendly tutor team that routes each question to the relevant Science Scout, Math Coach, and English Guide. It runs as one Node.js server: the same process serves the web app and makes the single model request.

## Run it

Requirements: Node.js 18 or newer.

```bash
npm start
```

Open http://localhost:3000.

Run the focused tests with:

```bash
npm test
```

## How orchestration works

Each submitted question makes one model request. The server tries configured providers in order and may make another request when a provider's credentials, quota, rate limit, network, or availability fails. The model is instructed to act as the orchestrator and return an ordered JSON trace containing only relevant enabled agents. The server validates the response before the browser displays it, including the agent name, toggle state, duplicate turns, and response length. A Science Scout cannot be displayed as a Math Coach, and no agent is asked to do another subject's work.

The three toggles control which agents may respond. Agents that are off or irrelevant are skipped. There are no separate backend servers and no per-subject model calls.

## Provider configuration

The server uses only server-side credentials. Set one or both of these environment variables before starting the server:

- `OPENROUTER_API_KEY` enables OpenRouter first. Its default endpoint is `https://openrouter.ai/api/v1/chat/completions` and its default model is `qwen/qwen3-8b:free`.
- `GEMINI_API_KEY` enables Gemini as the next provider. Its default model is `gemini-2.0-flash`.

Override defaults when free-tier model availability changes with `OPENROUTER_ENDPOINT`, `OPENROUTER_MODEL`, `GEMINI_ENDPOINT`, and `GEMINI_MODEL`. Providers are attempted in OpenRouter-then-Gemini order. The next provider is tried for HTTP 401, 403, 408, 429, 5xx, network, or timeout failures. Invalid request/model configuration and invalid model output stop immediately. If no provider key is configured, the server returns a setup error instead of making an unauthenticated request.

Free-tier quotas, model names, and availability are controlled by each provider and can change. Keep these keys in deployment environment variables or a secrets manager; do not commit them or expose them in browser code.
