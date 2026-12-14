# Atelier

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![No build](https://img.shields.io/badge/build-none-brightgreen.svg)]()
[![Groq](https://img.shields.io/badge/provider-Groq-orange.svg)]()
[![Ollama](https://img.shields.io/badge/provider-Ollama-green.svg)]()

**A quiet workshop for language models.** A personal, local-first chat interface for Groq and Ollama.

## Table of Contents

- [Features](#features)
- [Download the single file](#download-the-single-file)
- [Clone the repository](#clone-the-repository)
- [Ollama setup](#ollama-setup)
- [Groq setup](#groq-setup)
- [Keyboard shortcuts](#keyboard-shortcuts)
- [Privacy](#privacy)
- [Repository setup](#repository-setup)
- [License](#license)

## Features

- Streaming conversations for Groq and Ollama
- Persistent local conversations and settings
- Dark, light, and automatic themes
- Model manager and per-model temperature overrides
- Prompt library with six starter prompts
- Markdown tables, lists, task lists, strike-through, and code highlighting
- Copy, edit, regenerate, delete, and retry message actions
- Command palette and keyboard shortcuts
- Markdown and JSON export; JSON import
- Text-file drag and drop
- Optional sound and WebGL background
- Mobile responsive layout and print styles

## Download the single file

**Releases** — every tagged version attaches a copy of `atelier.html` so you do not need to browse to the raw view. Go to Releases → download `atelier.html` → open it in your browser.

Or obtain the file directly from GitHub:

1. Open `atelier.html` in the repository.
2. Choose **Raw**, then save the page as `atelier.html`.
3. Double-click the file in your file manager.
4. Open Settings and add a Groq key.

The single-file build is self-contained except for Three.js loaded from unpkg. It uses no local stylesheet or script files.

## Clone the repository

```bash
git clone https://github.com/xai-bjr/Atelier.git
cd Atelier
python3 -m http.server 8080
```

Open `http://localhost:8080`.

## Ollama setup

When opening the single file with `file://`, allow browser origins:

```bash
OLLAMA_ORIGINS="*" ollama serve
ollama pull llama3.2
```

Keep the Ollama host set to `http://localhost:11434` unless it runs on another address.

## Groq setup

Create a Groq API key, open Settings, and paste the `gsk_…` key into the Groq field. It is stored only in localStorage.

After saving, Atelier checks the key against Groq and loads the models available to that account. If it is rejected, confirm the full key was copied without spaces, that it is still active, and that your network can reach `api.groq.com`. Use **Models → Test connection** to check it again. Never share a live key in an issue or support message.

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| Enter | Send |
| Shift+Enter | New line |
| ⌘K / Ctrl+K | Command palette |
| ⌘, / Ctrl+, | Settings |
| ⌘/ / Ctrl+/ | Help |
| Esc | Close modal |
| ⌘E / Ctrl+E | Export Markdown |
| ⌘⇧L / Ctrl+Shift+L | Zen mode |

## Privacy

Conversations, prompts, settings, and provider keys stay in the browser's localStorage. This local storage is **not encrypted by Atelier**; use a device account you trust and do not save sensitive content in a shared browser profile. Requests go directly to Groq or Ollama. Atelier contains no analytics, cookies, accounts, or tracking.

Google accounts, cloud sync, encryption across devices, administrator access, and paid plans are not enabled in the current static release. See the [account security plan](docs/account-security.md) before proposing a hosted version.

## About the maker

Atelier is built by an independent student developer. Personal contact and location details are intentionally not published in the app.

## Repository setup

Suggested GitHub description:

> A quiet workshop for language models — local-first chat for Groq and Ollama.

Suggested topics:

`chat` `groq` `ollama` `local-first` `llm` `threejs` `no-build` `single-file`

GitHub Pages can optionally serve the modular `index.html`. Hosted browser users should use Groq and their own localStorage key; browser-side Ollama access depends on host CORS configuration.

## License

MIT. See [LICENSE](LICENSE).
