/*
 * Atelier application module
 * This file is intentionally framework-free. Every operation is local to the
 * browser and data is stored only in localStorage or sent directly to a provider.
 */
let backgroundModule = null;
let backgroundEnabled = true;
let backgroundPaused = false;

// Load decorative rendering separately so chat remains usable if the CDN is offline.
async function loadBackgroundModule() {
  if (backgroundModule) return backgroundModule;
  try {
    backgroundModule = await import('./three-bg.js');
    backgroundModule.setEnabled(backgroundEnabled);
    if (backgroundPaused) backgroundModule.pause();
  } catch (error) {
    console.warn('Atelier background unavailable:', error);
  }
  return backgroundModule;
}

async function initBackground() {
  const module = await loadBackgroundModule();
  module?.initBackground();
}

function pause() {
  backgroundPaused = true;
  backgroundModule?.pause();
}

function resume() {
  backgroundPaused = false;
  backgroundModule?.resume();
}

function setEnabled(value) {
  backgroundEnabled = Boolean(value);
  backgroundModule?.setEnabled(value);
}

// ═══ BOOTSTRAP ═══
/*
 * Bootstraps the application after the DOM exists.
 * It initializes background rendering, provider detection, and first-run state.
 */
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

// ═══ STATE ═══
/*
 * State is kept in memory for fast rendering and persisted separately.
 * This object touches provider results, the active conversation, and streams.
 */
const DEFAULT_CONFIG = {
  groqApiKey: '',
  ollamaHost: 'http://localhost:11434',
  systemPrompt: 'You are a helpful, concise assistant.',
  temperature: 0.7,
  maxTokens: 2048,
  theme: 'auto',
  background: true,
  sound: false,
  fontSize: 'medium',
};

const DEFAULT_PROMPTS = [
  { id: 'code-review', name: 'Code review', type: 'system', content: 'Review this code for correctness, edge cases, maintainability, and security. Explain findings clearly and suggest specific fixes.' },
  { id: 'explain-code', name: 'Explain code', type: 'quick', content: 'Explain this code step by step, including intent, control flow, and important tradeoffs.' },
  { id: 'refactor', name: 'Refactor', type: 'quick', content: 'Refactor this code for clarity and maintainability. Preserve behavior and explain notable changes.' },
  { id: 'write-tests', name: 'Write tests', type: 'quick', content: 'Write focused tests for this code, covering success cases, edge cases, and likely regressions.' },
  { id: 'summarize', name: 'Summarize', type: 'quick', content: 'Summarize the following clearly. Preserve key facts, decisions, uncertainty, and next steps.' },
  { id: 'brainstorm', name: 'Brainstorm', type: 'quick', content: 'Generate a diverse set of practical ideas. Separate promising options and note tradeoffs.' },
];

const state = {
  config: { ...DEFAULT_CONFIG },
  conversations: [],
  activeId: null,
  models: [],
  selectedModel: localStorage.getItem('atelier.selectedModel') || '',
  providerStatus: 'detecting',
  groqError: '',
  streaming: false,
  abortController: null,
  prompts: [...DEFAULT_PROMPTS],
  scrollPositions: {},
  paletteIndex: 0,
  paletteItems: [],
  editingPromptId: null,
};

const transcriptEl = $('#transcript');
const inputEl = $('#input');
const sendBtn = $('#send');
const convListEl = $('#conversation-list');
const modelSelectEl = $('#model-select');
const titleEl = $('#conversation-title');

// ═══ PERSISTENCE ═══
/*
 * Persistence is the only data boundary for conversations and preferences.
 * Invalid stored JSON is handled as empty state instead of crashing the app.
 */
function readJSON(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : fallback;
  } catch (error) {
    console.warn('Could not restore ' + key, error);
    return fallback;
  }
}

function saveConfig() {
  localStorage.setItem('atelier.config', JSON.stringify(state.config));
}

function saveConversations() {
  localStorage.setItem('atelier.conversations', JSON.stringify(state.conversations));
}

function savePrompts() {
  localStorage.setItem('atelier.prompts', JSON.stringify(state.prompts));
}

function restoreState() {
  state.config = { ...DEFAULT_CONFIG, ...readJSON('atelier.config', {}) };
  state.conversations = readJSON('atelier.conversations', []);
  state.prompts = readJSON('atelier.prompts', DEFAULT_PROMPTS);
  state.scrollPositions = readJSON('atelier.scrollPositions', {});
}

function saveScrollPosition() {
  if (!state.activeId) return;
  state.scrollPositions[state.activeId] = transcriptEl.scrollTop;
  localStorage.setItem('atelier.scrollPositions', JSON.stringify(state.scrollPositions));
}

// ═══ PROVIDER DETECTION ═══
/*
 * Detects Ollama at the configured host and discovers Groq known models.
 * The provider status badge and model selector both consume this state.
 */
