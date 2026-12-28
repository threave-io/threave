# Delivery and delegation

## Isolation and integration

- Follow current branch policy. Suggested local train: ux/modernize from a verified target SHA, with a dedicated lead worktree outside the checkout. If the lead already has a clean isolated integration checkout, reuse it. Inspect existing refs first. Example for a new branch only: `git worktree add -b ux/modernize ../threave-ux <base-sha>`. Never move a user's checkout or auto-stash their changes. Preserve any in-progress plan.
- Read-only scouts can share a stable checkout with no writes, builds, generated files or watchers. Every simultaneous writer, including prototype, fixture, test, docs and backend writers, gets a unique branch and worktree. A serial task executed by the lead can use integration. Reviewers needing a build use detached worktrees at the reviewed SHA.
- Threave children share the parent workspace by default. Create the tree first, route the child explicitly, and require it to report pwd, git rev-parse --show-toplevel, git branch --show-current and HEAD before edits. An explicit cwd for one shell command alone does not isolate editor tools. If routing is unavailable, use read-only advisors and a single serial writer. Direct workers can reason about supplied material. Never assume they have repository access.
- Example from integration after claiming a ticket: `git worktree add -b ux/e05-composer ../threave-e05 <integration-sha>`. One assignment per writer. Default ceiling three writers plus lead, bounded by actual capacity and configured concurrency. No recursive delegation without a lead-issued lease. Watch I/O and browser load.
- Lead alone edits BOARD, HANDOFF, DECISIONS, shared entry points, global CSS imports, routes, dependency manifests, lockfiles, shared API exports, migrations and build configuration unless a specific exclusive lease is recorded. Initial hotspots include web/src/App.tsx, App.css and web/src/lib/api. Confirm paths on checkout. One owner per existing component including tests, even when tasks have different names. Prefer scoped styles, additive modules and typed props. Deliver wiring requests as a snippet in the task record. Avoid blanket formatting.
- Record each task's read/write paths, contracts, baseline, dependencies, unique test resources, evidence expectations and exclusions before dispatch. An assignment that crosses ownership stops at the boundary. Resolve by explicit lease transfer or lead integration. Serialize shared contract changes, then rebase only privately owned unpublished branches by agreement or merge the updated train into the worker branch. Revalidate affected consumers.
- Workers commit implementation, tests and their own task record only. Review diff and behavior against the recorded base, check forbidden paths, then merge one at a time into integration. Prefer small non-fast-forward merges with ticket IDs when policy permits, or squash a self-contained ticket and record both SHAs. Test the combined candidate before accepting it. Abort a conflicted merge safely, resolve intent with owners, update from integration and rerun. Never guess across permissions, events or data contracts.
- After each merge run targeted checks and a smoke path spanning the previous merge. Run full relevant suites at wave boundaries and before delivery. Record the actual merge SHA in a subsequent tracker commit. If broken, pause dependent merges, fix or revert the isolated change on the train and reopen its ticket. For a merge revert verify the mainline parent. Plan migrations additively with backward compatibility and a tested rollback before acceptance.
- Refresh from the target at wave boundaries, recheck changed assumptions, keep reviewable checkpoints and prepare independently releasable increments. Avoid one final unreviewable diff. No force push, remote mutation, PR creation, production refresh, tagging, publishing or deployment without authorization. Retire only clean verified merged worktrees with evidence preserved. Preserve branches with uncertain or unmerged work.

## Dependency waves and merge preference

IDs refer to EPICS.md. Split an epic into small tickets in tasks/ when needed. Dependencies are minimum gates. Never merge a stub that breaks the app. Use an existing rollout mechanism for incomplete paths if available.

| Wave | Concurrent lanes | Join and verify |
|---|---|---|
| 0 | E00 architecture + UX + testing scouts. One fixture writer. | Lead records baseline, constraints and real path map. |
| 1 | E01 one designer creates three variants on shared fixtures. Independent read-only critique and E03 data discovery. | D01 selected. Review E01.4 unified reference before broad implementation. One shell, three semantic palettes and two densities. |
| 2 | E02 primitives and E03 typed projections in separate trees after E00. E02 implementation depends on the E01.4 checkpoint. | Merge E02 then E03. Freeze UI and data contracts. Lead builds E04a integrated reference slice. |
| 3 | E04b shell/navigation, E05 conversation/composer, E06 creation. Separate owned modules after E04a. | Merge shell, conversation, creation. Lead wires shared session-detail and App changes serially. Verify start → delegate → inspect → reconnect. |
| 4 | E07 Work, E08 Home/Insights, E09 Inbox. Shared selectors frozen. | Merge Inbox then Work then Home. Verify identical counts, links and state across all surfaces. |
| 5 | E10 Skills and E11 onboarding after creation. E12 audit in parallel on a pinned build. | Integrate Skills before onboarding links. E10 may start earlier in a free slot once E02 and relevant contracts land. |
| 6 | E12 final regression, E13 site/demo and independent review. | Freeze UI before final captures. Integrate fixes, recapture if changed, verify package and hand off. |

For missing backend capabilities issue a scoped E03.x ticket with one Go/API owner. Agree schema, fallback, validation and fixtures first. UI may build against the agreed fixture. Merge service and replay tests before enabling the dependent path. No duplicated sources of truth.

## Durable tracking

Lead owns the board and next-action handoff. Workers own tasks/<ID>.md only for their claim. Create each from TEMPLATE.md and commit the claim before branching. Split records by ticket to avoid concurrent edits. Worker checkpoints travel on its branch. On interruption inspect that branch explicitly. Store machine-specific worktree paths, ports, database and process IDs in ignored local files, using logical aliases in Git. Reconstruct via Git on a new host. Never place secrets, user data, build output or generated captures in Git.

State path: queued → ready → claimed → review → integrated → verified. Blocked requires reason, owner and unblock action. No ticket is verified until the integrated result passes acceptance and evidence is linked. Update on assignment, checkpoint, blocker, integration, verification, before compaction and at turn end. Verify the board matches Git. If a worker disappears, inspect its branch and tree, preserve partial work and explicitly reassign. A stale timestamp is not permission to steal a lease.

### Worker instruction to instantiate

You own [ticket] at [branch, tree alias, SHA]. Read repo guidance, START, EXECUTION, relevant epic and your ticket. Confirm root, branch and SHA before writing. Only modify [paths]. Consume [contracts]. Preserve [invariants]. Implement [acceptance cases], run [checks], inspect rendered behavior where applicable, commit locally, and update only your task record with evidence, remaining work, assumptions and needed wiring. Report implementation SHA, final branch tip and risks. Stop at ownership boundaries. Do not merge, publish, change shared infrastructure or start other workers.

### Independent review

Review the candidate at [SHA] against [acceptance IDs]. Exercise keyboard, mobile, error, recovery and dense states. Check event integrity, permission semantics, scope and visual consistency. Report failures with path, reproduction, impact and suggested test. Do not edit. Lead resolves findings and records evidence.
