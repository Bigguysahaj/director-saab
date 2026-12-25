# Images, voice lines, and take logs

Status: implemented.

This is the path from a cast photo or a recorded stage take to a paid image
or video call, and what is kept on disk afterwards. Pose keyframes are in
[posing](posing.md).

## Image providers

`src/lib/imageProvider.ts` is the switch for every paid image route.

- A model id that starts with `modelark/` uses BytePlus ModelArk
  (`src/lib/modelark.ts`) and requires `ARK_API_KEY`.
- Any other id uses OpenRouter image generation and requires
  `OPENROUTER_API_KEY`.
- A missing key returns **501** with the variable name in the error. The
  other provider's key is not a substitute.

ModelArk always asks for a `2K` image and accepts image references only. An
id missing from the price table in `modelark.ts` throws before the request.
Callers that do not get a provider cost fall back to `IMAGE_PRICE_PER_CALL`
in `src/lib/imageModels.ts`.

`GET /api/image-models` feeds the DoP picker. It keeps OpenRouter models
whose input modalities include `image` and whose `input_references` max is
at least 2. Without `OPENROUTER_API_KEY`, or when the live catalog is empty
or unreachable, it uses `FALLBACK_IMAGE_MODELS` and returns `live: false`.
Either way the ModelArk list is appended when `ARK_API_KEY` is set.

## Image routes

| Route | Body | Result |
| --- | --- | --- |
| `POST /api/character-sheet` | `photo` data URL, optional `model` | One 9-shot grid. The browser crops it (`src/lib/characterSheet.ts`). |
| `POST /api/image-edit` | `image` data URL, `prompt`, optional `model` | One edit. The server wraps the prompt so layout and identity stay, and the user's text is the change. |
| `POST /api/screen-test` | See modes below. | One image, added to the project's Screen Test history. |
| `GET /api/screen-test` | — | The project's Screen Test history, newest first. |

Both Screen Test calls take `?project=<id>` and use the active project
without it. An unknown id is a 404 before anything is paid for, and switching
projects while an image generates does not move the result.

Screen Test is three modes, chosen by which fields are set:

- **edit** — `image` plus `prompt`, no cast. Reference image 1 is the picture to change.
- **cast** — `cast` entries (`name`, `images`), a `prompt`, and an optional scene `image`. The scene image, when present, is reference image 1.
- **stage** — `stagePhoto` plus cast entries that also have `colorLabel`. `prompt` is optional and is appended as `DIRECTOR'S NOTE`. Reference image 1 is the stage photo. `buildScreenTestPrompt` treats mannequin blocking as fixed: one person per mannequin, no invented contact. That prompt exists because an early test merged two mannequins into one couple.

`image` and `stagePhoto` together are rejected. A stage photo with no cast is rejected. Anything except a stage photo requires a prompt. Each cast entry needs a name and at least one image. The server does not know the live catalog's reference cap; the client checks it before sending.

Each project has its own Screen Test history. Input images are not stored, only the result file and a short description (`kind`, cast names, whether a scene image was sent).

On Audition, each paid edit of a sheet is saved as a candidate as soon as it returns. The main sheet changes only when a candidate is promoted, and the old one then becomes a candidate (`src/lib/castStore.ts`). Send take and Screen Test do not tick candidates by default.

## Send take

`SendTake` is shown for video models with `supports_video_reference`
(`Studio.tsx`). On a live catalog, `normalizeModel` uses an explicit
reference-type list when the catalog has one. Otherwise Seedance 2.x ids
(`bytedance/seedance-2…`) and exactly `minimax/hailuo-3` count; `hailuo-3-max`
does not. The fallback catalog lists its own flags.

Nothing is submitted until **Confirm & generate**. Preview builds the same
request and shows a cost when the model has token rates, otherwise "unknown"
(`estimateVideoCost` in `src/lib/videoReference.ts`). The reference video's
seconds are billed too, at the video-input rate. A resolution with its own rate
uses it, any other uses the base rate (`tokenRates` in `src/lib/models.ts`). The
estimate assumes audio is on.

`buildInputReferences` is the limit check:

- Video: MP4 or MOV, 2–15 seconds. WebM is rejected. One video.
- Images: at most 9.
- Audio: MP3 or WAV, more than 0 and at most 15 seconds, and only when a
  video or an image is also attached.

Prompt hints use `@Video1`, `@Image1`, `@Audio1` in that reference order.
Cast images come first, then uploads, so the first ticked cast image is
`@Image1`. The upload control caps extra files at 3 (`MAX_CHARACTER_IMAGES`);
the 9-image ceiling still applies to cast images plus uploads together.

