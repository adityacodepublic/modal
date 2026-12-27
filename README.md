# Multimodal Live Assistant

Real-time voice, webcam, and screen-sharing assistant built on the Gemini Multimodal Live API (`gemini-3.8-live` via `@google/genai`). Streams bidirectional audio and video, renders live Vega-Lite charts and `@json-render` UI components, provides an editable Markdown board with `.docx` export, and lets the model inspect and drive opt-in DOM controls through structured `uiDiff` tool calls.

![Multimodal Live Assistant screenshot](https://github.com/user-attachments/assets/0b18134d-61c7-46fc-99f4-e97d9b4af434)

## What it does

- **Bidirectional voice, camera, and screen share:** AudioWorklet-based mic capture and PCM playback, webcam streaming (plus agent-triggered snapshots), screen capture, and file attachment streaming.
- **Generative UI & charts:** Renders structured UI specs (`@json-render/react`, `@json-render/shadcn`) and interactive Vega-Lite / Altair charts directly inside the chat stream.
- **Editable Markdown board:** Side-panel board with live editing, KaTeX math, syntax highlighting, and `.docx` export (`@m2d/remark-docx`).
- **Opt-in Agent UI control:** `list_agent_ui` and `interact_agent_ui` let the model click, type into, or send keys to elements annotated with `data-agent-component` and return a structured `uiDiff` (see [src/lib/toolcall/agent-ui/README.md](src/lib/toolcall/agent-ui/README.md)).
- **Live controls & debugging:** Opt-in live transcription toggle, tool-call log visibility toggle, and a banking demo tool suite (`src/lib/toolcall/banking/`).

## Quick start

**Requirements:** Node.js 18+ and [pnpm](https://pnpm.io/) (or npm).

```bash
pnpm install
pnpm dev
```

Open the local Vite URL printed in the terminal (default `http://localhost:5173`).

### Environment variables (optional)

By default, the app requests ephemeral Gemini Live tokens from `VITE_GEMINI_TOKEN_SERVER_URL`. Create a `.env.local` file to point at your own token server:

```bash
VITE_GEMINI_TOKEN_SERVER_URL=https://your-token-server.example.com/token
VITE_GEMINI_TOKEN_BYPASS_KEY=optional-dev-bypass-key
```

### Other scripts

```bash
pnpm build     # Production bundle (Vite)
pnpm preview   # Preview production build locally
pnpm lint      # Run ESLint
```

## Files that matter

- [src/App.tsx](src/App.tsx) — Ephemeral token setup (`gemini-3.8-live`), camera preview overlay, and top-level layout.
- [src/lib/live/multimodal-live-client.ts](src/lib/live/multimodal-live-client.ts) — WebSocket/Live API client, audio recorder/streamer, and attachment streaming.
- [src/components/chat/ChatScreen.tsx](src/components/chat/ChatScreen.tsx) & [MarkdownBoardPanel.tsx](src/components/chat/MarkdownBoardPanel.tsx) — Main conversation view, chart rendering, and editable Markdown board.
- [src/lib/json-render/](src/lib/json-render) — Component catalog and runtime renderer for generative UI.
- [src/lib/toolcall/](src/lib/toolcall) — Tool declarations and handlers for Agent UI (`agent-ui/`) and banking (`banking/`).

## Tech stack

React 19 · Vite 6 · TypeScript · Tailwind CSS v4 · `@google/genai` · `@json-render/*` · Zustand · Vega-Lite · KaTeX
