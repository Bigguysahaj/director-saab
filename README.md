# Director

A minimal, cinematic front end for AI video generation over [OpenRouter's video API](https://openrouter.ai/docs/guides/overview/multimodal/video-generation) — Seedance 2.5 first, but the model picker is driven live from OpenRouter's `/api/v1/videos/models` catalog, so anything else OpenRouter adds there (Veo, Hailuo, Wan, Grok Imagine, ...) shows up automatically.

A film is a project. The cast, Dailies strip, take log, stage layout, and Screen Test history each belong to one. See [projects](docs/architecture/projects.md).

## Setup

```bash
npm install
cp .env.example .env.local
# then put your key in .env.local
npm run dev
```

Get a key at https://openrouter.ai/settings/keys and set it as `OPENROUTER_API_KEY` in `.env.local`. The key is only ever read server-side (in route handlers under `src/app/api/`) — it's never sent to the browser.

Without a key, the app still runs in **demo mode**: the model picker shows a static fallback catalog so you can see the UI, but calling Action returns a clear "not configured" error instead of generating.

Two other keys are optional, and also server-only:

- `ARK_API_KEY` — BytePlus ModelArk, for Seedream image models (`modelark/…`) on Audition and Screen Test. Without it those models are left out of the picker, and a request for one returns 501.
- `ELEVENLABS_API_KEY` — voice lines in Send take. Without it, voice listing returns 503; an uploaded MP3 or WAV still works.

`DIRECTOR_DATA_DIR` overrides the `.data` directory (projects, cast, takes, screen tests, and local media). Leave it unset in normal dev. Restart `npm run dev` after changing environment variables.

### Sending takes with reference media

OpenRouter only accepts `https` reference URLs. Cloudflare R2 is the preferred storage option: set all five variables in `.env.local` and no ngrok tunnel is needed:

```dotenv
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET=
R2_PUBLIC_BASE_URL=
```

With R2 set, every new media file goes there: take references, finished takes, cast images and screen tests. The browser loads them from their public link. Files already in `.data/` stay on disk and keep working.

Use the bucket's public `https` URL (an `r2.dev` URL or a custom domain) for `R2_PUBLIC_BASE_URL`. Partial R2 configuration is an error. Restart `npm run dev` after changing environment variables.

For local disk storage instead, leave all R2 variables empty. References are stored under `.data/media/<project>/`; expose the dev server with ngrok:

```bash
ngrok http 3000
# then in .env.local:
PUBLIC_MEDIA_BASE_URL=https://<your-subdomain>.ngrok-free.app
```

Without R2 or an https `PUBLIC_MEDIA_BASE_URL`, sending reference media fails with a configuration error. Files in either store are public to anyone with the link. They are not expired on a timer. Deleting a project removes that project's media. Other cleanup is tracked in ENG-027 (issue #52, storage page).

The browser still sends `data:` URLs through `/api/generate`, and the server uploads them. Vercel limits request bodies to about 4.5 MB, so large video references need presigned direct-to-R2 uploads as a follow-up.

## How it's wired

- `src/lib/openrouter.ts` — server-only client for OpenRouter's video endpoints (create job, poll job, fetch rendered content).
- `src/app/api/models` — proxies the live model catalog (falls back to `src/lib/models.ts` if no key is set or the call fails).
- `src/app/api/generate` — submits a job (`POST /api/v1/videos`), first swapping `data:` references for public R2 or local storage links.
- `src/app/api/media/[project]/[filename]` — serves those stored references to OpenRouter.
- `src/app/api/generate/[id]` — polls job status, and saves the finished video to the take log. Once a take has failed or its video is saved, it answers from the log without asking OpenRouter.
- `src/app/api/generate/[id]/content` — redirects to the finished video in R2, or serves it from disk. Until a copy is saved it streams from OpenRouter, since OpenRouter's content endpoint needs the same `Authorization` header as the rest of the API (it can't be linked to directly from the browser).
- `src/lib/imageProvider.ts` — image calls. A `modelark/…` id goes to ModelArk; anything else goes to OpenRouter. A missing key for that provider is a 501.
- `src/app/api/character-sheet`, `src/app/api/image-edit`, `src/app/api/screen-test` — paid image jobs (a 9-shot sheet grid, one sheet edit, a screen test).
- `src/app/api/image-models` — the DoP picker: live OpenRouter image models that accept at least two references, plus ModelArk models when `ARK_API_KEY` is set.
- `src/app/api/tts` and `src/app/api/tts/voices` — ElevenLabs voice lines for Send take.
- `src/lib/takeLog.ts` — every submitted video job is logged under `.data/takes/<jobId>/`; with R2 set, its media is in R2.
- `src/components/Studio.tsx` — the page: prompt, model/duration/resolution/aspect-ratio controls, the viewer, and the "Dailies" history strip (persisted to `localStorage`, per project).

Image providers, Send take references, voice lines, and the on-disk layout are written up in [images, voice, and takes](docs/architecture/images-and-takes.md).

## Notes

- The Dailies strip lives in the browser's `localStorage`, per project, capped at 60 takes. Clearing site data clears that reel. The server take log under `.data/takes/` is separate and is kept.
- Image-to-video (reference frame) support is wired for any model whose catalog entry reports `supported_frame_images`; it sends a single first-frame reference. Video, image and audio references (`input_references`) go through the "Send a stage take" panel, for models that accept a video reference.

## Stage poses and tests

`/stage` includes 14 static poses, a reusable pose library, and pose
keyframes on the 8s timeline. Select a mannequin, enter **Pose**, and use the
library to apply or save a pose. Assign a cast member to save poses for that
character. **Export saved** backs up the browser library; **Import pack** adds
compatible pose packs. Saved poses are local to this browser. A mannequin key
stores the pose at the playhead; joint rotations lerp between those keys.

Use Node.js 22. Install dependencies with `npm ci`, then run:

```bash
npm run check       # TypeScript, ESLint, unit and component tests
npm run test:watch  # Vitest during development
npx playwright install chromium
npm run test:e2e    # Starts a dedicated stage server on port 3100
```

The browser tests need a machine with Chromium's system dependencies; Linux CI
uses `npx playwright install --with-deps chromium`. An existing browser can be
selected through `PLAYWRIGHT_CHROMIUM_EXECUTABLE`. If Next.js is already running,
set `PLAYWRIGHT_BASE_URL=http://localhost:3000` to reuse it (Next.js locks a project
to one development server). Tests still use isolated browser storage. Failed browser traces are saved
in `test-results/`.

See [posing architecture and roadmap](docs/architecture/posing.md) for the pose
pack format, pose keyframes, code boundaries, and test scope. Character demeanor
and text/voice control described there are not implemented.

Paused work: [pose library handoff, 2026-09-25](docs/handoffs/2026-09-25-pose-library.md)
records implementation status and the remaining browser verification.

Blocking, the `director-stage-scene/v1` file, camera moves, and clip capture
are in [stage architecture](docs/architecture/stage.md). The worked scene is
[`docs/scenes/purse-hook.json`](docs/scenes/purse-hook.json).
