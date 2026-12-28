# Verification contract

Recheck scripts against the actual revision. Follow AGENTS.md first. Before starting a server check `bun run dev:human:status`. Never point a second backend at the human database, restart live work, or use personal sessions for captures. A running human stack may serve a different checkout. Verify which revision you see. For isolated tests use distinct free localhost API and web ports, isolated database, browser profile and generated directories per worker. Serialize tools with fixed ports. Only stop your own processes. Never run prod:refresh as part of modernization.

From root use `bun run showcase:photos` per docs/showcase.md for synthetic evidence. Preserve ignored baseline copies before recapturing. From web run `bun run lint`, `bun run test`, `bun run build` and `bun run test:sidebar` for layout work after verifying script prerequisites. Run `go test ./...` from module root for backend changes. Verify embedded frontend through the documented isolated build flow at the release checkpoint. Record actual command, cwd alias, SHA, environment, outcome and baseline failures. Never claim an unrun check passed.

| Scenario | Required observation |
|---|---|
| New installation | Choose a workspace, understand effective permissions and start with one prompt. No duplicate run. Empty and no-agent paths help recovery. |
| Busy parent | Find one blocked child among 20, read evidence, return without losing selection, expand raw tool output, distinguish unread from blocked. Repeat with 100 children. |
| Recovery | Disconnect during tool work and a pending approval, reconnect twice, compare durable history and counts. No missed, reordered or duplicated actions. |
| Expert flow | Pin, mute, search, use shortcuts, edit draft, queue, stop, inspect Git, files and terminal. Confirm prior shortcuts and permissions. |
| Phone | Find request, review details, respond once using a fake provider, navigate back, rotate and use virtual keyboard without hiding composer. |
| Accessibility | Keyboard-only navigation and escape/focus return, screen reader names and status announcements, reduced motion, contrast, zoom to 200%, touch access without hover. |
| Responsive | Compare 1440×900, 1280×800, 1024×768, 390×844 and 320px wide. Paper, Midnight and Forest in both densities, long paths, table/code scroll locally, no overlap, no clipped actions. Include real supported browsers where available. |
| D01 reference | Same Atlas content and compact density at 1280×800 and 1440×900 in Paper and Midnight, inspector expanded and collapsed. Compare geometry across palettes. Check Forest, Comfortable and System separately. Verify preference migration, keyboard and pointer resize, narrow recovery, requests above activity above files above resources, focused controls and no archive action. |
| Performance | Same fixtures, machine and build mode. Compare cold render, session switch, scroll, sustained streaming, request counts and memory with baseline. Investigate material regression. No transcript-per-child list loading. |

Use measured click/time targets from E00. A goal for the new flow is one primary submit after selecting a valid workspace and agent, and at most two navigation actions from Home to inspect an outstanding request. No reduction in raw evidence or change in approval semantics. Review visual diffs manually. Link ignored evidence by recipe, fixture and revision so another agent can recreate it. Mark unavailable devices or unavailable gates explicitly. Report residual risk, rollback and exact next check before sign-off.
