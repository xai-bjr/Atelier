# Atelier

**A quiet workshop for language models.**

Atelier is a personal chat interface for Groq and Ollama. It keeps every
conversation on your machine, streams tokens in real time, and looks like a
tool instead of a chatbot — warm amber on charcoal, serif headings, no
sparkles, no mascots, no "AI" in the copy.

---

## What it is

A single-page web app that talks to two backends:

- **Ollama** — local inference, unlimited tokens, uses your GPU. Auto-detected
  if it's running.
- **Groq** — cloud inference, extremely fast, subject to Groq's free-tier
  rate limits. Requires an API key you paste once into Settings.

If Ollama is running, Atelier prefers it. If not, it falls back to Groq.
Switch models from the dropdown in the top bar.

Everything — conversations, settings, API key — lives in `localStorage`.
Nothing leaves your machine except the requests you send to Groq or Ollama.

---

## Why

Every chat app wants to feel like a character. Atelier doesn't. It's a
workspace: a sidebar of conversations, a transcript you can select text
from, a composer that grows as you type. The background is a slow WebGL
particle field, decorative only. The accent color is amber, not purple.
The word "AI" appears nowhere in the UI.

Built for one programmer who wants their own tool.

---

## Features

- Streaming responses from **Ollama** and **Groq**
- Auto-detects local Ollama and lists its models
- Multiple conversations, persistent across reloads
- Editable conversation titles
- Configurable system prompt
- Markdown rendering — headings, bold, italics, code blocks, lists, links
- Token-by-token streaming with a blinking cursor
- Keyboard-first: `Enter` to send, `Shift+Enter` for newline, click title to rename
- Subtle Three.js background (decorative, ~600 particles, mouse parallax)
- No accounts, no telemetry, no cloud sync

---

## Quick start

```bash
git clone https://github.com/<you>/atelier.git
cd atelier
python3 -m http.server 8080
# open http://localhost:8080