async function detectProviders() {
  state.models = [];
  state.groqError = '';
  setProviderStatus('detecting', 'Detecting provider…');
  try {
    const response = await fetch(state.config.ollamaHost.replace(/\/$/, '') + '/api/tags', { signal: AbortSignal.timeout(2200) });
    if (response.ok) {
      const data = await response.json();
      const ollamaModels = (data.models || []).map((model) => ({
        provider: 'ollama',
        id: model.name,
        label: model.name,
        size: formatBytes(model.size),
      }));
      state.models.push(...ollamaModels);
    }
  } catch (error) {
    if (location.protocol === 'file:' && state.config.ollamaHost.includes('localhost')) {
      console.info('Ollama file:// hint: OLLAMA_ORIGINS=* ollama serve');
    }
  }

  if (state.config.groqApiKey) {
    try {
      const response = await fetch('https://api.groq.com/openai/v1/models', {
        headers: { Authorization: 'Bearer ' + state.config.groqApiKey },
        signal: AbortSignal.timeout(6000),
      });
      if (!response.ok) {
        state.groqError = await providerErrorMessage(response, 'Groq');
      } else {
        const data = await response.json();
        const groqModels = (data.data || [])
          .filter((model) => model.id)
          .map((model) => ({
            provider: 'groq',
            id: model.id,
            label: model.id,
            size: model.context_window ? formatTokens(model.context_window) + ' context' : '',
          }));
        state.models.push(...groqModels);
        if (!groqModels.length) state.groqError = 'Groq returned no available models.';
      }
    } catch (error) {
      state.groqError = error.name === 'TimeoutError'
        ? 'Groq connection timed out. Check your connection and key.'
        : 'Could not reach Groq. Check your internet connection and try again.';
    }
  }

  if (state.models.length) {
    const providers = [];
    const ollamaCount = state.models.filter((model) => model.provider === 'ollama').length;
    const groqCount = state.models.filter((model) => model.provider === 'groq').length;
    if (ollamaCount) providers.push('Ollama · ' + ollamaCount + ' model(s)');
    if (groqCount) providers.push('Groq · ' + groqCount + ' model(s)');
    setProviderStatus('online', providers.join(' / '));
  } else {
    setProviderStatus('error', state.groqError || 'No provider available');
  }
  populateModels();
  renderModelManager();
}

// Read the provider's error response without ever echoing request headers.
async function providerErrorMessage(response, provider) {
  let detail = '';
  try {
    const body = await response.text();
    const payload = JSON.parse(body);
    detail = payload.error?.message || payload.message || '';
  } catch (error) {
    detail = '';
  }
  if (response.status === 401 || response.status === 403) {
    return provider + ' rejected this API key. Check that it is complete, active, and has model access.';
  }
  return provider + ' returned ' + response.status + (detail ? ': ' + detail : '.');
}

function setProviderStatus(type, text) {
  state.providerStatus = type;
  const status = $('#provider-status');
  status.className = 'provider-status ' + type;
  $('#provider-label').textContent = text;
}

async function testProviderConnection(provider) {
  if (provider === 'ollama') {
    try {
      const response = await fetch(state.config.ollamaHost.replace(/\/$/, '') + '/api/tags', { signal: AbortSignal.timeout(2200) });
      if (!response.ok) throw new Error(await providerErrorMessage(response, 'Ollama'));
      toast('Ollama connection passed', 'success');
    } catch (error) {
      toast(error.message || 'Ollama connection failed', 'error');
    }
    return;
  }
  if (!state.config.groqApiKey) {
    toast('Missing Groq API key', 'error');
    return;
  }
  try {
    const response = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + state.config.groqApiKey }, signal: AbortSignal.timeout(6000) });
    if (!response.ok) throw new Error(await providerErrorMessage(response, 'Groq'));
    const payload = await response.json();
    toast('Groq connection passed · ' + (payload.data || []).length + ' model(s)', 'success');
  } catch (error) {
    toast(error.message || 'Groq connection failed', 'error');
  }
}

function populateModels() {
  modelSelectEl.innerHTML = '';
  if (!state.models.length) {
    const option = document.createElement('option');
    option.textContent = 'No models available';
    modelSelectEl.appendChild(option);
    return;
  }
  for (const model of state.models) {
    const option = document.createElement('option');
    option.value = model.provider + ':' + model.id;
    option.textContent = (model.provider === 'ollama' ? 'Ollama · ' : 'Groq · ') + model.label + (model.size ? ' · ' + model.size : '');
    if (state.selectedModel === option.value) option.selected = true;
    modelSelectEl.appendChild(option);
  }
  if (!modelSelectEl.value) modelSelectEl.selectedIndex = 0;
  $('#model-count').textContent = String(state.models.length);
}

function currentModel() {
  const value = modelSelectEl.value;
  if (!value) return null;
  const separator = value.indexOf(':');
  if (separator < 0) return null;
  const provider = value.slice(0, separator);
  const id = value.slice(separator + 1);
  return state.models.find((model) => model.provider === provider && model.id === id) || null;
}

// ═══ CONVERSATIONS ═══
/*
 * Owns create, select, rename, delete, sorting, searching, and scroll restore.
 * Conversation objects contain id, title, timestamps, and message arrays.
 */
function newConversation() {
  const conversation = { id: crypto.randomUUID(), title: 'Untitled', createdAt: Date.now(), updatedAt: Date.now(), messages: [] };
  state.conversations.unshift(conversation);
  state.activeId = conversation.id;
  saveConversations();
  renderSidebar();
  renderTranscript();
  titleEl.textContent = conversation.title;
  closeSidebar();
  inputEl.focus();
}

function activeConversation() {
  return state.conversations.find((conversation) => conversation.id === state.activeId) || null;
}

function selectConversation(id) {
  saveScrollPosition();
  state.activeId = id;
  const conversation = activeConversation();
  renderSidebar();
  renderTranscript();
  titleEl.textContent = conversation ? conversation.title : 'Untitled';
  requestAnimationFrame(() => { transcriptEl.scrollTop = state.scrollPositions[id] || transcriptEl.scrollHeight; });
}

function deleteConversation(id) {
  state.conversations = state.conversations.filter((conversation) => conversation.id !== id);
  delete state.scrollPositions[id];
  if (state.activeId === id) state.activeId = state.conversations[0]?.id || null;
  saveConversations();
  if (!state.activeId) newConversation();
  else selectConversation(state.activeId);
  toast('Conversation deleted', 'success');
}

function sortedConversations() {
  const query = $('#conversation-search').value.trim().toLowerCase();
  const sort = $('#conversation-sort').value;
  let conversations = state.conversations.filter((conversation) => conversation.title.toLowerCase().includes(query));
  if (sort === 'title') conversations.sort((a, b) => a.title.localeCompare(b.title));
  else conversations.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  return conversations;
}

