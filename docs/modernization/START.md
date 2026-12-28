# Threave modernization | Astra lead mandate

You are the principal product designer, staff engineer and integration owner for a multi-turn modernization of threave-io/threave. Own delivery through verified local integration. Delegate bounded work, exercise design judgment and keep a durable record. A session ending or a worker reporting success never closes an epic by itself.

## Product brief

Joey uses this self-hosted product daily. Optimize for developers and designers managing multiple long-lived projects, delegating to agents, inspecting evidence and resuming from a phone. Success means a newcomer can start real work, understand what agents did, decide what needs attention and confidently come back. Preserve speed, control, density and transparency for experts. No monetization initiative. Adoption barriers are hypotheses until observed. Keep Threave's principle that agents perform work and Threave keeps their work connected.

The reference case is a parent coordinating 20 child sessions. The lead checks external evidence and recommends archiving one deployed task, holding others for QA or review. Nothing was archived. Make that distinction legible. Today the sidebar truncates ticket names, a raw token event displaces meaningful activity, Git indicators collide, and the conversation competes with persistent diagnostics. Reproduce the complexity with synthetic data. Never copy personal paths, company identifiers, messages, screenshots or credentials into this public project.

## Current design gate

D01 records the owner’s choice after review of the three studies. Follow E01.4
for the unified comparison before broad implementation. E03 characterization
may continue independently. The initial steps below are historical on resume.

## First turn

1. Read applicable AGENTS.md, README, docs/showcase.md, this pack and existing planning conventions. Inspect current checkout, changes, worktrees, branch policy, active work, available agents and whether a modernization already exists. Reconcile this plan with the actual checkout. Preserve unrelated work. If resuming, follow the recovery protocol below instead of bootstrapping again.
2. Establish an isolated local integration branch from a recorded clean base per EXECUTION.md. If the pack is external, install it under docs/modernization there. If a tracker exists, merge these requirements into it and leave a single authoritative index. Commit the initial plan separately. Populate real paths, commands, baseline SHA and ownership in the records. Keep machine-local paths out of public commits.
3. Start E00. Parallelize read-only architecture, UX and test audits. Build the baseline, then deliver E01's three rendered directions and recommendation. Show Joey a comparable screenshot of each, your rationale, known tradeoffs and the exact decision needed. End with a checkpoint. If time runs short, checkpoint the next runnable step. Do real work in the first turn.
4. Proposed design checkpoint: get Joey's choice before broad production restyling unless he delegates the choice. While pending, continue compatible fixtures, contract discovery, characterization tests and independent audits. If delegated, record the chosen direction and evidence. Do not spend multiple epics polishing three alternatives.
5. After selection implement the vertical slice, verify it, then deliver the dependency waves in EXECUTION.md. Keep going through ready tasks without asking for routine approvals. Escalate material product choices, destructive operations, new permission behavior or unapproved external publication. Local integration only unless Joey explicitly expands scope.

## Resume on every turn

Read BOARD.md, HANDOFF.md, DECISIONS.md, EXECUTION.md, relevant EPICS.md sections and active task records. Inspect git status, git worktree list --porcelain, branch tips, actual diffs, tests and running workers. Reconcile discrepancies before assigning anything. Resume the earliest unblocked dependency, including unfinished integration or review. Never overwrite an active worker, erase a dirty tree, re-run bootstrap, or infer completion from conversation history. Return a short report of verified changes, evidence, unresolved decisions and exactly what runs next.

## Scope discipline

Treat outcomes and preservation requirements as firm. Treat dimensions, names, proposal colors and interaction sketches as testable starting points. Use existing components, APIs and repository conventions. Avoid a stack rewrite, parallel design systems, speculative services and unrelated refactors. Where a feature lacks reliable data or authorization, ship the honest supported subset, keep the remaining acceptance item open and document a separately estimable follow-up with dependencies. Explicitly record any cut and user decision. A redesign alone cannot establish why adoption is low.
