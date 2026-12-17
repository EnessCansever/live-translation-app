# live-translation-app

The repository contains a React verification screen, an Express `GET /health`
endpoint, shared Zod contracts and CI. The translation and speech synthesis
evaluation pages are development tools. Keep them outside production entries.
Speech integration and calls are planned. See [architecture](docs/architecture.md).

## Product vision

Build a real-time, AI-powered video and voice platform where two people can
each speak their native language. Use live translation, translated captions
and speech synthesis. Support English and Turkish initially.

> Your language. Their language. One conversation.

The final brand name is undecided. Keep branding centralized and configurable.

## Architecture direction

Use a TypeScript-first monorepo with npm workspaces.

| Path | Responsibility and planned stack |
| --- | --- |
| `apps/web` | React, Vite, Tailwind CSS, React Router, Motion, Lucide React and i18next. Use Zustand only when shared state is necessary. |
| `apps/api` | Node.js, Express, Socket.IO, Zod, Pino and Helmet |
| `services/speech` | Planned persistent Python TTS service using FastAPI and Uvicorn, subject to compatibility and resource checks |
| `packages/shared` | Shared types and contracts |
| `docs` | Project documentation |

Start with manual capture and half-duplex playback using Web Audio. Validate
client-side voice activity detection before automating segmentation. Plan for
full-duplex peer-to-peer WebRTC media and Socket.IO signaling and room coordination later.

Route speech requests through Node.js. Use whisper.cpp with CUDA when
available for original-language transcription, then translate in the browser.
Prefer local neural TTS with local SpeechSynthesis as a fallback. Never switch
to a remote speech provider without explicit consent.

Keep model files and machine-specific settings out of Git. Check
[model licenses](docs/model-licenses.md) before distribution or deployment.
Piper DFKI is experimental and blocked for commercial deployment pending review.

Keep AI providers behind clear interfaces so commercial providers can be
adopted later without rewriting business logic. Avoid unnecessary dependencies
and premature abstractions.

## Design system

Aim for a premium, minimalist and consistent visual identity. Make the audio
waveform a core brand element. Preserve approved design references when provided.

| Color token | Value |
| --- | --- |
| Light background | `#F4F5F6` |
| Dark background | `#0D0F12` |
| Graphite surface | `#17232B` |
| Mint accent | `#6EE7B7` |
| Deep green | `#047857` |

Use Geist as the primary font, Instrument Serif for editorial accents and
Lucide for icons. Support light, dark and system themes.

Use restrained motion, consistent spacing, accessible contrast and responsive
layouts. Avoid excessive gradients, distracting decoration, unnecessary cards
and generic AI-generated UI patterns.

## Internationalization

- Default the interface to English and support Turkish as the second language.
- Keep interface language independent of spoken language.
- Use translation resources for all user-facing strings.
- Persist language and theme preferences.
- Use English for source code, identifiers, documentation and commit messages.

## Planned user experience

Support desktop and mobile browsers. Initial features include the following.

- Guest access without mandatory registration, two-person rooms and invitation links
- Camera and microphone preview, video and audio calls, and connection recovery
- Live translated captions, translated speech and translated text chat
- Device, translation and caption settings

Allow temporary visual previews. Apply changes only through an explicit
**Save changes** action and disable it when nothing has changed. **Cancel**
must restore previous settings. Ask for confirmation before discarding unsaved
changes.

## Security and privacy

- Never commit secrets or credentials. Keep sensitive configuration server-side.
- Validate incoming HTTP and socket payloads. Limit requests and resource usage.
- Use unpredictable room identifiers. Enforce membership and the two-person limit.
- Do not persist audio or video recordings by default.
- Never log private conversations or transcripts.
- Release media tracks and other resources when sessions end.
- Clearly disclose how speech is processed.
- Never claim end-to-end encryption unless verified.

## Development cost

The initial budget for development and local testing is zero. Prefer free,
local and open-source solutions. Obtain explicit approval before introducing
paid APIs, subscriptions or infrastructure that incurs costs.

## Code quality

- Use strict TypeScript across the monorepo. Avoid unjustified `any` types.
- Write idiomatic, readable, maintainable code specific to this project.
- Use clear, consistent names. Avoid premature abstractions and overengineering.
- Keep business logic separate from UI components.
- Comment only when needed to explain non-obvious decisions, constraints or
  trade-offs. Avoid redundant explanations, decorative comments, emojis,
  banner separators and unnecessary JSDoc.
- Reuse components where appropriate.
- Handle loading, empty, error and permission states.
- Clean up listeners, timers and media streams.
- Preserve existing functionality. Avoid unrelated refactoring and speculative features.

## Documentation and communication

- Keep documentation concise, factual and natural. Avoid generic marketing
  language and repetitive boilerplate.
- Check the repository before describing implementation status. Keep that
  status accurate as the project evolves.
- Write concise English commit messages using Conventional Commits. Describe
  the actual change.

## Testing

Run `npm run lint` and `npm run format:check` from the repository root.
GitHub Actions runs these checks, type checks and builds for all workspaces.
Vitest and Playwright remain planned.
Run relevant existing checks after changes. Never report a test as passing
unless you ran it and observed it pass. Clearly identify unverified behavior.

## Workflow

- Work incrementally within the requested phase. Implement future phases only
  when explicitly requested.
- Before editing, inspect relevant files and understand the existing architecture.
- After editing, summarize modified files, explain important decisions and
  report test results, verification gaps and remaining issues.
- Do not commit, push, deploy or perform destructive operations unless explicitly
  requested.