function renderSidebar() {
  convListEl.innerHTML = '';
  const conversations = sortedConversations();
  if (!conversations.length) {
    convListEl.innerHTML = '<div class="no-results">No conversations</div>';
    $('#sidebar-token-count').textContent = '0 tokens';
    return;
  }
  for (const conversation of conversations) {
    const template = $('#conversation-template');
    const item = template.content.firstElementChild.cloneNode(true);
    item.classList.toggle('active', conversation.id === state.activeId);
    item.querySelector('.convo-title').textContent = conversation.title || 'Untitled';
    item.querySelector('.convo-meta').textContent = approximateTokens(conversation) + ' tokens · ' + relativeTime(conversation.updatedAt || conversation.createdAt);
    item.onclick = () => selectConversation(conversation.id);
    item.querySelector('.convo-delete').onclick = (event) => { event.stopPropagation(); deleteConversation(conversation.id); };
    convListEl.appendChild(item);
  }
  const active = activeConversation();
  $('#sidebar-token-count').textContent = active ? approximateTokens(active) + ' tokens this conversation' : '0 tokens';
}

// ═══ RENDERING ═══
/*
 * Renders empty states, message records, code blocks, and streaming indicators.
 * Uses the DOM template and escaped Markdown output for a predictable transcript.
 */
function renderTranscript() {
  const conversation = activeConversation();
  transcriptEl.innerHTML = '';
  if (!conversation || !conversation.messages.length) {
    transcriptEl.innerHTML = '<div class="empty"><h2>What would you like to work on?</h2><p>Add a Groq key or start Ollama locally, then write a message below.</p></div>';
    return;
  }
  for (let index = 0; index < conversation.messages.length; index++) {
    transcriptEl.appendChild(renderMessage(conversation.messages[index], index));
  }
  requestAnimationFrame(() => { transcriptEl.scrollTop = state.scrollPositions[state.activeId] || transcriptEl.scrollHeight; });
}

function renderMessage(message, index) {
  const template = $('#message-template');
  const element = template.content.firstElementChild.cloneNode(true);
  element.dataset.index = String(index);
  element.classList.add(message.role);
  element.querySelector('.role-name').textContent = message.role === 'user' ? 'You' : 'Assistant';
  element.querySelector('.message-time').textContent = '· ' + relativeTime(message.createdAt || Date.now());
  const contentEl = element.querySelector('.content');
  contentEl.innerHTML = renderMarkdown(message.content || '');
  wireCodeCopyButtons(contentEl);
  if (message.error) {
    element.classList.add('is-error');
    contentEl.insertAdjacentHTML('beforeend', '<div class="error-state">The stream stopped unexpectedly. <button class="btn-ghost retry-button" data-regenerate="' + index + '">Retry</button></div>');
  }
  return element;
}

function thinkingHTML() {
  return '<span class="thinking">thinking <i></i><i></i><i></i></span>';
}

function updateStreamingContent(contentEl, content) {
  contentEl.innerHTML = renderMarkdown(content) + '<span class="cursor"></span>';
  wireCodeCopyButtons(contentEl);
  scrollToBottom();
}

