# CI and test audit

Measured on 25 December 2026 for #160. Timings come from the last 24 finished **Checks** runs (24 to 25 December). Nothing here removes a test: each suggestion below waits for the owner.

## Short version

- A PR waited **5.4 minutes** (median) for Checks. Browser tests were 3.7 of those minutes.
- With #154, a PR waits about **1.5 minutes**. Browser tests move to `main` and to PRs labelled `run-e2e`.
- Unit tests are not the problem. All 316 run in about 12 seconds, so adding more costs upkeep, not waiting time.
- Five browser tests take nearly half (46%) of all browser test time.
- 4 of the 24 runs had a browser test fail on its first try.

## What runs

| Workflow | Before #154 | After #154 |
|---|---|---|
| Checks: typecheck, lint, unit tests | Every PR, every push to `main` | Same |
| Browser tests (Playwright) | Inside Checks, so every PR | Pushes to `main`, manual runs, PRs labelled `run-e2e` |
| Eval: image checks | PRs and pushes touching `evals/**`, `package.json` or a workflow | Mondays, manual runs, PRs labelled `run-evals` |

## How long each step takes

| Step in Checks | Median | Slowest 10% start at |
|---|---|---|
| Browser tests | 221 s | 295 s |
| `npm ci` | 50 s | 60 s |
| `npm run check` | 26 s | 34 s |
| Install Chromium | 16 s | 21 s |
| Everything else | about 7 s | |
| **Whole job** | **326 s** | **419 s** |

Eval has too few recent finished runs for a median. Its run on the #154 PR took 43 seconds, setup included.

**Before and after.** Taking out the browser steps leaves about 85 seconds. The first real run without them, on the #154 PR, took 104 seconds. Its labelled browser run took 5 minutes 10 seconds by itself, so the total work is the same when both run. The saving is on PRs that don't need the label.

## What we have

| Suite | Size | Time |
|---|---|---|
| Unit tests (Vitest) | 53 files, 316 tests | about 12 s in all, 8 s of it inside tests |
| Browser tests (Playwright) | 11 files, 26 tests | 377 s added up, 221 s with tests running side by side |
| Evals | 9 cases | about 3 s once models are downloaded |

## Browser tests worth changing

Medians over the 24 runs. "Share" is of the 377 seconds.

| Test | Median | Share | Suggestion |
|---|---|---|---|
| Pose library: save, reload, apply, delete | 54 s | 14% | Keep. Drop its screenshot, which nothing checks. |
| Pose keyframes: Bow to Neutral | 49 s | 13% | Shorten. `poseKeyframes.test.ts` already covers the in-between maths. Keep one scrub and drop three unchecked screenshots. |
| Recording after a take stopped early | 29 s | 8% | Keep: it guards a real bug that no unit test covers. It sits still for 10.5 s and was flaky in 2 runs, so replace the fixed waits. |
| Stage readout: with and without the Timeline | 25 s | 7% | Keep. Drop two unchecked screenshots. |
| Pose packs: reject bad, accept good | 19 s | 5% | Move to a unit test. It checks file parsing and one panel, not the 3D view. |
| Stage readout: 1024 px and 800 px | 25 s for both | 7% | Join into one test that resizes the window. |
| Delete object: three tests | 26 s for all | 7% | Join the keyboard and button tests. Two of the three were flaky. |

**Flaky failures**

| Run | Test | Cause |
|---|---|---|
| 51690429703 | Take still running after reload | 5 s wait too short, failed twice |
| 51690429703 | Readout's delete button | 5 s wait too short |
| 51684266590 | Readout's delete button | 5 s wait too short |
| 51537243204 | Backspace in an input | 5 s wait too short |
| 51690429703, 51690422686 | Recording after a take stopped early | A click that waited out the 2-minute limit |

The 5 s wait was raised to 15 s in #176. Only three runs have finished since, all clean, which is too few to call it fixed. The recording test is a separate problem and still needs a fix.

CI retries a failed browser test once and stays green if the retry passes, so flaky tests are easy to miss. Search the E2E log for "flaky" when a run is slow.

## Suggested test rules

For the owner to accept or change. If accepted, a short version goes in `AGENTS.md`.

