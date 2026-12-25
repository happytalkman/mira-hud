# MIRA-HUD

> ⚠ **This is the HUD only. The MIRA Humanoid is NOT part of this repo.**
> The particle-figure face of MIRA (assembly, states, voice-driven energy) lives in a separate
> repository with its own access. What you get here is the interface around her: the field,
> the ring, the light lines, the particle core and the status bar. The singer in the centre is a separate,
> original character made from public-domain parts, not that Humanoid.

An animated **violet AI-agent HUD**, the interface of MIRA, the second voice of
[Apex](https://reznikov-engineering.com/apex), released open source.

**Tap the orb and talk to her.** She listens, thinks with Claude, answers out loud and listens again,
until you stay silent. Tap while she speaks to interrupt, or press Esc to stop. You can also type.
See [Voice conversation](#voice-conversation) for the setup and for where your words go.
Press **Design dial** (top right) to change every number of the look live with sliders.
The ring and status bar are **hand-written SVG / CSS**; the field is one fragment shader; the
particle core and the orbiting light lines are a small `react-three-fiber` scene (skipped under
`prefers-reduced-motion`); and the WebGL wave backdrop + the overview lamp panel are
**MIT community components from [21st.dev](https://21st.dev/community/components)**
(see [CREDITS](./CREDITS.md)).

> Built with Next.js 16 + React 19. Runtime deps: `lucide-react` (icons) and
> `three` / `@react-three/fiber` / `@react-three/postprocessing` (the 3D core and lines),
> all MIT-licensed.

## Live demo

**[mira-hud.vercel.app](https://mira-hud.vercel.app)** - the same code, running.
Tap the orb, then open the Design dial.

## Run it yourself

```bash
npm install
npm run dev
# open http://localhost:3000
```

Then `npm run build` for a production build, or deploy to Vercel in one click.

## Voice conversation

She needs a Claude API credential on the server. Add an ElevenLabs key as well for a natural voice that
laughs, sighs and whispers; without it the browser's own voice reads her words:

```bash
cp .env.example .env.local   # then put ANTHROPIC_API_KEY and ELEVENLABS_API_KEY in it and restart
# or: ant auth login         # ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

| Step | Done by | Where your words go |
|------|---------|---------------------|
| Hearing | The browser's speech recognition (Chrome, Edge, Safari) | The browser maker's service: Chrome sends the audio to Google |
| Thinking | Claude Opus 5.6, through `app/api/chat` | The text goes to the Claude API, which keeps it for up to 30 days |
| Speaking | ElevenLabs `eleven_v4_turbo`, or the browser's speech synthesis without a key | Her words go to ElevenLabs; the browser prefers an on-device voice |

The conversation is kept in the open page only; reloading it starts over. Korean and English are built in.

**Before you deploy it:** every conversation is billed to your keys. `lib/guard` protects them:

| Setting | Effect |
|---------|--------|
| `MIRA_PASSWORD` | Visitors enter it once; a cookie remembers them for 30 days |
| `MIRA_PUBLIC=1` | Anyone may talk, without a password |
| `MIRA_DAILY_TURNS` | Turns a day for all visitors together (default 300) |

A production server (`npm start`, Vercel) with neither of the first two refuses to talk; `npm run dev` stays open.
Each visitor also gets at most 12 turns a minute. The counts live in the server's memory, so they restart with it and
each serverless instance counts for itself: set a spending limit in your Claude and ElevenLabs accounts too.
Browsers allow the microphone only on `https` or `localhost`.

## What's inside

| Piece | What it does |
|-------|--------------|
| `MiraWorld` | Stacks every layer and feeds them the voice level |
| `useConversation` | The conversation loop: listen, think, speak, listen again |
| `MiraChat` | Captions, and a line to type instead |
| `lib/elevenVoice` | The ElevenLabs connection and voice list (server only) |
| `lib/guard` | Password, rate limit and daily limit |
| `lib/voicePlayer` | Plays the streamed voice without gaps and measures its loudness |
| `lib/speech` | The browser's speech recognition and sentence-by-sentence speech |
| `app/api/chat` | Streams Claude's reply; the key never reaches the browser |
| `MiraHologram` | The singer in the ring: lip-sync, expressions, gaze, stage lights (`three`); the particle core shows until she has loaded |
| `lib/expression` | Picks her expression from the words and acting cues of a reply |
| `scripts/build-hologram.mjs` | Builds her figure from CC0 MakeHuman assets |
| `MiraField` | Her violet field: folded ridges, soft membranes and smoke (one fragment shader) |
| `MiraRing` | The gold ring frame (pure SVG) |
| `MiraCore3D` | The particle core, plus the far waves and the glow pass (`react-three-fiber` + bloom) |
| `MiraCoreMatter` | The thin light lines orbiting the ring, with smoke and star dust |
| `MiraStatusBar` | The equalizer + state label at the bottom |
| `MiraDial` | The Design dial panel: every number of the look as a slider, kept in the browser |
| `ShaderBackground` | Animated WebGL wave backdrop, tinted violet (MIT component from 21st.dev, see CREDITS) |
| `MiraOverviewPanel` | Top-left HUD: clock, the visitor's weather, "On this day", social links |
| `lib/miraStage` | Turns the look on/off and holds the per-frame values every layer reads |
| `lib/miraDial` | Every key number of the look in one table |
| `app/api/weather` | Keyless [open-meteo](https://open-meteo.com) proxy for the panel's weather |
| `app/api/onthisday` | One "on this day" event from Wikipedia's free public feed |

## Customise

- **The look, live** → press **Design dial**. 40 sliders in 9 groups (centre lines, smoke, star dust, ring and centre light, her voice, far waves, floating particles, background, glow). Moves are kept in your browser; double-click a slider to send it back; **HER STATE** switches her between standby, listening, processing and speaking while you tune.
- **Ship your own look** → press **COPY MY NUMBERS**, then put those values in the `def` column of `lib/miraDial.js`. **LOAD NUMBERS** pastes a set back in.
- **Social links** → edit `TILES` in `components/MiraOverviewPanel.tsx`.
- **Weather** → auto-detects the **visitor's** city on Vercel (geo headers); anywhere else the panel offers **Use my location**, which asks the browser first.
- **Her character** → edit `SYSTEM` in `app/api/chat/route.ts`.
- **Her looks** → edit `LOOK` in `scripts/build-hologram.mjs` and run it (the steps are at its top; it needs `npm install`).
- **Her voice** → pick one above the text line, or set `ELEVENLABS_VOICE_ID`. For another service, replace `lib/elevenVoice.ts`.
- **Debug views** → add `?mira_debug=orb|mask|breakup|near|hot|nearhot|core|corehot` to the URL to see each layer alone.

## Accessibility

The orb is a real, focusable button with a spoken label, and the field, the singer and the 3D layers are skipped
under `prefers-reduced-motion` (the ring and status bar remain).

## Not included (on purpose)

This repo is the **HUD only**. It does **not** include:

- **The MIRA Humanoid** - her particle-figure face is a separate product with its own access.
- **The production voice call** - the production MIRA talks over a live speech connection with her own
  voice. This repo uses browser speech recognition and ElevenLabs or browser voices instead.

## License

Code is released under the **[MIT License](./LICENSE)** - use it, fork it, ship it.

The **names "MIRA" and "Apex" and the Reznikov Engineering branding are not part of this license.**
If you build on this, please use your own product name and branding.

---

Made by [Ruben Mouradian, Reznikov Engineering](https://reznikov-engineering.com).
If you use it, a link back is appreciated (not required).
