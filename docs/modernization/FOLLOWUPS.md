# Open acceptance boundaries

The local implementation is ready for review. The following items are
outside what the current service contracts and local test environment
can verify. Estimates are engineering days for an initial implementation
or check, excluding procurement, provider work and participant scheduling.
No active writer or external action is authorized by this list.

| Item | Dependency and scope | Acceptance | Estimate |
| --- | --- | --- | --- |
| E07.1 external sources | Typed, workspace-scoped ticket URLs and per-child branch identity from a trusted source. Local evidence links already work. | Validate destinations, reject cross-workspace links, preserve Unknown for absent data. | 2–4 after source |
| E07.3 pause and resume | Provider-neutral durable lifecycle semantics and adapter capability negotiation. Goal operations cannot suspend arbitrary sessions. | Characterize stop, queue and reconnect first. Then preview selected scope, test eligibility races, partial failure and explicit recovery against a supported adapter. | 2 for contract research, 4–8 for first adapter and Work UI |
| E10.1 skill history and examples | Authoritative invocation and provider compatibility metadata, scoped by repository and agent, plus an interoperable example format. | Test duplicate names, unavailable providers, privacy, unknown fields and exact invocation. Never infer invocation from opening a draft. | 2–4 after metadata |
| E11–12 device sign-off | Physical phone, native keyboard, screen reader and OS zoom. Owner is QA with a device. | Repeat an interrupted first task, delegate, follow a request, rotate while typing, inspect evidence at 200%, return after closing the browser. Verify announcements, focus and pending draft with a synthetic account. | 1–2 per OS family |
| E12 startup | Reuse E12-performance.md. Profile cold parsing and module loading on matched hardware. | Compare a deferred secondary surface to current medians including navigation responsiveness and offline behavior. | 1–2 |
| E13 study | Explicit outreach authorization and consenting participants. Script in study.md is complete. | Run five sessions and report observations separately from hypotheses and install friction. | 2–3 after recruitment |

Publication, push, tagging, release and production promotion are separate
owner decisions. Do not interpret completion of local engineering as
authorization for any of them.
