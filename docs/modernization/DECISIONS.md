# Decision history
Append dated decisions with ID, status (proposed/accepted/superseded), owner, evidence, alternatives, consequences, rollback and affected tickets.

- D01 proposed — compare Forest, Paper and Midnight on the same dense session before selecting one system. Joey chooses unless delegated.
- D02 proposed — prioritize the Work list and evidence before board and bulk lifecycle actions. Confirm backend support in E03.
- D03 proposed — retain the public headline until a demo and usability review justify a change.

## D01 · Accepted 2026-12-28 · Joey, product owner

Joey reviewed Forest, Paper and Midnight on the shared Atlas audit. Use one
Midnight-based application structure. The initial lead recommendation to
use Forest as the structure is superseded. Midnight retained the complete
session tree, navigation, inspector and status bar. Paper had stronger reading
hierarchy and Forest made exceptional requests easier to scan. Preserve these
advantages independently of theme. See E01 and the original studies at 3aeafdeb.

- Appearance is System, Paper (primary light), Midnight (primary dark), or Forest
  (alternate dark). System tracks the OS. Preserve existing system/light/dark
  preferences. Use semantic tokens and identical components across palettes.
- Layout uses a global header with centered search, workspace selection and a
  prominent New session action where space permits. Keep a contextual session
  toolbar, compact tree and bottom status bar. Give the conversation priority
  under width pressure. Persist inspector visibility and width independently.
- Density is Comfortable or Compact via size and spacing tokens. Compact starts
  from Midnight. Reserve extra text for exceptional requests and failures.
  Keep columns and scroll position stable.
- Use Paper's reading hierarchy and understated tables, a softer right-aligned
  prompt and readable tool summaries with access to exact raw details. Increase
  conversation spacing and review small text. Inspector order is requests,
  recent activity, changed files, then resources.
- E01 stays open for one unified reference checkpoint before broad product
  implementation. Compare Paper and Midnight at 1280×800 and 1440×900, open
  and collapsed, holding content, density and layout constant. Keep Forest
  selectable. Independent engineering and characterization may proceed.

Applies to E01–E13. Recover earlier proposals by inspecting 3aeafdeb. No
production migration or default preference change is authorized by this record.

### D01 · Reference approved 2026-12-28 14:10 UTC · Joey

After reviewing the unified gallery, Joey explicitly confirmed carrying the
reference into the application. E01.4 at c7a63f77 is the visual target for
local implementation. Use the rendered compact sizing as the default and
keep saved preferences. Match the same shell across all three palettes, then
compare the application against the eight reference renders at E04a. The
preview's simulated actions are separate from the application's actual store,
provider and approval semantics. Deployment and publishing remain out of scope.

### D01 · Status details confirmed 2026-12-28 15:04 UTC · lead

Joey checked that Paper's under-composer Git and context details remain
in scope. Keep the unified status bar immediately beneath the composer
even when the inspector closes. On phones reserve space for branch, change
count and measured context. On desktop add the effective palette, density
and server. Use “changes” when Git collapses a directory or older servers
only provide counts. Use “files” when each path is known to be a file.
Unavailable or stale usage never becomes an invented percentage.

### D02 · Work evidence and lifecycle · lead

Prefer session-scoped reports with exact durable source references and
explicit child IDs. Distinguish a reported stage from an observed agent
outcome. Never classify a ticket based on title or run completion. Start
with the E03 projections. Prepare E03g for a validated source and E03h for
guarded archive before wiring those controls. Show selected scope, known
side effects and any failure. Do not loop the recursive archive endpoint
on a client selection. Session pause and resume have no existing contract.
Goal pause affects only a goal, and resuming one can start real work.
Track the missing generic controls separately as required by E07.3.

D02 refinement · E03g uses a typed view of a deliberately structured
Markdown report in a persisted parent event. A second server projection
would need new ingestion, ordering, versioning and replay rules for the
same claim. A precise child ID and direct parent membership allow a
bounded view of existing evidence without extra reads. Report only what
the loaded parent message says and link back to it. Missing coverage
is explicit. Never use these claims as authority to mutate state.

## D03 · Integrated navigation, reads and adoption

Root Home and the brand shortcut lead to current work. Insights keeps
the existing dashboard, including old filter links on the root and
/overview. User Skills can target a session explicitly and repository
Skills targets its current session. Neither action submits a prompt.

A shared read cursor is metadata. Bound dismissal to the displayed
completed or failed run and never acknowledge Chat via another tab.
Two indexed lookups in existing events provide the outcome identity.
The latest durable sequence still guards archive receipts and replay.
When an older server omits the outcome field, retain its existing
durable-head behavior.

Retain the current site headline and highlands artwork. The differences
between the three copy options are hypotheses. The new opening shot
shows linked work first. See tasks/E13a.md and study.md for the planned
comparison and the distinction between preparation and observed results.

## D04 · Final recovery review

Treat a lost creation response as uncertain. The server can have saved
an empty session before any first prompt. Refresh the list, keep the
task copyable and require a person to check Sessions. No automatic retry,
matching by title, or new database migration. Once the server supplies a
session ID, keep recovery bound to that ID. Losing connectivity should
leave the form mounted and block submission until reconnected.

An event anchor is evidence navigation. Opening it, returning via Back
or focusing the composer there must leave later outcomes unread. Use the
existing return to latest or explicit Inbox dismissal to acknowledge.
Work stores the search text alongside the filters under the existing
per-parent sessionStorage key. This is tab-local, survives reload and
is never added to the URL, server, profile settings or telemetry.
Clearing search replaces the saved query. Blocked storage limits restore.

Exercise the approved decision hierarchy using a Markdown heading in the
synthetic parent message. Keep literal Archive / Hold advice for the
structured report parser and the explicit no-change sentence. Do not
rewrite agent messages or manufacture status symbols in the renderer.
