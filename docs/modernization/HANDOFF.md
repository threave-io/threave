# Current checkpoint

2026-12-30 · [E04d](tasks/E04d.md) supersedes the separate sidebar request color. D08 documents shared gold, synchronized motion and reduced-motion cues. Verified locally.

2026-12-30 · [E04c](tasks/E04c.md) updates sidebar status presentation. See D07 for geometry, failure acknowledgment and Paper contrast. Local only.

2026-12-29 · [E05c](tasks/E05c.md) integrates pending questions into the composer. Local only. See D06 and review/input.mjs.

2026-12-29 · Post-launch composer refinement [E05b](tasks/E05b.md)
on main from 886f4c8f. Local working tree only. The Atlas goal review now
covers the four draft and execution states across Paper, Midnight and Forest.
See D05 for the interaction decisions. No production refresh or release.

## Previous release checkpoint

2026-12-29 · E14 verified. See tasks/E14.md for launch evidence and copy.
Owner authorized push to GitHub main and minor release v0.24.0. Check
GitHub Actions Prepare Release and Release before any new dispatch.
Use docs/distribution.md. Verify the six archives, checksums and tap.
No manual website deploy, human stack restart or social posting.

## Earlier checkpoints

2026-12-28 · Owner authorized local main integration for dogfooding.
Merge d7795bb5 has parents ff4dca7a and c37867f5. Its tree exactly matches
the verified train. The eight original untracked planning files matched
74380c81 and were backed up under ignored .tmp/modernization/pre-merge-*/
before merging. The main checkout is now the dogfood target.

On main, go test ./... with GOMAXPROCS=3, web production build, lint
and all 1,029 tests in 76 files passed. Vite served the new modules.
The human stack was healthy and logged a deferred backend restart
while runs were active. Next check after idle is bun run dev:human:status
and confirmation of the automatic reload in the backend log. Use the
development URL in AGENTS.md. No manual restart, production refresh,
push, release or publication. For rollback review the first parent of
d7795bb5 and preserve all user data. See FOLLOWUPS.md for device QA.

## Pre-merge checkpoint

2026-12-28 16:21 UTC · E00–E13 integrated locally on ux/modernize.
Latest application commit b181b0b7. All subsequent commits at handoff
are records. The main checkout and local origin/main remain at ff4dca7a.
Keep the untracked original plan there. No releases, pushes, deployment,
outreach or changes to the human-test service. No active worker leases.
Use git worktree list --porcelain to find the train. All 26 clean merged
worker checkouts retired after ancestry and status checks. Branch refs
retained. Detached bench at ff4dca7a retained for comparison.

Read BOARD, DECISIONS D01–D04, tasks/E12.md, tasks/E12-performance.md,
tasks/E13.md and FOLLOWUPS.md before additional changes. Local delivery
is complete under START scope discipline. Device QA, contracts that do
not exist and external research have explicit follow-ups. Do not assume
release approval. If asked to prepare a release, recheck target drift,
run the device checklist and repeat the joined checks before promotion.
For new development use EXECUTION and the user's Threave Sol 6.2 worker
preference. Only use Astra if architecture or planning help is needed.

The live integrated preview uses the isolated Atlas fixture. Locate its
loopback URL and PID in ignored .tmp/modernization/integrated-preview.log
and .pid. It was seeded at aa2aa853 and serves the current web/dist
on reload. The later fixture uses a Markdown heading for the same
decision. An earlier preview is separate. Leave both alone during review.
To reproduce on a new host, build web, check bun run dev:human:status,
then use node docs/modernization/review/preview.mjs on an unused supported
ATLAS_PREVIEW_PORT. Open /sessions/atlas-release-audit, /work appended
to that path, / and /insights. Use a new temporary fixture for mutations.
No personal credentials or production data. The local tour is
site/assets/showcase-tour.mp4. The study script has no observed results.

## Historical checkpoints below, superseded by the current checkpoint

2026-12-28 14:40 UTC · wave 2 verified. Lead now owns E04a. Locate local
train ux/modernize with git worktree list --porcelain. User main and local
origin/main ff4dca7a. Untracked pack preserved there. Local only. Never
restart human stack, publish, push or deploy. See BOARD, EXECUTION, D01,
EPICS and task records. Last turn made progress. Inspect live roster,
status and worker branch before any reassignment. E10a isolated catalog
writer based at c271e7fd. E03e read-only advisors at e287d0c4.

Plan 74380c81, baseline 6b2727e1, studies 3aeafdeb, reference c7a63f77
approved at 77678246. Rebuild via node on build.mjs, capture.mjs and
verify.mjs under docs/modernization/review. Open ignored reference and
components under .tmp/modernization. E02a–b, E03a–d and E12a verified on
train. Read E00b, E03c, E03d and E04a tasks. SessionProjection and control
snapshots are ready to use. Run full suites serially with bun run test
--maxWorkers=2 in web and GOMAXPROCS=3 go test ./... in root. After web
build run node docs/modernization/review/reconnect.mjs from root on the
isolated fixture. E03 final client e287d0c4 passed 887 tests, lint, build
and two-client replay. E04a next starts with layout preference isolation,
then real shell and Atlas screenshots. Review E10a separately when ready.

