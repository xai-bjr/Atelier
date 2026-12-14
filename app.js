import { initBackground } from './three-bg.js';

const DEFAULT_CONFIG = {
  groqApiKey: '',
  ollamaHost: 'http://localhost:11434',
  systemPrompt: 'You are a helpful, concise assistant.',
};

const state = {
  config: { ...DEFAULT_CONFIG, ...JSON.parse(localStorage.getItem('atelier.config') || '{}') },
  conversations: JSON.parse(localStorage.getItem('atelier.conversations') || '[]'),
  activeId: null,
  streaming: false,
  abortController: null,
  provider: 'none',
  models: [],
};

const $ = (sel) => document.querySelector(sel);
const transcriptEl = $('#transcript');
const inputEl = $('#input');
const sendBtn = $('#send');
const convListEl = $('#conversation-list');
const modelSelectEl = $('#model-select');
const titleEl = $('#conversation-title');
const providerLabel = $('#provider-label');
const providerDot = $('#provider-status .dot');

const saveConfig = () => localStorage.setItem('atelier.config', JSON.stringify(state.config));
const saveConversations = () => localStorage.setItem('atelier.conversations', JSON.stringify(state.conversations));

// ---------- Provider detection ----------
async function detectProvider() {
  try {
    const res = await fetch(`${state.config.ollamaHost}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    if (res.ok) {
      const data = await res.json();
      const ollamaModels = (data.models || []).map((m) => ({
        provider: 'ollama', id: m.name, label: m.name,
      }));
      if (ollamaModels.length) {
        state.provider = 'ollama';
        state.models = ollamaModels;
        setProviderStatus('online', `Ollama · ${ollamaModels.length} models`);
        populateModels();
        return;
      }
    }
  } catch (_) { /* not running */ }

  if (state.config.groqApiKey) {
    state.provider = 'groq';
    state.models = [
      { provider: 'groq', id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B' },
      { provider: 'groq', id: 'llama-3.1-8b-instant',    label: 'Llama 3.1 8B' },
      { provider: 'groq', id: 'mixtral-8x7b-32768',       label: 'Mixtral 8x7B' },
    ];
    setProviderStatus('online', 'Groq');
    populateModels();
    return;
  }

  setProviderStatus('error', 'No provider');
}

function setProviderStatus(cls, text) {
  providerDot.className = `dot ${cls}`;
  providerLabel.textContent = text;
}

function populateModels() {
  modelSelectEl.innerHTML = '';
  for (const m of state.models) {
    const opt = document.createElement('option');
    opt.value = `${m.provider}:${m.id}`;
    opt.textContent = m.label;
    modelSelectEl.appendChild(opt);
  }
}

function currentModel() {
  const val = modelSelectEl.value;
  const [provider, id] = (val || '').split(':');
  return state.models.find((m) => m.provider === provider && m.id === id) || state.models[0];
}

// ---------- Conversations ----------
function newConversation() {
  const convo = {
    id: crypto.randomUUID(),
    title: 'Untitled',
    messages: [],
    createdAt: Date.now(),
  };
  state.conversations.unshift(convo);
  state.activeId = convo.id;
  saveConversations();
  renderSidebar();
  renderTranscript();
  titleEl.textContent = convo.title;
  inputEl.focus();
}

function activeConversation() {
  return state.conversations.find((c) => c.id === state.activeId);
}

function selectConversation(id) {
  state.activeId = id;
  renderSidebar();
  renderTranscript();
  titleEl.textContent = activeConversation()?.title || 'Untitled';
}

function deleteConversation(id) {
  state.conversations = state.conversations.filter((c) => c.id !== id);
  if (state.activeId === id) {
    state.activeId = state.conversations[0]?.id || null;
    if (!state.activeId) return newConversation();
  }
  saveConversations();
  renderSidebar();
  renderTranscript();
}

function renderSidebar() {
  convListEl.innerHTML = '';
  for (const c of state.conversations) {
    const el = document.createElement('div');
    el.className = `convo-item ${c.id === state.activeId ? 'active' : ''}`;
    const title = document.createElement('span');
    title.textContent = c.title || 'Untitled';
    const del = document.createElement('button');
    del.className = 'convo-delete';
    del.textContent = '×';
    del.onclick = (e) => { e.stopPropagation(); deleteConversation(c.id); };
    el.appendChild(title);
    el.appendChild(del);
    el.onclick = () => selectConversation(c.id);
    convListEl.appendChild(el);
  }
}

// ---------- Rendering ----------
function renderTranscript() {
  const c = activeConversation();
  if (!c || c.messages.length === 0) {
    transcriptEl.innerHTML = `
      <div class="empty">
        <h2>What would you like to work on?</h2>
        <p>Add your Groq key in Settings, or start Ollama locally for free unlimited inference.</p>
      </div>`;
    return;
  }
  transcriptEl.innerHTML = '';
  for (const m of c.messages) transcriptEl.appendChild(renderMessage(m));
  scrollToBottom();
}

function renderMessage(m) {
  const el = document.createElement('div');
  el.className = `message ${m.role}`;
  const role = document.createElement('div');
  role.className = 'role';
  role.textContent = m.role === 'user' ? 'You' : 'Assistant';
  const content = document.createElement('div');
  content.className = 'content';
  content.innerHTML = renderMarkdown(m.content || '');
  el.appendChild(role);
  el.appendChild(content);
  return el;
}

function scrollToBottom() {
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

// ---------- Markdown ----------
function escapeHtml(s) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function renderMarkdown(text) {
  if (!text) return '';
  const codeBlocks = [];
  let s = text.replace(/```(\w*)\n([\s\S]*?)```/g, (_, _lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(`<pre><code>${escapeHtml(code.trim())}</code></pre>`);
    return `\u0000C${idx}\u0000`;
  });
  s = escapeHtml(s);
  s = s.replace(/`([^`]+)`/g, '<code>$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(?<!\*)\*([^*]+)\*(?!\*)/g, '<em>$1</em>');
  s = s.replace(/^### (.+)$/gm, '<h3>$1</h3>');
  s = s.replace(/^## (.+)$/gm, '<h2>$1</h2>');
  s = s.replace(/^# (.+)$/gm, '<h1>$1</h1>');
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  s = s.replace(/^[-*] (.+)$/gm, '<li>$1</li>');
  s = s.replace(/(<li>.*<\/li>\n?)+/g, (m) => `<ul>${m}</ul>`);
  s = s.split(/\n\n+/).map((p) => {
    if (/^<(h\d|ul|ol|pre|blockquote)/.test(p.trim())) return p;
    return `<p>${p.replace(/\n/g, '<br>')}</p>`;
  }).join('');
  s = s.replace(/\u0000C(\d+)\u0000/g, (_, i) => codeBlocks[Number(i)]);
  return s;
}

// ---------- Streaming ----------
async function sendMessage() {
  const text = inputEl.value.trim();
  if (!text || state.streaming) return;

  let convo = activeConversation();
  if (!convo) { newConversation(); convo = activeConversation(); }

  convo.messages.push({ role: 'user', content: text });
  if (convo.messages.length === 1) {
    convo.title = text.slice(0, 40) + (text.length > 40 ? '…' : '');
    titleEl.textContent = convo.title;
  }
  inputEl.value = '';
  autoResize();
  saveConversations();
  renderSidebar();
  renderTranscript();

  const assistantMsg = { role: 'assistant', content: '' };
  convo.messages.push(assistantMsg);
  const msgEl = renderMessage(assistantMsg);
  transcriptEl.appendChild(msgEl);
  const contentEl = msgEl.querySelector('.content');
  contentEl.innerHTML = '<span class="cursor"></span>';
  scrollToBottom();

  state.streaming = true;
  sendBtn.disabled = true;
  state.abortController = new AbortController();

  try {
    const model = currentModel();
    if (!model) throw new Error('No model available — open Settings to add a Groq key or start Ollama.');
    if (model.provider === 'ollama') await streamOllama(model, convo, assistantMsg, contentEl);
    else                            await streamGroq(model, convo, assistantMsg, contentEl);
  } catch (err) {
    if (err.name !== 'AbortError') {
      assistantMsg.content += `\n\n_Error: ${err.message}_`;
      contentEl.innerHTML = renderMarkdown(assistantMsg.content);
    }
  } finally {
    state.streaming = false;
    sendBtn.disabled = false;
    state.abortController = null;
    saveConversations();
    renderSidebar();
  }
}

function buildMessages(convo) {
  const out = [];
  if (state.config.systemPrompt) out.push({ role: 'system', content: state.config.systemPrompt });
  for (const m of convo.messages) if (m.content) out.push({ role: m.role, content: m.content });
  return out;
}

async function streamOllama(model, convo, assistantMsg, contentEl) {
  const res = await fetch(`${state.config.ollamaHost}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: model.id, messages: buildMessages(convo), stream: true }),
    signal: state.abortController.signal,
  });
  if (!res.ok) throw new Error(`Ollama ${res.status}: ${await res.text()}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      try {
        const j = JSON.parse(line);
        if (j.message?.content) {
          assistantMsg.content += j.message.content;
          updateStreamingContent(contentEl, assistantMsg.content);
        }
      } catch (_) {}
    }
  }
}

async function streamGroq(model, convo, assistantMsg, contentEl) {
  if (!state.config.groqApiKey) throw new Error('Missing Groq API key — open Settings.');
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${state.config.groqApiKey}`,
    },
    body: JSON.stringify({ model: model.id, messages: buildMessages(convo), stream: true }),
    signal: state.abortController.signal,
  });
  if (!res.ok) throw new Error(`Groq ${res.status}: ${await res.text()}`);

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const t = line.trim();
      if (!t.startsWith('data:')) continue;
      const data = t.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        const delta = j.choices?.[0]?.delta?.content;
        if (delta) {
          assistantMsg.content += delta;
          updateStreamingContent(contentEl, assistantMsg.content);
        }
      } catch (_) {}
    }
  }
}

function updateStreamingContent(contentEl, content) {
  contentEl.innerHTML = renderMarkdown(content) + '<span class="cursor"></span>';
  scrollToBottom();
}

// ---------- Input ----------
function autoResize() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 240) + 'px';
}
inputEl.addEventListener('input', autoResize);
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    sendMessage();
  }
});
sendBtn.addEventListener('click', sendMessage);

// ---------- Settings ----------
const settingsModal = $('#settings-modal');
function openSettings() {
  $('#groq-key').value = state.config.groqApiKey || '';
  $('#ollama-host').value = state.config.ollamaHost || '';
  $('#system-prompt').value = state.config.systemPrompt || '';
  settingsModal.classList.remove('hidden');
}
function closeSettings() { settingsModal.classList.add('hidden'); }

$('#settings-btn').addEventListener('click', openSettings);
$('#settings-cancel').addEventListener('click', closeSettings);
$('#settings-save').addEventListener('click', async () => {
  state.config.groqApiKey = $('#groq-key').value.trim();
  state.config.ollamaHost = $('#ollama-host').value.trim() || 'http://localhost:11434';
  state.config.systemPrompt = $('#system-prompt').value.trim();
  saveConfig();
  closeSettings();
  await detectProvider();
});

// Close modal on Escape
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !settingsModal.classList.contains('hidden')) closeSettings();
});

// ---------- Misc ----------
$('#new-chat').addEventListener('click', newConversation);

titleEl.addEventListener('blur', () => {
  const c = activeConversation();
  if (c) {
    c.title = titleEl.textContent.trim() || 'Untitled';
    saveConversations();
    renderSidebar();
  }
});
titleEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); titleEl.blur(); }
});

// ---------- Boot ----------
async function boot() {
  initBackground();
  await detectProvider();
  if (state.conversations.length === 0) newConversation();
  else {
    state.activeId = state.conversations[0].id;
    renderSidebar();
    renderTranscript();
    titleEl.textContent = activeConversation()?.title || 'Untitled';
  }
  inputEl.focus();
}
boot();