1. **A bug fix adds one test**, at the cheapest level that shows the bug.
2. **A feature tests what the user can see or lose**, not how the code is arranged.
3. **A new browser test needs a reason in the PR**: why a unit test can't catch it.
4. **No fixed waits and no screenshots that nothing checks** in browser tests.
5. **Tests come with the change they protect.** Avoid PRs that only raise coverage: the ones open now were written against code that has since moved.
6. **A test that is flaky twice gets an issue.** It is fixed, or the owner decides to remove it.
7. **Moving code to make it testable is its own issue**, never hidden in a test PR.

## What should block a merge, and a deploy

| When | What runs | Blocks? |
|---|---|---|
| Every PR | Checks | Yes, about 1.5 minutes |
| PRs that touch the stage, recording or project switching | Browser tests, with `run-e2e` | Yes, by agreement: add the label before merging |
| PRs that touch `evals/` | Evals, with `run-evals` | Yes, by agreement |
| Push to `main` | Checks and browser tests | A red run is fixed before the next merge |
| Before an Amplify deploy | Both, green on that commit | Yes, once hosting is set up in M1 |

If Amplify deploys on every push to `main`, it won't wait for these by itself. Deploy from a `release` branch that only moves when `main` is green, or start the Amplify build from a workflow after both pass. Pick one in #158. `main` has no branch protection today, so "blocks" means agreement until Checks is made a required check.

## The open "Cover ..." and docs PRs

There are 32, opened between 19 November and 17 December. Each was merged into today's `main` in a scratch copy, and its tests and the typecheck were run. For the ones that could still work, coverage was compared with `main` (1,964 of 3,404 statements).

### Merge (7)

Each passes on `main`. Stacked together they pass typecheck, lint and all unit tests, with one exception: #122 and #129 change the same lines of one test file, so whichever merges second needs a small conflict fix.

| PR | New statements and branches covered | Note |
|---|---|---|
| #122 | 6 and 9 | Also a code fix: refuses an unknown frame type when saving a take. Conflicts with #180 in one test file. |
| #125 | 21 and 30 | Billing and upload rules in Send take. The most useful of the seven. |
| #129 | 5 and 9 | Image billing. |
| #132 | 1 and 7 | Stage joint export, which #182 builds on. |
| #146 | 1 and 0 | Little new coverage, but it pins left and right on the mannequin. |
| #150 | 3 and 6 | Take polling. |
| #151 | 2 and 2 | Project ids. |

### Fix, then merge (13)

| PR | New statements and branches | What is wrong |
|---|---|---|
| #134 | 49 and 23 | Only a conflict. Passes once both sides are kept. |
| #140 | 20 and 21 | Two tests predate per-project cast. |
| #121 | 17 and 19 | One test expects the old polling. Its polling file overlaps #150. |
| #124 | 10 and 12 | Predates per-project Screen Test. |
| #126 | 5 and 14 | One failing test, one type error. |
| #133 | 5 and 6 | One failing test. |
| #118, #123, #127, #135, #136, #137, #143 | Not measured | Conflicts with tests added since. Keep only what `main` lacks. |

Rather than repair 13 branches, move the useful tests into three PRs, by area: paid jobs and billing; cast, projects and storage; screens and stage. Then close the originals.

### Update the docs, then merge (3)

| PR | Out of date because |
|---|---|
| #119 | Says Screen Test history is shared by all projects (changed in #170). Conflicts with #180. |
| #128 | Says the stage layout is not per project (changed in #169). |
| #145 | Says the layout and Screen Test history don't follow the project (changed in #169 and #170). |

### Close (9)

| PR | Why |
|---|---|
| #138 | Describes the CI triggers that #154 replaces. |
| #117 | No longer merges, and mostly repeats #127, #129 and #135. Its model-list tests move to the paid jobs PR. |
| #139, #141, #142, #144, #147, #148, #149 | They move code out of `StageScene.tsx`, which #166 has since split another way. They conflict, and hide a refactor inside a test PR. |

Some tests in the last row are worth keeping. The API route tests in #139, #142 and #149 move to the three PRs above. Camera move limits (#139, #141) and starting or replacing a camera move (#148) need writing again for the current code.