function scrollToBottom() {
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

// ═══ MARKDOWN ═══
/*
 * Converts headings, emphasis, links, code, lists, tables, strike-through,
 * task lists, and blockquotes. Code is escaped and lightly syntax-colored.
 */
function escapeHTML(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function highlightCode(code, language) {
  let escaped = escapeHTML(code);
  if (['js', 'javascript', 'ts', 'typescript', 'jsx', 'tsx'].includes(language)) {
    escaped = escaped.replace(/(\b(?:const|let|var|function|return|if|else|for|while|async|await|class|new|import|from|export|try|catch|throw)\b)/g, '<span class="token-keyword">$1</span>');
  }
  if (['py', 'python', 'bash', 'sh', 'shell'].includes(language)) {
    escaped = escaped.replace(/(\b(?:def|class|return|if|elif|else|for|while|import|from|as|try|except|echo|cd|export)\b)/g, '<span class="token-keyword">$1</span>');
  }
  escaped = escaped.replace(/(&quot;[^&]*?&quot;|'[^']*?'|`[^`]*?`)/g, '<span class="token-string">$1</span>');
  escaped = escaped.replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="token-number">$1</span>');
  if (['js', 'javascript', 'ts', 'tsx'].includes(language)) escaped = escaped.replace(/(\/\/.*)$/gm, '<span class="token-comment">$1</span>');
  if (['py', 'python', 'bash', 'sh'].includes(language)) escaped = escaped.replace(/(#.*)$/gm, '<span class="token-comment">$1</span>');
  if (['html', 'xml'].includes(language)) escaped = escaped.replace(/(&lt;\/?)([\w-]+)/g, '$1<span class="token-tag">$2</span>');
  return escaped;
}

function splitTableRow(row) {
  return row.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
}

function isTableDivider(row) {
  return /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(row);
}

function renderTableRows(rows) {
  const cells = rows.map(splitTableRow);
  const header = cells[0];
  const body = cells.slice(2);
  let html = '<table><thead><tr>';
  for (const cell of header) html += '<th>' + renderInline(cell) + '</th>';
  html += '</tr></thead><tbody>';
  for (const row of body) {
    html += '<tr>';
    for (let index = 0; index < header.length; index++) html += '<td>' + renderInline(row[index] || '') + '</td>';
    html += '</tr>';
  }
  return html + '</tbody></table>';
}

function renderInline(value) {
  let output = escapeHTML(value);
  output = output.replace(/`([^`]+)`/g, '<code>$1</code>');
  output = output.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  output = output.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  output = output.replace(/\*([^*]+)\*/g, '<em>$1</em>');
  output = output.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (match, label, href) => {
    let url;
    try {
      url = new URL(href, location.href);
    } catch (error) {
      return label;
    }
    if (!['http:', 'https:', 'mailto:'].includes(url.protocol)) return label;
    return '<a href="' + escapeHTML(href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  });
  return output;
}

function renderCodeBlock(language, code) {
  const safeLanguage = escapeHTML(language || 'text');
  const highlighted = highlightCode(code, (language || 'text').toLowerCase());
  return '<div class="code-block"><div class="code-header"><span class="code-language">' + safeLanguage + '</span><button class="copy-code" data-code="' + encodeURIComponent(code) + '">Copy</button></div><pre><code>' + highlighted + '</code></pre></div>';
}

function renderMarkdown(text) {
  if (!text) return '';
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  const output = [];
  let paragraph = [];
  let index = 0;

  const flushParagraph = () => {
    if (paragraph.length) output.push('<p>' + paragraph.map(renderInline).join('<br>') + '</p>');
    paragraph = [];
  };

  while (index < lines.length) {
    const line = lines[index];
    const fence = line.match(/^\s*```([\w-]*)\s*$/);
    if (fence) {
      flushParagraph();
      const codeLines = [];
      index++;
      while (index < lines.length && !/^\s*```\s*$/.test(lines[index])) codeLines.push(lines[index++]);
      if (index < lines.length) index++;
      output.push(renderCodeBlock(fence[1], codeLines.join('\n')));
      continue;
    }

    if (line.trim() === '') {
      flushParagraph();
      index++;
      continue;
    }

    if (line.includes('|') && index + 1 < lines.length && isTableDivider(lines[index + 1])) {
      flushParagraph();
      const tableRows = [line, lines[index + 1]];
      index += 2;
      while (index < lines.length && lines[index].includes('|') && lines[index].trim()) tableRows.push(lines[index++]);
      output.push(renderTableRows(tableRows));
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      const level = heading[1].length;
      output.push('<h' + level + '>' + renderInline(heading[2]) + '</h' + level + '>');
      index++;
      continue;
    }

    const quote = line.match(/^\s*>\s?(.*)$/);
    if (quote) {
      flushParagraph();
      const quoteLines = [];
      while (index < lines.length) {
        const match = lines[index].match(/^\s*>\s?(.*)$/);
        if (!match) break;
        quoteLines.push(renderInline(match[1]));
        index++;
      }
      output.push('<blockquote>' + quoteLines.join('<br>') + '</blockquote>');
      continue;
    }

    const listMatch = line.match(/^\s*(?:[-*+]|\d+\.)\s+(.*)$/);
    if (listMatch) {
      flushParagraph();
      const items = [];
      const ordered = /^\s*\d+\./.test(line);
      while (index < lines.length) {
        const itemMatch = lines[index].match(/^\s*(?:[-*+]|\d+\.)\s+(.*)$/);
        if (!itemMatch) break;
        const task = itemMatch[1].match(/^\[([ xX])\]\s+(.*)$/);
        const item = task
          ? '<input type="checkbox" disabled ' + (task[1].toLowerCase() === 'x' ? 'checked' : '') + '> ' + renderInline(task[2])
          : renderInline(itemMatch[1]);
        items.push('<li>' + item + '</li>');
        index++;
      }
      const tag = ordered ? 'ol' : 'ul';
      output.push('<' + tag + '>' + items.join('') + '</' + tag + '>');
      continue;
    }

    paragraph.push(line);
    index++;
  }

  flushParagraph();
  return output.join('');
}

function wireCodeCopyButtons(container) {
  container.querySelectorAll('.copy-code').forEach((button) => {
    button.onclick = () => copyText(decodeURIComponent(button.dataset.code || ''), 'Code copied');
  });
}

// ═══ STREAMING ═══
/*
 * Sends chat messages to Ollama or Groq with response streaming.
 * Partial responses remain in state and can be retried after an error.
 */
async function sendMessage() {
  const text = inputEl.value.trim();
  if (!text || state.streaming) return;
  let conversation = activeConversation();
  if (!conversation) { newConversation(); conversation = activeConversation(); }
  const userMessage = { role: 'user', content: text, createdAt: Date.now() };
  conversation.messages.push(userMessage);
  if (conversation.messages.filter((message) => message.role === 'user').length === 1) {
    conversation.title = text.slice(0, 40) + (text.length > 40 ? '…' : '');
    titleEl.textContent = conversation.title;
  }
  conversation.updatedAt = Date.now();
  inputEl.value = '';
  autoResize();
  saveConversations();
  renderSidebar();
  renderTranscript();
  playSendSound();

  const assistantMessage = { role: 'assistant', content: '', createdAt: Date.now() };
  conversation.messages.push(assistantMessage);
  const element = renderMessage(assistantMessage, conversation.messages.length - 1);
  const contentEl = element.querySelector('.content');
  contentEl.innerHTML = thinkingHTML();
  transcriptEl.appendChild(element);
  scrollToBottom();

  state.streaming = true;
  sendBtn.disabled = true;
  $('#stream-status').textContent = 'Streaming…';
  state.abortController = new AbortController();
  try {
    const model = currentModel();
    if (!model) throw new Error('No model available. Open Settings or start Ollama.');
    if (model.provider === 'ollama') await streamOllama(model, conversation, assistantMessage, contentEl);
    else await streamGroq(model, conversation, assistantMessage, contentEl);
  } catch (error) {
    if (error.name !== 'AbortError') {
      assistantMessage.error = true;
      if (!assistantMessage.content) assistantMessage.content = 'The request could not be completed.';
      updateStreamingContent(contentEl, assistantMessage.content);
      element.insertAdjacentHTML('beforeend', '<div class="error-state">' + escapeHTML(error.message) + ' <button class="btn-ghost retry-button" data-retry="true">Retry</button></div>');
      toast('Model error: ' + error.message, 'error');
    }
  } finally {
    state.streaming = false;
    sendBtn.disabled = false;
    state.abortController = null;
    $('#stream-status').textContent = '';
    conversation.updatedAt = Date.now();
    saveConversations();
    renderSidebar();
  }
}

function buildMessages(conversation) {
  const messages = [];
  if (state.config.systemPrompt) messages.push({ role: 'system', content: state.config.systemPrompt });
  for (const message of conversation.messages) if (message.content) messages.push({ role: message.role, content: message.content });
  return messages;
}

async function streamOllama(model, conversation, assistantMessage, contentEl) {
  const host = state.config.ollamaHost.replace(/\/$/, '');
  const temperature = model.temperature ?? state.config.temperature;
  const response = await fetch(host + '/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: model.id, messages: buildMessages(conversation), stream: true, options: { temperature, num_predict: state.config.maxTokens } }),
    signal: state.abortController.signal,
  });
  if (!response.ok) throw new Error('Ollama ' + response.status + ': ' + await response.text());
  await readOllamaStream(response, assistantMessage, contentEl);
}

async function readOllamaStream(response, assistantMessage, contentEl) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) if (line.trim()) {
      try {
        const packet = JSON.parse(line);
        if (packet.message?.content) {
          assistantMessage.content += packet.message.content;
          updateStreamingContent(contentEl, assistantMessage.content);
        }
      } catch (error) { /* Ignore an incomplete transport line. */ }
    }
  }
}

async function streamGroq(model, conversation, assistantMessage, contentEl) {
  if (!state.config.groqApiKey) throw new Error('Missing Groq API key');
  const temperature = model.temperature ?? state.config.temperature;
  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + state.config.groqApiKey },
    body: JSON.stringify({ model: model.id, messages: buildMessages(conversation), stream: true, temperature, max_tokens: state.config.maxTokens }),
    signal: state.abortController.signal,
  });
  if (!response.ok) throw new Error('Groq ' + response.status + ': ' + await response.text());
  await readGroqStream(response, assistantMessage, contentEl);
}

async function readGroqStream(response, assistantMessage, contentEl) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) continue;
      const data = trimmed.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const packet = JSON.parse(data);
        const delta = packet.choices?.[0]?.delta?.content;
        if (delta) {
          assistantMessage.content += delta;
          updateStreamingContent(contentEl, assistantMessage.content);
        }
      } catch (error) { /* Ignore malformed or buffered SSE data. */ }
    }
  }
}

// ═══ MESSAGE ACTIONS ═══
/*
 * Provides copy, edit, regenerate, and delete controls on rendered messages.
 */
async function copyText(text, successText = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
  } catch (error) {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand('copy');
    textarea.remove();
  }
  toast(successText, 'success');
}

function handleMessageAction(event) {
  const messageEl = event.target.closest('.message');
  if (!messageEl) return;
  const conversation = activeConversation();
  if (!conversation) return;
  const index = Number(messageEl.dataset.index);
  const message = conversation.messages[index];
  if (event.target.closest('.copy-message')) copyText(message.content, 'Message copied');
  if (event.target.closest('.delete-message')) {
    conversation.messages.splice(index, 1);
    saveConversations();
    renderTranscript();
  }
  if (event.target.closest('.edit-message') && message.role === 'user') {
    inputEl.value = message.content;
    conversation.messages.splice(index, 1);
    saveConversations();
    renderTranscript();
    inputEl.focus();
  }
  if (event.target.closest('.regenerate-message') || event.target.closest('[data-retry]')) regenerateLastResponse();
}

function regenerateLastResponse() {
  const conversation = activeConversation();
  if (!conversation) return;
  while (conversation.messages.length && conversation.messages.at(-1).role === 'assistant') conversation.messages.pop();
  saveConversations();
  renderTranscript();
  sendMessageWithExistingUser();
}

async function sendMessageWithExistingUser() {
  const conversation = activeConversation();
  if (!conversation) return;
  const assistantMessage = { role: 'assistant', content: '', createdAt: Date.now() };
  conversation.messages.push(assistantMessage);
  const element = renderMessage(assistantMessage, conversation.messages.length - 1);
  const contentEl = element.querySelector('.content');
  contentEl.innerHTML = thinkingHTML();
  transcriptEl.appendChild(element);
  state.streaming = true;
  sendBtn.disabled = true;
  state.abortController = new AbortController();
  try {
    const model = currentModel();
    if (!model) throw new Error('No model available');
    if (model.provider === 'ollama') await streamOllama(model, conversation, assistantMessage, contentEl);
    else await streamGroq(model, conversation, assistantMessage, contentEl);
  } catch (error) {
    assistantMessage.error = true;
    if (!assistantMessage.content) assistantMessage.content = 'The request could not be completed.';
    updateStreamingContent(contentEl, assistantMessage.content);
    toast(error.message, 'error');
  } finally {
    state.streaming = false;
    sendBtn.disabled = false;
    state.abortController = null;
    saveConversations();
  }
}

// ═══ SETTINGS ═══
/*
 * Settings are a panel and save transaction: provider credentials, generation,
 * appearance, and behavior values are committed together.
 */
function openSettings() {
  openView('settings');
  $('#groq-key').value = state.config.groqApiKey || '';
  $('#ollama-host').value = state.config.ollamaHost || 'http://localhost:11434';
  $('#system-prompt').value = state.config.systemPrompt || '';
  $('#temperature').value = String(state.config.temperature ?? 0.7);
  $('#temperature-output').textContent = String(state.config.temperature ?? 0.7);
  $('#max-tokens').value = String(state.config.maxTokens ?? 2048);
  $('#theme-select').value = state.config.theme || 'auto';
  $('#font-size-select').value = state.config.fontSize || 'medium';
  $('#background-toggle').checked = state.config.background !== false;
  $('#sound-toggle').checked = state.config.sound === true;
}

async function saveSettings() {
  state.config.groqApiKey = $('#groq-key').value.trim();
  state.config.ollamaHost = $('#ollama-host').value.trim() || 'http://localhost:11434';
  state.config.systemPrompt = $('#system-prompt').value.trim();
  state.config.temperature = Number($('#temperature').value);
  state.config.maxTokens = Number($('#max-tokens').value);
  state.config.theme = $('#theme-select').value;
  state.config.fontSize = $('#font-size-select').value;
  state.config.background = $('#background-toggle').checked;
  state.config.sound = $('#sound-toggle').checked;
  saveConfig();
  applyTheme();
  applyFontSize();
  setEnabled(state.config.background);
  if (state.config.background) resume(); else pause();
  await detectProviders();
  if (state.groqError) toast(state.groqError, 'error');
  else toast('Settings saved', 'success');
}

// ═══ THEMES ═══
/*
 * Applies auto, dark, or warm-paper light mode and user-selected font size.
 */
function applyTheme() {
  document.documentElement.dataset.theme = state.config.theme || 'auto';
  document.querySelector('meta[name="theme-color"]').content = state.config.theme === 'light' ? '#f4efe5' : '#0e0e10';
}

function applyFontSize() {
  const sizes = { small: '13px', medium: '14.5px', large: '16px' };
  document.documentElement.style.setProperty('--app-font-size', sizes[state.config.fontSize] || '14.5px');
  const content = $$('.message .content');
  content.forEach((element) => { element.style.fontSize = sizes[state.config.fontSize] || '14.5px'; });
}

// ═══ MODELS ═══
/*
 * Renders provider cards and per-model temperature overrides.
 */
function renderModelManager() {
  const groqList = $('#groq-model-list');
  const ollamaList = $('#ollama-model-list');
  groqList.innerHTML = '';
  ollamaList.innerHTML = '';
  for (const model of state.models) {
    const row = document.createElement('div');
    row.className = 'model-row';
    row.innerHTML = '<div><strong>' + escapeHTML(model.label) + '</strong><small>' + escapeHTML(model.id) + (model.size ? ' · ' + escapeHTML(model.size) : '') + '</small></div><input type="number" min="0" max="2" step="0.1" value="' + (model.temperature ?? '') + '" aria-label="Temperature override">';
    const input = row.querySelector('input');
    input.placeholder = 'default';
    input.onchange = () => { model.temperature = input.value === '' ? undefined : Number(input.value); };
    (model.provider === 'groq' ? groqList : ollamaList).appendChild(row);
  }
  if (!groqList.children.length) groqList.innerHTML = '<div class="no-results">No Groq models loaded</div>';
  if (!ollamaList.children.length) ollamaList.innerHTML = '<div class="no-results">No Ollama models found</div>';
  if (state.groqError) groqList.insertAdjacentHTML('beforeend', '<div class="provider-error" role="status">' + escapeHTML(state.groqError) + '</div>');
}

// ═══ PROMPTS ═══
/*
 * Stores saved system and quick prompts in localStorage.
 * A quick prompt is inserted; a system prompt updates the generation setting.
 */
function renderPrompts() {
  const query = $('#prompt-search').value.trim().toLowerCase();
  const list = $('#prompt-list');
  list.innerHTML = '';
  for (const prompt of state.prompts.filter((item) => item.name.toLowerCase().includes(query) || item.content.toLowerCase().includes(query))) {
    const card = document.createElement('article');
    card.className = 'prompt-card';
    card.dataset.type = prompt.type;
    card.innerHTML = '<h3>' + escapeHTML(prompt.name) + '</h3><p>' + escapeHTML(prompt.content) + '</p><footer><button class="btn-ghost prompt-edit">Edit</button><button class="btn-primary prompt-use">Use</button></footer>';
    card.querySelector('.prompt-edit').onclick = () => openPromptEditor(prompt.id);
    card.querySelector('.prompt-use').onclick = () => usePrompt(prompt);
    list.appendChild(card);
  }
}

function openPromptEditor(id = null) {
  state.editingPromptId = id;
  const prompt = state.prompts.find((item) => item.id === id);
  $('#prompt-modal-title').textContent = prompt ? 'Edit prompt' : 'New prompt';
  $('#prompt-name').value = prompt?.name || '';
  $('#prompt-type').value = prompt?.type || 'quick';
  $('#prompt-content').value = prompt?.content || '';
  $('#prompt-delete').classList.toggle('hidden', !prompt);
  $('#prompt-modal').classList.remove('hidden');
}

function savePrompt() {
  const name = $('#prompt-name').value.trim();
  const content = $('#prompt-content').value.trim();
  if (!name || !content) { toast('Prompt name and content are required', 'error'); return; }
  const type = $('#prompt-type').value;
  if (state.editingPromptId) {
    const prompt = state.prompts.find((item) => item.id === state.editingPromptId);
    if (prompt) Object.assign(prompt, { name, type, content });
  } else {
    state.prompts.push({ id: crypto.randomUUID(), name, type, content });
  }
  savePrompts();
  renderPrompts();
  $('#prompt-modal').classList.add('hidden');
  toast('Prompt saved', 'success');
}

function usePrompt(prompt) {
  if (prompt.type === 'system') {
    state.config.systemPrompt = prompt.content;
    saveConfig();
    toast('System prompt applied', 'success');
  } else {
    inputEl.value = inputEl.value ? inputEl.value + '\n\n' + prompt.content : prompt.content;
    openView('chat');
    autoResize();
    inputEl.focus();
  }
}

// ═══ COMMAND PALETTE ═══
/*
 * Builds keyboard-searchable actions for conversations, models, prompts, and views.
 */
function openPalette() {
  $('#palette-modal').classList.remove('hidden');
  $('#palette-input').value = '';
  state.paletteIndex = 0;
  buildPaletteItems();
  renderPalette();
  $('#palette-input').focus();
}

function buildPaletteItems() {
  state.paletteItems = [];
  for (const conversation of state.conversations) state.paletteItems.push({ label: conversation.title, meta: 'Conversation', action: () => selectConversation(conversation.id) });
  for (const model of state.models) state.paletteItems.push({ label: model.label, meta: model.provider, action: () => selectModel(model) });
  for (const prompt of state.prompts) state.paletteItems.push({ label: prompt.name, meta: 'Prompt', action: () => usePrompt(prompt) });
  for (const view of ['chat', 'models', 'prompts', 'settings', 'help', 'privacy', 'about', 'account']) state.paletteItems.push({ label: 'Open ' + view, meta: 'View', action: () => view === 'settings' ? openSettings() : openView(view) });
}

function renderPalette() {
  const query = $('#palette-input').value.trim().toLowerCase();
  const items = state.paletteItems.filter((item) => (item.label + ' ' + item.meta).toLowerCase().includes(query));
  const results = $('#palette-results');
  results.innerHTML = '';
  state.paletteIndex = Math.max(0, Math.min(state.paletteIndex, items.length - 1));
  items.forEach((item, index) => {
    const button = document.createElement('button');
    button.className = 'palette-item' + (index === state.paletteIndex ? ' active' : '');
    button.innerHTML = '<span>' + escapeHTML(item.label) + '</span><small>' + escapeHTML(item.meta) + '</small>';
    button.onclick = () => executePaletteItem(items[index]);
    results.appendChild(button);
  });
  if (!items.length) results.innerHTML = '<div class="no-results">No matching commands</div>';
}

function executePaletteItem(item) {
  if (!item) return;
  $('#palette-modal').classList.add('hidden');
  item.action();
}

function selectModel(model) {
  modelSelectEl.value = model.provider + ':' + model.id;
  state.selectedModel = modelSelectEl.value;
  localStorage.setItem('atelier.selectedModel', state.selectedModel);
}

// ═══ EXPORT / IMPORT ═══
/*
 * Exports Markdown or JSON and imports JSON into the conversation collection.
 */
function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportMarkdown() {
  const conversation = activeConversation();
  if (!conversation) return;
  let markdown = '# ' + conversation.title + '\n\n';
  for (const message of conversation.messages) markdown += '## ' + (message.role === 'user' ? 'You' : 'Assistant') + '\n\n' + message.content + '\n\n';
  downloadFile(slugify(conversation.title) + '.md', markdown, 'text/markdown');
  toast('Exported Markdown', 'success');
}

function exportJSON(conversation = activeConversation()) {
  if (!conversation) return;
  downloadFile(slugify(conversation.title) + '.json', JSON.stringify(conversation, null, 2), 'application/json');
  toast('Exported JSON', 'success');
}

function exportAll() {
  downloadFile('atelier-conversations.json', JSON.stringify({ exportedAt: new Date().toISOString(), conversations: state.conversations }, null, 2), 'application/json');
  toast('Exported all conversations', 'success');
}

function handleImportFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      const incoming = parsed.conversations || [parsed];
      for (const conversation of incoming) {
        if (!conversation.messages || !Array.isArray(conversation.messages)) continue;
        conversation.id = crypto.randomUUID();
        conversation.createdAt = conversation.createdAt || Date.now();
        conversation.updatedAt = conversation.updatedAt || conversation.createdAt;
        state.conversations.unshift(conversation);
      }
      saveConversations();
      state.activeId = state.conversations[0]?.id || null;
      renderSidebar();
      renderTranscript();
      $('#import-modal').classList.add('hidden');
      $('#hidden-import-file').value = '';
      toast('JSON imported', 'success');
    } catch (error) {
      toast('Invalid JSON file', 'error');
    }
  };
  reader.readAsText(file);
}

// ═══ HELP ═══
/*
 * The in-app help panel is declarative HTML in index.html.
 * This section opens that view and keeps local navigation predictable.
 */
function openHelp() { openView('help'); }

// ═══ SHORTCUTS ═══
/*
 * Handles global and input-adjacent keyboard operations.
 */
function handleKeyboard(event) {
  const modifier = event.metaKey || event.ctrlKey;
  if (modifier && event.key.toLowerCase() === 'k') { event.preventDefault(); openPalette(); return; }
  if (modifier && event.key === ',') { event.preventDefault(); openSettings(); return; }
  if (modifier && event.key === '/') { event.preventDefault(); openHelp(); return; }
  if (modifier && event.key.toLowerCase() === 'e') { event.preventDefault(); exportMarkdown(); return; }
  if (modifier && event.shiftKey && event.key.toLowerCase() === 'l') { event.preventDefault(); document.body.classList.toggle('zen-mode'); toast(document.body.classList.contains('zen-mode') ? 'Zen mode on' : 'Zen mode off'); return; }
  if (!modifier && event.key === '?' && !['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) { event.preventDefault(); $('#shortcuts-modal').classList.remove('hidden'); return; }
  if (event.key === 'Escape') closeAllModals();
}

// ═══ TOASTS ═══
/*
 * Displays short-lived operation feedback for saves, exports, and errors.
 */
function toast(message, type = '') {
  const element = document.createElement('div');
  element.className = 'toast ' + type;
  element.textContent = message;
  $('#toast-container').appendChild(element);
  setTimeout(() => element.remove(), 3200);
}

// ═══ UTILITIES ═══
/*
 * Small formatting, view-switching, drag-drop, resize, and timing helpers.
 */
function slugify(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'conversation';
}

function formatBytes(bytes) {
  if (!bytes) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return value.toFixed(unit ? 1 : 0) + ' ' + units[unit];
}

// Keep provider context windows readable beside model names.
function formatTokens(tokens) {
  if (tokens < 1000) return tokens + ' tokens';
  return (tokens / 1000).toFixed(tokens >= 10000 ? 0 : 1) + 'k';
}

function relativeTime(timestamp) {
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return 'now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + 'm ago';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + 'h ago';
  return Math.floor(hours / 24) + 'd ago';
}

function approximateTokens(conversation) {
  const text = conversation.messages.map((message) => message.content || '').join(' ');
  return Math.ceil(text.length / 4);
}

function openView(viewName) {
  $$('.view').forEach((view) => view.classList.toggle('active', view.dataset.view === viewName));
  if (viewName === 'models') renderModelManager();
  if (viewName === 'prompts') renderPrompts();
  closeSidebar();
}

function closeSidebar() {
  $('#sidebar').classList.remove('open');
}

function closeAllModals() {
  $$('.modal').forEach((modal) => modal.classList.add('hidden'));
  $('#actions-menu').classList.add('hidden');
}

function autoResize() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 240) + 'px';
}

function playSendSound() {
  if (!state.config.sound) return;
  try {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 440;
    gain.gain.value = 0.025;
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.04);
  } catch (error) { /* Sound is optional and never blocks sending. */ }
}

// ═══ BOOT ═══
/*
 * Registers event listeners, restores state, and starts provider detection.
 */
async function boot() {
  restoreState();
  applyTheme();
  applyFontSize();
  $('#file-origin-warning').classList.toggle('hidden', location.protocol !== 'file:');
  setEnabled(state.config.background);
  initBackground();
  if (!state.conversations.length) newConversation();
  else {
    state.activeId = state.conversations[0].id;
    renderSidebar();
    renderTranscript();
    titleEl.textContent = activeConversation()?.title || 'Untitled';
  }
  await detectProviders();
  renderPrompts();
  wireEvents();
  inputEl.focus();
}

function wireEvents() {
  $('#new-chat').addEventListener('click', newConversation);
  sendBtn.addEventListener('click', sendMessage);
  inputEl.addEventListener('input', autoResize);
  inputEl.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); sendMessage(); }
  });
  transcriptEl.addEventListener('scroll', saveScrollPosition, { passive: true });
  transcriptEl.addEventListener('click', handleMessageAction);
  $('#conversation-search').addEventListener('input', renderSidebar);
  $('#conversation-sort').addEventListener('change', renderSidebar);
  $('#sidebar-toggle').addEventListener('click', () => $('#sidebar').classList.add('open'));
  $('#sidebar-close').addEventListener('click', closeSidebar);
  $$('.nav-button').forEach((button) => button.addEventListener('click', () => openView(button.dataset.openView)));
  $$('.close-view').forEach((button) => button.addEventListener('click', () => openView('chat')));
  modelSelectEl.addEventListener('change', () => { state.selectedModel = modelSelectEl.value; localStorage.setItem('atelier.selectedModel', state.selectedModel); });
  titleEl.addEventListener('blur', () => {
    const conversation = activeConversation();
    if (conversation) { conversation.title = titleEl.textContent.trim() || 'Untitled'; conversation.updatedAt = Date.now(); saveConversations(); renderSidebar(); }
  });
  titleEl.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); titleEl.blur(); } });
  $('#actions-menu-btn').addEventListener('click', () => $('#actions-menu').classList.toggle('hidden'));
  $('#actions-menu').addEventListener('click', (event) => {
    const action = event.target.dataset.action;
    if (action === 'export-md') exportMarkdown();
    if (action === 'export-json') exportJSON();
    if (action === 'import-json') $('#hidden-import-file').click();
    if (action === 'delete') { const conversation = activeConversation(); if (conversation) deleteConversation(conversation.id); }
    $('#actions-menu').classList.add('hidden');
  });
  $('#settings-save').addEventListener('click', saveSettings);
  $('#settings-cancel').addEventListener('click', () => openView('chat'));
  $('#temperature').addEventListener('input', (event) => $('#temperature-output').textContent = event.target.value);
  $('#theme-select').addEventListener('change', () => { state.config.theme = $('#theme-select').value; applyTheme(); });
  $('#font-size-select').addEventListener('change', applyFontSize);
  $('#new-prompt').addEventListener('click', () => openPromptEditor());
  $('#prompt-search').addEventListener('input', renderPrompts);
  $('#prompt-save').addEventListener('click', savePrompt);
  $('#prompt-delete').addEventListener('click', () => {
    state.prompts = state.prompts.filter((prompt) => prompt.id !== state.editingPromptId);
    savePrompts();
    renderPrompts();
    $('#prompt-modal').classList.add('hidden');
  });
  $$('.modal-close').forEach((button) => button.addEventListener('click', closeAllModals));
  $('#palette-input').addEventListener('input', () => { state.paletteIndex = 0; renderPalette(); });
  $('#palette-input').addEventListener('keydown', (event) => {
    const visible = $$('.palette-item');
    if (event.key === 'ArrowDown') { event.preventDefault(); state.paletteIndex = (state.paletteIndex + 1) % Math.max(visible.length, 1); renderPalette(); }
    if (event.key === 'ArrowUp') { event.preventDefault(); state.paletteIndex = (state.paletteIndex - 1 + Math.max(visible.length, 1)) % Math.max(visible.length, 1); renderPalette(); }
    if (event.key === 'Enter') {
      event.preventDefault();
      const query = $('#palette-input').value.trim().toLowerCase();
      const visibleItems = state.paletteItems.filter((item) => (item.label + ' ' + item.meta).toLowerCase().includes(query));
      executePaletteItem(visibleItems[state.paletteIndex]);
    }
  });
  $('#export-all').addEventListener('click', exportAll);
  $('#import-json-settings').addEventListener('click', () => $('#hidden-import-file').click());
  $('#hidden-import-file').addEventListener('change', (event) => handleImportFile(event.target.files[0]));
  $('#import-confirm').addEventListener('click', () => handleImportFile($('#import-file').files[0]));
  $$('.provider-card [data-test-provider]').forEach((button) => button.addEventListener('click', () => testProviderConnection(button.dataset.testProvider)));
  document.addEventListener('keydown', handleKeyboard);
  document.addEventListener('dragenter', (event) => { event.preventDefault(); $('#drag-overlay').classList.remove('hidden'); });
  document.addEventListener('dragover', (event) => event.preventDefault());
  document.addEventListener('dragleave', (event) => { if (!event.relatedTarget) $('#drag-overlay').classList.add('hidden'); });
  document.addEventListener('drop', (event) => {
    event.preventDefault();
    $('#drag-overlay').classList.add('hidden');
    const file = event.dataTransfer?.files[0];
    if (!file) return;
    if (!file.type.startsWith('text/') && !/\.(txt|md|csv|log|json)$/i.test(file.name)) { toast('Drop a text file', 'error'); return; }
    const reader = new FileReader();
    reader.onload = () => { inputEl.value = inputEl.value ? inputEl.value + '\n\n' + String(reader.result) : String(reader.result); autoResize(); inputEl.focus(); toast('Text file appended', 'success'); };
    reader.readAsText(file);
  });
}

boot();