**Which cast images are ticked.** `castImageOptions` sends, by default, the
sheet and close-up. Screen Test shares it, and falls back to the front shot or
the photo for a member with no sheet. Candidates start unticked. Any image can
be unticked. **Use cast sheet** drops the cast images and leaves uploads. The
cast menu only lists members who already have a sheet.

**Voice line.** **Generate voice line** loads `GET /api/tts/voices` and
submits `POST /api/tts` with `{ text, voiceId }`. The server calls ElevenLabs
`eleven_v3` and returns `audio/mpeg`. Text must be non-empty and at most 500
characters. Missing `ELEVENLABS_API_KEY` is **503**; a provider failure is
**502**. The MP3 is handed back as a file named `voice-line.mp3` and then
follows the same audio rules as an upload. Without the key, upload an MP3 or
WAV instead.

`POST /api/generate` still requires `OPENROUTER_API_KEY` (**501** without it).
`stage` and `project` are logged and are not forwarded. `data:` references are
swapped for public https URLs (`publishDataReferences`) before `createVideoJob`.
A request with no project uses the active one. An unknown id is logged as no
project, and its media is stored under `untitled/`. The job is already paid for
when logging runs: a log failure is printed and the route still returns **202**.

## After a job is sent

Studio puts the take in Dailies as pending as soon as the job exists, so it
survives a reload. On load it picks up polling for every unfinished take in
every project's Dailies. A finished job lands in the project it was sent
from, even if another project is showing.

`src/lib/pollJob.ts` does the polling and retries when a poll fails. After
several failures in a row it gives up. A job sent since the page loaded is
then marked failed, although it may still finish (and be billed) at
OpenRouter. A take picked up after a reload stays pending, so the next load
tries again.

The rendered video is saved when a poll sees the job complete, so nothing is
saved while no page is polling. `GET /api/generate/[id]/content` serves the
saved copy, which outlives the OpenRouter link: a redirect when it is in R2,
the file when it is on disk. Until there is one it streams from OpenRouter and,
with R2 set, tries the save again.

## What is stored

`DIRECTOR_DATA_DIR` overrides the root (default `.data`, gitignored). Records
(JSON files) are always on disk. The media in this table is on disk only when
R2 is not set.

| Path | Contents |
| --- | --- |
| `projects/projects.json` | Project list and the active project. The active id is server-side, so all pages share it. |
| `projects/<id>/cast/` | That project's roster, photos, sheets, and candidates. |
| `projects/<id>/screen-test/` | That project's Screen Test history. Default's is `screen-test/` at the root, from before it was per project. |
| `media/<project>/<uuid>.<ext>` | Reference files published for OpenRouter. |
| `takes/<jobId>/` | `take.json`, reference files, optional `stage.json`, and the output video once the job completes. |
| `takes/.index/<project>.json` | The project's take ids and highest take number. Rebuilt from the takes if it is missing or unreadable. |

With all five `R2_*` variables set, new media goes to the bucket instead
(`src/lib/mediaStore.ts`):

| Key | Contents |
| --- | --- |
| `<project>/<uuid>.<ext>` | Reference files. |
| `<project>/cast/<memberId>/` | Cast images. |
| `<project>/screen-test/` | Screen Test results. |
| `<project>/takes/<jobId>/` | The rendered video. |

A record holds a bare filename for a file on disk and the full key for one in
R2, so older files on disk keep working after R2 is set. They are not moved.

Dailies (`src/lib/history.ts`) are a separate browser reel: `localStorage`,
per project, 60 takes. Clearing site data clears Dailies and leaves the take
log.

On disk, `logSubmittedTake` stores the browser's `data:` bytes in the take
folder; the provider receives the published https URLs, not those files. With
R2 set, the log keeps the R2 links that were sent. The video is saved as
`<project>_take-<NN>_<YYYYMMDD-HHMM>.mp4` (local time), numbered per
project. Takes logged before numbering keep `output.mp4`.

Deleting a project removes its media first: everything under its R2 prefix, or
its reference files on disk. If that throws
(including a partial `R2_*` config), the project is left in place and the
delete can be retried. Its takes, cast, and Screen Test history go after
that. Deleting the final project recreates **Default**. Reference files, and
everything in R2, are public to anyone with the URL. Only a project delete
removes reference files and saved videos; `untitled/` media is not tied to one.

## Pitfalls

- Set all five `R2_*` variables or none. A partial set throws
  `MediaConfigError` on publish and blocks project delete.
- Local media needs an https `PUBLIC_MEDIA_BASE_URL` (an ngrok tunnel in
  dev). OpenRouter does not accept `data:` or plain `http` reference URLs.
- Restart `npm run dev` after changing env vars.
