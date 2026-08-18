# BrightBridge Tutor Orchestrator

A kid-friendly tutor team that routes each question to the relevant Science Scout, Math Coach, and English Guide. It runs as one Node.js server: the same process serves the web app and makes the single model request.

## Run locally

Requirements: Node.js 18 or newer.

Use this command for local development:

```bash
npm start
```

Open http://localhost:3000.

Run the focused tests with:

```bash
npm test
```

## Deploy to Render

Render can run the complete application because this project uses one Node.js web service for both the frontend and `/api/chat` backend.

1. Push the repository to GitHub and create a new **Web Service** in Render.
2. Connect the GitHub repository and select the `main` branch.
3. Use these service settings:

	- **Runtime:** Node
	- **Build command:** `npm install`
	- **Start command:** `npm start`
	- **Instance type:** Free or another plan that fits your usage

4. Add the provider keys under **Environment Variables** in Render:

	```text
	OPENROUTER_API_KEY=your-new-openrouter-key
	GEMINI_API_KEY=your-new-gemini-key
	OPENROUTER_MODEL=qwen/qwen3-8b
	```

	`GEMINI_API_KEY` is optional, but configuring it enables fallback when OpenRouter is unavailable. Keep the keys in Render's environment settings; never commit them to the repository or put them in `public/`.

5. Click **Create Web Service**. Render provides a public URL such as `https://your-service-name.onrender.com`.
6. Open that URL to use the tutor. After changing environment variables, trigger a new deploy so the running service receives them.

You can test the deployed backend with:

```bash
curl -X POST "https://your-service-name.onrender.com/api/chat" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"Why is the sky blue?","enabledAgents":["science"]}'
```

On Render's free plan, the service may sleep when idle. The first request after inactivity can take longer while the service wakes up.

## How orchestration works

Each submitted question makes one model request. The server tries configured providers in order and may make another request when a provider's credentials, quota, rate limit, network, or availability fails. The model is instructed to act as the orchestrator and return an ordered JSON trace containing only relevant enabled agents. The server validates the response before the browser displays it, including the agent name, toggle state, duplicate turns, and response length. A Science Scout cannot be displayed as a Math Coach, and no agent is asked to do another subject's work.

The three toggles control which agents may respond. Agents that are off or irrelevant are skipped. There are no separate backend servers and no per-subject model calls.

## Provider configuration

The server uses only server-side credentials. Set one or both of these environment variables before starting the server:

- `OPENROUTER_API_KEY` enables OpenRouter first. Its default endpoint is `https://openrouter.ai/api/v1/chat/completions` and its default model is `qwen/qwen3-8b`.
- `GEMINI_API_KEY` enables Gemini as the next provider. Its default model is `gemini-2.0-flash`.

Override defaults when free-tier model availability changes with `OPENROUTER_ENDPOINT`, `OPENROUTER_MODEL`, `GEMINI_ENDPOINT`, and `GEMINI_MODEL`. Providers are attempted in OpenRouter-then-Gemini order. The next provider is tried for HTTP 401, 403, 408, 429, 5xx, network, or timeout failures. Invalid request/model configuration and invalid model output stop immediately. If no provider key is configured, the server returns a setup error instead of making an unauthenticated request.

Free-tier quotas, model names, and availability are controlled by each provider and can change. Keep these keys in deployment environment variables or a secrets manager; do not commit them or expose them in browser code.
