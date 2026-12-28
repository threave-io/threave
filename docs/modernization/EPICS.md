# Implementation backlog and acceptance criteria

Each numbered item is an acceptance case. Track as E05.1, etc. Original screenshots are optional context. The cases below are self-contained. Verify actual file names, behavior and existing features before changing them.

## E00 — Baseline and characterization

1. Map entry points, hot files, state ownership, persisted preferences, responsive layout, navigation URLs, shortcut routing, provider differences, data volume and tests. Identify changes already implemented. Document prerequisites, current failures, reproducible commands and relevant paths in the task record.
2. Follow docs/showcase.md. Preserve the canonical Harbor UI demo. Add or reuse an isolated deterministic stress fixture with a lead, 20 children, long similar ticket names, pinned and muted rows, a narrow inspector with a long Git branch, large history, Markdown table, file changes, permission, question, failed tool, running and unread completed runs. Include stale/offline, empty and no-provider states. Simulate cross-system findings without contacting external systems.
3. Capture current desktop, laptop and mobile at identical sizes for later comparisons. Measure clicks/keystrokes for start, find blocked work, inspect a command, resume after reconnect and return to parent. Record comparable render/scroll and update behavior under load. Record constraints rather than inventing metrics.

## E01 — Visual direction and choice

1. Render three high-fidelity versions of the same crowded session, content and viewport using real browser UI and shared data in an isolated prototype. A: Forest, calm evergreen canvas, quiet integrated chrome, compact session tree. B: Paper, warm editorial light workspace with strong reading hierarchy and discreet inspector. C: Midnight, neutral developer workbench with denser split views and visible operational details. Explore hierarchy, spacing and interaction, beyond recoloring. Include narrow layouts and active, waiting, failure and focus states.
2. Compare at laptop size first. Show how to find a waiting child, read an audit table, inspect raw activity, identify workspace and send a follow-up. Evaluate legibility, power-user speed, identity, responsive behavior and migration cost. Recommend one design and record Joey's choice or delegated decision. Select one layout system with accessible light/dark equivalents. D01 records the selected structure and three required palettes.
3. Use the site's lowercase threave. wordmark, woven mark, teal and warm gold. Explore its serif and restrained landscape illustration for welcome or empty states only. No ornamental gradients, perimeter glow or grid behind working text. Use existing licensed assets and local fonts. No third-party runtime dependency just for aesthetics.
4. D01 refinement is the next review gate. Render the same 20-child Atlas session in one Midnight shell. Hold density and content fixed across Paper and Midnight at 1280×800 and 1440×900, each with inspector open and closed. Compare eight renders. Provide a working reference with independently selectable Forest, System, Comfortable and Compact. Check keyboard focus, small screens, raw evidence and restoration of panel width and state. Present the unified reference before broad implementation.

## E02 — Design system

1. Reuse React, existing Tailwind/Radix primitives and icons. Define semantic tokens for canvas, sidebar, elevated, hover, selected, borders, focus, text, muted, accent, success, attention, error and information. Starting palettes in canvas/sidebar/elevated/border/text/accent order:
   - Forest #101614 #151D1B #1C2623 #2B3935 #DDE6E0 #50C6A7
   - Paper #FAF8F2 #F3F1E9 #FFFFFF #E2E3DA #173D34 #087761
   - Midnight #111214 #17191C #202226 #303237 #E5E7EA #43C2A4
2. Start from 4px spacing, 18/600 session heading, 16/400 conversation with 1.6 leading, 14/450 navigation, 13/500 controls, 12/400 metadata and 13px mono. Compare existing fonts against Geist or Inter and compatible mono where available. Tune using real content. Preserve System/Light/Dark, saved preferences and no theme flash. Avoid forcing existing users into a new layout without recovery.
3. Standardize buttons, fields, menus, tabs, statuses, table, code, tooltip, empty, error and loading states. Sentence case labels, subtle separators, minimal nested cards, restrained accent and visible keyboard focus. Document usage with a small rendered specimen, no parallel component library. Verify WCAG AA contrast including secondary text, controls and focus. Status always has a non-color cue.
4. Use one component tree and semantic palette tokens. Paper is the warm ivory and green light palette, Midnight the neutral charcoal and teal dark palette, Forest the evergreen dark alternative. System tracks OS changes. Preserve legacy system, light and dark selections and explicit choices across reload, blocked storage and upgrades. Resolve appearance before first paint. Palette changes must not alter density, panel state, dimensions, reading position or drafts.
5. Define Compact from Midnight and Comfortable with shared type, spacing and target-size tokens. Use one density preference across palettes, independent of inspector state and workspace. Verify all six combinations, stable status and shortcut columns and touch access. Compare actual secondary text against the existing studies and meet AA.

## E03 — Shared state and activity contracts