14:50 UTC · After interruption lead checked the roster and unchanged catalog
branch. Transferred E10a to catalog_resume. E03e findings preserved and
E03f scoped Git changes claimed for inspector. E04a layout on train.

14:58 UTC · Lead E04a initial shell and user-requested loopback preview live.
See tasks/E04a. Keep it running. Continue compact tree, inspector, status
and browser verification. E03f worker e882ea1d ready for lead join. E10a
clean partial tip 5eb05409, ownership transferred to catalog_finish.

15:04 UTC · E03f merged at a36faddd, full Go passed. Compact tree 4b232699,
status bar integrated, see E04a. Next build inspector sections and verify
on fresh Atlas. E10a partial UI 93f642eb in isolated catalog. Keep the
existing user preview running. Do not use it to test mutations.

15:14 UTC · E04a inspector in progress on train. Lead verifies inspector,
browser gates then catalog review and join. E10a ready at 0282f73e. Two
pinned read-only leases reassigned per E03e and E10a, no additional writers.
Full roadmap through local E13 remains in scope. Preview stays available.

15:22 UTC · Gate E04a passed 9baf5609. See task and ignored e04-wave.log.
Use Threave run with parent current, gpt-6.2-sol for development and research,
gpt-6.3-astra for architecture, explicit workdir on every operation since
the root workspace is inherited. Read ignored .tmp/modernization/*.json
run handles and check runs show before reassignment. Active catalog polish,
read-only Work architecture, wave 3 navigation and chat. E06 starts after
a writer frees up. Join E04b, E05 and E06 in order. Lead handles shared
App and API seams, checks and browser. Keep user preview running.

15:26 UTC · E10a verified after 9d74fdc0 and focus correction. E03e
finished, see D02. E04b and E05 from ea2b7b7c, E06 from 9e0f5816,
Sol children active at last check. Inspect runs show using ignored
sol-nav, sol-chat and sol-create JSON IDs. All confirmed isolated trees.
Agent API, hook and recovery error tests landed. Next integrate shared
commands, agent catalog and first prompt, review branches serially per
EXECUTION. Prepare E03g and E03h contracts and browser samples. No
production, push, publication, release or human interruption.

15:32 UTC · E03g 1e62056a passed Atlas 100, Go and selector tests.
E04b merged 62bca52a and wired, browser passed. E06 ready at 28ca9960,
wait for E05 join before merging E06. Active Threave Sol worktrees
chat, archive and target with ignored sol-*.json handles. API hook and
durable first prompt recovery wiring next. D02 records Work evidence.

15:39 UTC · Guarded archive integrated 10ff591d and full Go suite passed.
Chat integrated 9c83032d and lead 3cb2abca. Creation integrated 590c6e5a
with lead receipt check. Wave 3 full verification in progress. E09 Sol
running, E10b verified on worker only at c5d22b7a. Claim E07 Work and E08b
Insights now on isolated branches for independent implementation, join only
after wave 3 gate. Lead owns routes, menu, status and callback wiring.

15:40 UTC · Complete wave three gate 6d83ccfd passed, including sidebar
compact and all 958 tests. Local main and origin/main still ff4dca7a.
E09 ready 32bae113. E07 and E08b running on isolated trees work and
insights from 6d83ccfd. E10b ready c5d22b7a. Integrate Inbox then Work
and Home/Insights, Skills target then first use. E12–13 remain.

15:45 UTC · E09 merge acbacb2c wired and verified, see tasks/E09.
E08a Home claimed at 54b0b468 in home, (internal run).
Next review E07 then join Work before Home and Insights. Continue E10b,
E11, E12 and E13. Keep the existing isolated browser preview available.

15:48 UTC · E09 lead 5c48b2f3. E07 merged b5109851, dual scope smoke
passed, application regression running. E08a 370132f2 and E08b 8028e561
ready to review and join serially. E11a isolated guide preparation
claimed, wire after E10b. Work and reconnect checks under review/.

15:52 UTC · Wave 4 passed at 8f0d40b2. E08a 0288c02d with lead
a19dc1e9, E08b ef1c8c9e, 987 tests and 28 captures. E11a guide
(internal run), E12b review
(internal run) and E13a study
(internal run). Next E10b then E11a.

15:56 UTC · E10b 82990222 wired 7fe0e898 with scoped draft confirmation.
E11a 628b7a94 wired 71ac58b3, browser creation and regression passed.
E12b b5ee4e73 findings 1,4,5,6 to lead, 2 to recovery, 3 to outcome.
E13a 601aedfe adopted study preparation only. Tour claim for script only.
Full wave gate after fixes. No production operations. Preview still 15275.

16:03 UTC · Joined six early review fixes. Lead d9981495, recovery
1dd1857e and ff755bfc, outcome e5b8002f plus lineage wiring. Full Go,
targeted web, Work, expert and reconnect passed. Next synthetic captures,
repeat performance and full wave verification, embedded build, final
review. Main and human stack untouched. Use preview.mjs with
ATLAS_PREVIEW_PORT=15276 for the current backend, leave 15275 intact.
