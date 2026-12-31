# Projects

Status: implemented. One active project is stored on the server so `/`,
`/stage`, `/audition`, and `/screen-test` can share it without a query
string on every navigation.

## What follows a project

| Data | Where | Scoped |
|---|---|---|
| Roster, photos, sheets, `stageColor` | `<data>/projects/<id>/cast/` | yes |
| Reference media sent to a video model | `<data>/media/<id>/`, or R2 key `<id>/<uuid>.<ext>` | the id on that generate request |
| Take log and rendered video | `<data>/takes/<jobId>/` (`take.json` field `project`), listed per project in `<data>/takes/.index/` | stamped when the job is submitted |
| Dailies strip | `localStorage` key `director.dailies.v1` for `default`, otherwise `director.dailies.v1:<id>` | yes, in this browser, max 60 takes |
| Screen Test history | `<data>/projects/<id>/screen-test/`; for `default`, `<data>/screen-test/` | yes |
| Stage layout | `localStorage` key `director-stage-layout-v3` for `default`, otherwise `director-stage-layout-v3:<id>` | yes, in this browser |
| Layouts of the last 20 stage recordings | `localStorage` `director-stage-snapshots-v1` | no |
| Pose library | `localStorage` `director-pose-library-v1` | no |
| Audition image-model choice | `localStorage` `director:cast-sheet-model` | no |

`<data>` is `DIRECTOR_DATA_DIR`, or `.data` under the working directory when
that variable is unset (`src/lib/dataRoot.ts`). The directory is gitignored.
With R2 set, new media (cast images, Screen Test results, videos, references)
goes to the bucket under `<id>/` instead, and only the JSON records stay on
disk. See [what is stored](images-and-takes.md#what-is-stored).
`default` keeps the older paths and keys so data from before projects carries
over.

Disk state (cast, takes, media, Screen Test history) is shared by every browser
pointed at this server. `localStorage` is not.

## Active project

`projects.json` is `{ projects, activeId }` under `<data>/projects/`.
The first read creates `{ id: "default", name: "Default" }` and, when
`<data>/cast/` still exists and the default project has no `cast/` folder,
moves that legacy roster in place so member ids and files stay the same.

Studio is the only page that changes it: the header picker sends `PATCH`
`{ activeId }`, and creating or deleting a project updates `activeId` in the
same file. The other pages read whatever is active when they load, so a switch
made in another tab is invisible until reload:

- The stage and Audition keep using the project they loaded with, for the
  layout and for cast. **Add from sheet** is the exception: it adds to the
  active project.
- Screen Test sends no project id, so a run is saved to whichever project is
  active when it starts. The server fixes the project before generating, so a
  switch during the run does not move the result.
- The cast and Screen Test routes accept `?project=<id>`. An unknown id is 404.
  Omitting the parameter uses `activeId`. Image URLs carry the id, or are public
  R2 links, so they keep working after a switch.

`POST /api/generate` accepts `project` on the body. Studio sends the project
that was showing when the user pressed Action or Send take. The take goes into
that project's Dailies straight away and stays there if they switch before the
job settles. After a reload, Studio resumes polling unfinished takes in every
project. Omitting `project` uses `activeId`. An unknown id is dropped, not
rejected: the job is logged with `project: null`, and any `data:` reference is
stored under the media prefix `untitled/`.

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

Projects, cast, takes and Screen Test history are all read and changed through
one interface, `RecordStorage` (`src/lib/storageTypes.ts`). `src/lib/diskStorage.ts`
implements it with these JSON files. Each change to a file waits for the one
before it (`src/lib/inTurn.ts`) and is applied to what is there by then, so
parallel changes both survive, and two projects can't be created with one
name. This holds within one server process, not across several.

## HTTP

`/api/projects`:

| Method | Body | Result |
|---|---|---|
| `GET` | | `{ projects, activeId }` |
| `POST` | `{ name }` | `201` and the new project, now active |
| `PATCH` | `{ activeId }` | switch |
| `PATCH` | `{ id, name }` | rename |
| `DELETE` | `{ id }` | the list after deletion |

Unknown ids are 404 (`ProjectNotFoundError`). Any other failure is 400 with `{
error }`.

## Delete

The Studio control is disabled while a job sent since the page loaded is still
running. A job picked up after a reload does not disable it, and the server
does not check at all.

Order in `deleteProject`:

1. `mediaStore().deleteAll(id)`: everything under `<id>/` in R2, or the
   reference files on disk. These are public by URL, so they go first. A store error (including a partial `R2_*` configuration)
   throws and leaves the project and its folder in place, so the delete can be
   retried.
2. The project's take folders, videos included, then its take index
   (`src/lib/takeIndex.ts`). Takes for other projects stay.
3. `<data>/projects/<id>/`, then its Screen Test history if that is elsewhere
   (`default`).
4. If that was the last project, a new empty `default` / `Default` is created
   and selected. Otherwise, when the deleted id was active, `activeId`
   becomes the first project still in the list.

After a successful delete, Studio clears that project's Dailies and stage
layout in this browser. Other browsers keep theirs. The pose library and the
recording snapshots are not deleted.

## Cast across projects

Audition shows the active roster. When that roster is empty it offers **Bring
in** (copy) from other projects. A member card can copy or move into another
project.

`transferMember` writes a full copy first: new id `cast-<uuid>`, `stageColor`
cleared, images copied (on disk or within R2), then the target `roster.json` updated. A failure
in that stretch deletes the new copies and leaves the source roster
unchanged. `move` deletes the source member only after that copy is in place.
Copying the same member twice creates two independent ids.

The stage stores `castId` on the mannequin in the project's layout, and keeps
each member's `stageColor` in that project's roster matching the mannequin they
stand on. Screen Test's "this is a /stage photo" path selects members by
`stageColor`. Two things follow:

- A moved member has a new id, so a mannequin assigned to the old one no longer
  matches anyone.
- The layout is per browser but the roster is shared. Opening the stage in
  another browser sets `stageColor` from that browser's layout.

## Code

- `src/lib/projectStore.ts` — list, create, rename, delete, `resolveProjectId`, `withProject`.
- `src/lib/projects.ts`, `src/components/ProjectPicker.tsx`, `src/components/Studio.tsx` — the only UI that switches the active project.
- `src/lib/storage.ts`, `src/lib/storageTypes.ts`, `src/lib/diskStorage.ts` — the records, behind one interface.
- `src/lib/diskPaths.ts` — project, cast, Screen Test and take folders.
- `src/lib/castStore.ts` — cast images and `transferMember`.
- `src/lib/history.ts` — per-project Dailies keys.
- `src/lib/takeLog.ts`, `src/lib/takeIndex.ts` — take records and each project's list of them.
- `src/lib/mediaStore.ts`, `src/lib/mediaReference.ts` — media in R2, and public reference files.
- `src/lib/screenTestStore.ts` — each project's Screen Test history.
- `src/lib/stageSnapshots.ts` — `stageLayoutKey`. `src/components/stage/StageSceneClient.tsx` picks the project the stage opens.
