# Projects

Status: implemented. One active project is stored on the server so `/`,
`/stage`, `/audition`, and `/screen-test` can share it without a query
string on every navigation.

Checked against `src/lib/projectStore.ts` and the callers below.

## What follows a project

| Data | Where | Scoped |
|---|---|---|
| Roster, photos, sheets, `stageColor` | `<data>/projects/<id>/cast/` | yes |
| Reference media sent to a video model | `<data>/media/<id>/`, or R2 key `<id>/<uuid>.<ext>` | the id on that generate request |
| Take log and rendered video | `<data>/takes/<jobId>/` (`take.json` field `project`) | stamped when the job is submitted |
| Dailies strip | `localStorage` key `director.dailies.v1` for `default`, otherwise `director.dailies.v1:<id>` | this browser, max 60 takes |
| Screen Test history | `<data>/screen-test/` | no |
| Stage layout | `localStorage` `director-stage-layout-v3` | no |
| Pose library | `localStorage` `director-pose-library-v1` | no |
| Audition image-model choice | `localStorage` `director:cast-sheet-model` | no |

`<data>` is `DIRECTOR_DATA_DIR`, or `.data` under the working directory when
that variable is unset (`src/lib/dataRoot.ts`). The directory is gitignored.

Disk state (cast, takes, media) is shared by every browser pointed at this
server. `localStorage` is not.

## Active project

`projects.json` is `{ projects, activeId }` under `<data>/projects/`.
The first read creates `{ id: "default", name: "Default" }` and, when
`<data>/cast/` still exists and the default project has no `cast/` folder,
moves that legacy roster in place so member ids and files stay the same.

Studio is the only page that changes it: the header picker sends `PATCH`
`{ activeId }`, and creating or deleting a project updates `activeId` in the
same file. Audition, Screen Test, and the stage cast panel read whatever is
active:

- Audition and Screen Test load once, when the page mounts. A switch made in
  another tab is invisible until reload.
- The stage **+ Cast** popover calls `GET /api/cast` with no `?project=` each
  time it opens, so it sees a switch made since the stage page loaded.
- A cast route with `?project=<id>` uses that id. An unknown id is 404.
  Omitting the parameter uses `activeId`.

`POST /api/generate` accepts `project` on the body. Studio sends the project
that was showing when the user pressed Action or Send take, and the Dailies
entry stays on that project if they switch before the job settles. An unknown
id is dropped, not rejected: a job that is created is logged with
`project: null`, and any `data:` reference is stored under the media prefix
`untitled/`. A missing media configuration still fails the request before a
job exists. `stage` on that body is logged and is not sent to OpenRouter.

## Ids and names

The id is a slug of the name at creation time: lowercased, runs of
non-alphanumerics collapsed to `-`, leading and trailing hyphens removed.
It must match `^[a-z0-9]+(?:-[a-z0-9]+)*$`. A blank name, or a name that
slugs to nothing (`!!!`), is rejected.

Names are unique by that slug. `Pilot` and `pilot` cannot both exist.
Rename changes the label only. The id, cast paths, media keys, and take
folders stay put. The rendered filename uses the id, not the display name:
`<id>_take-<NN>_<YYYYMMDD-HHMM>.mp4` (local time). Takes logged before
numbering keep `output.mp4`.

A later project can reuse a freed name. Its id is numbered past any id that
already exists, including the renamed project's old slug. Renaming `pilot`
to `Season 1` and creating `Pilot` again yields id `pilot-2`.

`projects.json` and `roster.json` are replaced by writing a temp file and
renaming it (`src/lib/writeJson.ts`). A reader sees the previous file or the
finished one.

## HTTP

`/api/projects`:

| Method | Body | Result |
|---|---|---|
| `GET` | | `{ projects, activeId }` |
| `POST` | `{ name }` | `201` and the new project, now active |
| `PATCH` | `{ activeId }` | switch |
| `PATCH` | `{ id, name }` | rename |
| `DELETE` | `{ id }` | the list after deletion |

Unknown ids are 404 (`ProjectNotFoundError`). Other validation failures are
400 with `{ error }`.

## Delete

The Studio control is disabled while a video job is `pending` or
`in_progress`. The server does not have that guard.

Order in `deleteProject`:

1. `mediaStore().deleteAll(id)`. Reference objects are public by URL, so
   they go first. A store error (including a partial `R2_*` configuration)
   throws and leaves the project, its folder, and its media in place.
2. Take directories whose `take.json` has `project` equal to that id,
   including `output` video files beside the log. A missing or unreadable
   `take.json` is skipped. Takes for other projects stay.
3. `<data>/projects/<id>/` (the cast tree).
4. If that was the last project, a new empty `default` / `Default` is created
   and selected. Otherwise, when the deleted id was active, `activeId`
   becomes the first project still in the list.

This browser's Dailies key for that id is cleared by Studio after a
successful delete. Another browser's Dailies key is not. Screen Test history,
the stage layout, and the pose library are not deleted.

## Cast across projects

Audition shows the active roster. When that roster is empty it offers **Bring
in** (copy) from other projects. A member card can copy or move into another
project.

`transferMember` writes a full copy first: new id `cast-<uuid>`, `stageColor`
cleared, image files copied, then the target `roster.json` updated. A failure
in that stretch deletes the new member folder and leaves the source roster
unchanged. `move` deletes the source member only after that copy is in place.
Copying the same member twice creates two independent ids.

The stage stores `castId` on the mannequin inside the shared layout, and
copies the mannequin color onto that member's `stageColor` in whichever
roster is active at assign time. Screen Test's "this is a /stage photo" path
selects members by `stageColor` on the active roster. After a project switch
the figures on screen can still name ids from the previous roster, while
Screen Test reads the new roster's colors.

## Code

- `src/lib/projectStore.ts` — list, create, rename, delete, `resolveProjectId`, `withProject`.
- `src/lib/projects.ts`, `src/components/ProjectPicker.tsx`, `src/components/Studio.tsx` — the only UI that switches the active project.
- `src/lib/castStore.ts` — roster path and `transferMember`. `src/app/api/cast` uses `withProject`.
- `src/lib/history.ts` — per-project Dailies keys.
- `src/lib/takeLog.ts`, `src/lib/mediaStore.ts`, `src/lib/mediaReference.ts` — take rows and public reference objects.
- `src/lib/screenTestStore.ts` — one history, not per project.
- `src/lib/stageSnapshots.ts` — `STAGE_LAYOUT_KEY`.
