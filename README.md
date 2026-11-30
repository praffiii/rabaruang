# RabaRuang

Follow what a lecturer draws on the board, using only your own phone. Built for blind, low-vision, Deaf and hard-of-hearing university students in Indonesia.

- **Raba** (main mode, for blind and low-vision students): point the camera at the board, then slide a finger over the screen. The curve plays a tone whose pitch follows its height, the phone vibrates on lines, and labels are spoken where the finger stops. With TalkBack on, every label is still reachable.
- **Sorot** (for Deaf and hard-of-hearing students): the lecturer's words appear as Indonesian captions, and when they name a part ("titik B"), that part is ringed on the board.

Everything runs on the phone. After a one-time download, both modes work in airplane mode, with no cloud AI and no API key.

> **Status:** prototype for STACK 2026 (GDGoC ITB, Case 1: Smarter Campus and Learning). Not yet tested with blind or Deaf students. The redesign below is in progress.

## How it works offline

| Part | How |
|---|---|
| Read text on the board | PP-OCRv6 small via `react-native-executorch`, on the phone (24 MB, downloaded once) |
| Find axes, curves and shapes | Plain image processing in TypeScript, no AI |
| Build the board and its summary | Fixed rules |
| Captions | Android's on-device speech recognizer, Indonesian pack |
| Mark what the lecturer names | Word matching against labels found on the board |

## Repository

| Path | What |
|---|---|
| [`app/`](app) | The Android app (Expo, React Native). Install, build and test steps are in [app/README.md](app/README.md). |
| [`docs/product-definition.md`](docs/product-definition.md) | What we build and the rules it must keep (Bahasa Indonesia). The source of truth. |
| [`docs/technical-plan.md`](docs/technical-plan.md) | How the app meets the product definition. |
| [`docs/design/`](docs/design) | The redesign: [design decisions](docs/design/redesign.md), [HTML mocks](docs/design/mock), and the [Figma file](https://www.figma.com/design/8OzhziFSb8QS3GVkzKyNOU). |
| [`docs/research/`](docs/research) | Accessibility research behind the design, with sources. |
| [`legacy/web-prototype/`](legacy/web-prototype) | The first web demo. It used cloud AI, so it was replaced by `app/`. |

## Quick start

```bash
cd app
bun install
bun test src
bunx expo run:android
```

See [app/README.md](app/README.md) for the offline test checklist and release builds.

## AI assistance

Material AI assistance, disclosed as the STACK 2026 rules require:

- **Claude Code (Anthropic)** was used as a coding agent for the TypeScript board-vision code, the Kotlin TalkBack view ([`app/modules/raba-touch`](app/modules/raba-touch)), the React Native screens and the tests, working to the tech lead's specifications and review.
- **Gemini 4 Neon (Google, via Antigravity)** was a second reviewer: it reviewed the redesign approach and most pull requests before merge. Its findings were checked before anything was changed.
- **Semifinal video and proposal cover.** The classroom footage that opens the video and the narration at 0:05 were generated with ElevenLabs. The hand over the phone is an image from Figma's image generator. The illustration on the proposal's cover was generated with ChatGPT (OpenAI). Claude Code built the video's animated scenes and assembled the edit. The phone screens in the video are recordings of the app, except the scan, which is a reenactment and is labelled as one on screen.
- **At runtime the app uses no generative or cloud AI.** The only models it runs are on the phone: PP-OCRv6 small to read text, and Android's speech recognizer for captions. Axes, curves and shapes come from plain image processing.
- The first web demo in [`legacy/web-prototype/`](legacy/web-prototype) sent board photos to Google Gemini in the cloud. It is archived and is not part of the app.

## License

[MIT](LICENSE) © 2026 Tim kita ke bandung?