1. Inventory structured events, run/session identity, hierarchy, read markers, notification rules, archive semantics and snapshots. Create a typed, tested shared view of execution, actionable requests, unread outcomes, evidence and last meaningful activity. Show unknowns explicitly. Use the smallest server summaries needed for scale. Avoid fetching every transcript to render a list.
2. Keep execution (running, idle, failed, etc.), human attention (approval, input), work status (review, QA, deployed, blocked) and unread independent. Infer no business outcome from a run ending. Show explicit sources, recency and uncertainty for external or generated summaries. Distinguish historical events from unresolved requests. Suppress token bookkeeping as user-facing latest activity while preserving diagnostics.
3. Honor AGENTS.md. Server-owned persisted ordered events, persistence before broadcast, reconnect from sequence, provider-neutral core, no automatic retry changes. Test snapshot/live equivalence, duplicate replay, reconnect during action, stale data, cancellation, missing providers, muted/archived children and no double alerts. Prefer deterministic presentation with no extra paid inference, telemetry or cross-workspace disclosure.
4. Supply the inspector, Inbox and session exceptions from the same request state, with identity and source. Keep unresolved approval and question distinct from failed runs, unread, muted and historical events. Order recent meaningful activity separately from usage. Where a branch, change set or external outcome is unknown show that explicitly. Never manufacture per-file or per-ticket facts.

## E04 — Shell and navigation

1. E04a is a lead-owned vertical slice after E02/E03. Wire one real parent and children, activity disclosure, usable composer, inspector toggle and one attention-to-child round trip on the synthetic server. Verify keyboard, narrow layout, all three palettes, both densities, both inspector states and reconnect. Freeze seams for further work. Record screenshot and architecture decisions before fan-out.
2. E04b starts with SessionList, AppMenu, SpotlightSearch and RunHealthRail. Keep sessions continuously reachable. Home, Skills and Insights are destinations. Sessions may remain the tree. Make global search a keyboard-accessible command palette with existing search, navigation and actions. Keep Inbox and New session obvious. Put preferences, archive visibility, theme and release notes in predictable locations. Preserve existing URLs and shortcuts.
3. Start around 260–290 CSS px for a resizable sidebar. Preserve stable pinned order and shortcut mapping. Show recent sessions, recency and actionable exceptions without losing tree context or jumping rows during updates. Separate fixed columns for disclosure, status, label and trailing action. Keep child guides aligned, full titles accessible, mute/pin/host reachable on keyboard and touch. Reveal shortcuts on modifier hold plus accessible alternatives. Handle deep trees and virtualized lists.
4. Integrate the header without content showing through. Let users collapse and resize the inspector by pointer and keyboard. Persist width and visibility independently of appearance and density. Temporarily use a drawer when constrained and restore the preferred width when room returns. Keep Files, Git, terminal, settings, context, usage, activity, clear/compact and archive accessible. Give Git branch and change counts their own responsive row. Keep a small live context meter and workspace/host visible. Prefer drawers or full screens on phones. No clipped actions, trapped scroll or horizontal page overflow.
5. Use the Midnight global header with centered search, workspace selector and prominent New session action where space permits. Use a distinct contextual session toolbar and persistent desktop status bar for workspace, Git and resource context. Preserve workspace and action access on phones. Choosing a workspace never silently retargets an active session.
6. Use compact single-line session rows by default with secondary text for exceptions such as approvals, questions and failures. Anchor the visible rows and keep columns and shortcut targets stable through status changes. No permanent second line for every session.
7. Render outstanding requests first when present, then recent activity with raw disclosure, changed files and resource usage. Remove empty request space when resolved. Show the conversation and composer comfortably with or without the inspector. Prove E04a at both E01.4 widths against the approved reference.

## E05 — Conversation, activity and composer

1. Start at SessionDetail and its children. Give the conversation roughly 800–880px readable width with wider technical output when necessary. Flatten assistant bubbles and soften user messages. Use subtle tables, responsive code and accessible copy/timestamp affordances on hover, focus and touch. Retain durable message anchors, selection, streaming, scroll position and jump-to-latest behavior.
2. Group related tools into human summaries, expandable individual actions, then exact raw detail with existing redaction. Show active work, elapsed time, counts, partial success, permissions and failures immediately. Keep commands, arguments, outputs and errors inspectable. Preserve expert visibility preferences. No imaginary outcomes or hidden errors.
3. Consolidate attachments/clipboard in a plus menu, expose Skills and slash discovery while preserving existing skill syntax. Keep agent options, Plan and Goal understandable and fast. Preserve drafts, paste, attachments, keyboard submission, IME and multiline input. Show effective target and running state. Make send now, queue, interrupt and cancel unambiguous. Show stop only when applicable. Test each action against current server semantics and prevent accidental double sends.
4. Use Paper’s editorial hierarchy and lightly ruled Markdown tables across palettes. Give the conversation more space than the initial Midnight concept, use readable body and metadata sizes, a restrained right-aligned user prompt and Forest-style readable tool summaries. Preserve exact command, output and error inspection. Opening evidence must select the matching source. Keep advice and actual changes legible together even at 320px.

## E06 — Intent-first session creation

