const form = document.querySelector('#chat-form');
const promptInput = document.querySelector('#prompt');
const conversation = document.querySelector('#conversation');
const errorBox = document.querySelector('#error');
const sendButton = document.querySelector('#send-button');
const agentNames = { science: 'Science Scout', math: 'Math Coach', english: 'English Guide' };
const agentLetters = { science: 'S', math: 'M', english: 'Aa' };
const connectionStatus = document.querySelector('#connection-status');

function showConnectionStatus(text, connected = false) {
  connectionStatus.className = `connection-status ${connected ? 'connected' : ''}`;
  connectionStatus.querySelector('span:last-child').textContent = text;
}

promptInput.focus();

function addMessage(kind, name, text, agent, label) {
  const message = document.createElement('article');
  message.className = `message ${kind} ${agent || ''}`;
  const traceLabel = agent ? `RESPONDING AGENT: ${name}${label ? ` · ${label}` : ''}` : label;
  message.innerHTML = `<div class="message-avatar">${agent ? agentLetters[agent] : 'You'}</div><div class="message-body"><p class="message-name">${name}</p>${traceLabel ? `<p class="trace-label">${traceLabel}</p>` : ''}<p class="message-text"></p></div>`;
  message.querySelector('.message-text').textContent = text;
  conversation.append(message);
}

function setLoading(isLoading) {
  sendButton.disabled = isLoading;
  sendButton.querySelector('span:first-child').textContent = isLoading ? 'Thinking...' : 'Send question';
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const prompt = promptInput.value.trim();
  const enabledAgents = [...document.querySelectorAll('input[name="agent"]:checked')].map((input) => input.value);
  if (!prompt || !enabledAgents.length) return;
  errorBox.hidden = true;
  conversation.querySelector('.welcome')?.remove();
  addMessage('user', 'You', prompt);
  promptInput.value = '';
  setLoading(true);
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, enabledAgents })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'The tutor could not answer right now.');
    showConnectionStatus(`${result.connection.provider} connected · ${result.connection.model}`, true);
    addMessage('orchestrator', 'Orchestrator', `I asked ${result.turns.length} helper${result.turns.length === 1 ? '' : 's'} to think about that.`, null, 'ROUTING COMPLETE');
    result.turns.forEach((turn) => addMessage('agent', agentNames[turn.agent], turn.response, turn.agent, turn.label));
    conversation.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    setLoading(false);
    promptInput.focus();
  }
});
