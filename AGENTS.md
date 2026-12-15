# live-translation-app

The application has not been initialized. The architecture, features and tools
below are planned. Check the repository for current implementation status.

## Product vision

Build a real-time, AI-powered video and voice platform where two people can
each speak their native language. Use live translation, translated captions
and speech synthesis. Support English and Turkish initially.

> Your language. Their language. One conversation.

The final brand name is undecided. Keep branding centralized and configurable.

## Planned architecture

Use a TypeScript-first monorepo with npm workspaces.

| Path | Responsibility and planned stack |
| --- | --- |
| `apps/web` | React, Vite, Tailwind CSS, React Router, Motion, Lucide React and i18next. Use Zustand only when shared state is necessary. |
| `apps/api` | Node.js, Express, Socket.IO, Zod, Pino and Helmet |
| `services/speech` | Local Whisper.cpp with CUDA acceleration when available |
| `packages/shared` | Shared types and contracts |
| `docs` | Project documentation |

Use WebRTC for peer-to-peer media and Socket.IO for signaling and room
coordination. Use browser translation where supported, the SpeechSynthesis
API for speech output and the Web Audio API for audio processing.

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
- Favor readable, maintainable code. Keep business logic separate from UI components.
- Reuse components where appropriate.
- Handle loading, empty, error and permission states.
- Clean up listeners, timers and media streams.
- Preserve existing functionality. Avoid unrelated refactoring and speculative features.

## Testing

Planned tools include Vitest, Playwright, ESLint, Prettier and GitHub Actions.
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