1. Start at CreateSessionDialog. Compare inline creation against current modal. Focus the task, offer editable starters, generate an editable title from the task without extra model calls if practical, preserve optional name and empty-session creation. Keep keyboard fast path.
2. Expose workspace, agent, effective permission mode and target before execution. Respect workspace roots, provider availability, existing preferences and subagent settings. Explain Ask/Deny/Bypass according to verified provider behavior. Show effective defaults. Never silently broaden access, carry bypass across contexts, or submit a suggestion on selection. Advanced options remain discoverable.
3. Test no provider, stale workspace, empty session, successful first prompt, failed submission after creation, retry without duplicate session/run, cancellation and mobile keyboard. Preserve input and disclose partial creation.
4. Keep creation discoverable from the global header at both reference widths, with an accessible small-screen alternative. Use the explicit workspace selection for new work and show the effective target before submission.

## E07 — Session Work view

1. Add Work alongside Chat, Files, Terminal and Settings for parent sessions. First ship a fast list with searchable title/ID, filters, counts, last meaningful update, execution, attention, work status, evidence, known branch/ticket links and accessible child navigation with return position. Keep sessions without children usable.
2. Demonstrate 20 and 100 children. One deployed archive candidate, several pending review and unknowns must be distinguishable. A recommendation never mutates state. Show provenance and missing evidence. Preserve the existing way to ask the parent across its children.
3. Extend in separate tickets for sourced parent summaries, questions across explicitly selected children, board view and bulk archive/pause/resume. Validate support first. Reuse existing operations, show scope, preview eligibility, confirm consequential actions, report per-item failure and support recovery. No pretend lifecycle states, silent changes, automatic external writes or invented pause behavior. Track absent capabilities as explicit follow-ups.

## E08 — Home and Insights

1. Home/Today prioritizes unresolved actions, running work, unread outcomes, continue working and recent activity. Link to exact session or request. Align with Inbox, tree and Work using E03. Provide helpful empty, all-clear, offline and loading states. Restore last session for returning users where appropriate. Avoid distracting rearrangement.
2. Keep DashboardOverview as Insights. Preserve ranges, drill-downs, time zone and workspace/agent analysis. Consolidate duplicates. Rename Work performed to Tool calls if verified. Explain denominator, cancellations and unknowns separately. A completed run does not establish task success. Fix clipped axis labels and distinguish series without relying on color. Remove implementation subtitles. Evaluate a heatmap only if it improves a real comparison.

## E09 — Inbox

1. Reuse NotificationsPopover and existing read synchronization. Separate unresolved requests from unread completed work. Show source session, concise actual outcome or neutral fallback, time and direct link. Keep alerts/sound, mute and dismiss behavior understandable. Dismissing a notification never resolves an approval. Preserve sensitive content boundaries in browser alerts.
2. Verify replay, multiple clients, grouped completions, failures, archived sessions and deep links. No duplicate signals, stale approval controls or inconsistent badges.

## E10 — Skills

1. Reuse RepositorySkills. Show short human label, invocation, one-line purpose, search, compatibility, favorites, recent use when known, examples, full routing description on demand and quick insert into the intended session. Keep original editing and scope. Use Skills unless multiple scopes require distinction.
2. Preserve agent-discovery text and unknown metadata on round trip. Support optional display metadata only if interoperable. Use derived fallback for existing files. Show bridge repair contextually with explicit intent. Test missing links, malformed metadata, duplicate names, no skills, agent switch and insertion without sending.

## E11 — First use and resume

1. Use existing provider detection. Explain missing prerequisites and local options. Offer a skippable first task in a chosen workspace, or an isolated sample if available. Include developer and designer paths such as reviewing a diff and auditing a layout. Show what runs locally and where the model actually executes. No credential collection or silent installs.
2. Guide a user through delegation, inspecting a child, returning to a result and resuming after closing the browser. Show reuse as a skill, and scheduling only where actually supported. Avoid a mandatory wizard. Verify the experience with no history, one agent, unavailable tools, first successful run and returning users.

## E12 — Integrated quality

1. Run QUALITY.md against the combined candidate. Independent reviewer checks the full workflow. Fix regressions, retest changed surfaces and record remaining limitations. Validate upgrade of preferences, accessible alternatives, mobile parity, large histories, embedded assets and recovery. Confirm rollback per increment.
2. Recheck the E01.4 matrix on the integrated app. Include Forest, both densities, system changes, persisted widths, keyboard resizing, narrow fallback, OS contrast and restored settings. Verify palette-only changes preserve geometry, request order and draft state. Check for unexpected jumps when requests arrive and resolve.

## E13 — Public demonstration and adoption

1. Preserve the site's crafted typography, landscape and wordmark. Compare the current coding-agents headline with personal workspace and persistent delegation variants. Recommend copy based on evidence. Prepare local changes only. Keep the current headline if the stronger improvement is the demonstration.
2. Use synthetic showcase captures for README/site and a short tour showing a realistic lead splitting a UI task, child progress, a decision, evidence, review and mobile return. Show the product in action early. Label synthetic examples appropriately. Keep install and first-run instructions aligned. No human data, publication or claims of unsupported functionality.
3. Prepare a five-person usability script with a mix of developers and designers. Observe unaided start, interpretation of permissions, delegation, finding a blocked child, evidence inspection and return after interruption. Record time, errors and confusion separately from installation or discovery friction. Distinguish planned study from observed results. No outreach or telemetry without approval.
