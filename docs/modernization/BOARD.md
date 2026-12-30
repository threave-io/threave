# Modernization board

Local candidate through E13. No active leases. Verified means the
supported local increment passed its checks. See [open acceptance
boundaries](FOLLOWUPS.md) for unavailable contracts, device checks and
authorization. [Joined evidence](tasks/E12.md) and [current handoff](HANDOFF.md).

Target main at ff4dca7a (local origin/main) · train ux/modernize · plan 74380c81 · verified baseline 6b2727e1

| ID | Outcome | Depends on | State | Owner / branch | Merge / evidence |
|---|---|---|---|---|---|
| [E00](tasks/E00.md) | Baseline and characterization | – | verified | Lead / ux/modernize | 6b2727e1 · fixtures, five sizes, interaction probes |
| [E00b](tasks/E00b.md) | Synthetic integration harness | E00 | verified | lead recovery / ux/e00b-atlas | 1d40dc02 · Atlas smoke and 18 checks |
| [E01](tasks/E01.md) | Unified reference after selection | E00 | verified | Lead / ux/modernize | [D01 accepted](DECISIONS.md) · c7a63f77, owner approved |
| [E02a](tasks/E02a.md) | Preference compatibility | E01.4 | verified | appearance / ux/e02a-preferences | 4c0b259e, 19 tests and build |
| [E02b](tasks/E02b.md) | Semantic system and menu | E01.4 | verified | Lead / ux/modernize | 669ebd63 · 862 tests, build, sidebar and specimen |
| E02 | Design system | E01 reference | verified | Lead / ux/modernize | 4c0b259e and 669ebd63 |
| [E03a](tasks/E03a.md) | Characterize live summaries | E00 | verified | state_recovery / ux/e03a-state | 9e572a55 · 850 tests, build |
| [E03b](tasks/E03b.md) | Authoritative control counts | E03a | verified | Lead recovery / ux/e03b-counts | a8bc97e0 · store, stream and 21 checks |
| [E03c](tasks/E03c.md) | Shared selectors | E00 | verified | projection_recovery / ux/e03c-projection | 81db7ab9 · store and 105 checks |
| [E03d1](tasks/E03d1.md) | Bounded control history | E03a | verified | history_recovery / ux/e03d1-history | 2c6dd57a · HTTP, store and Atlas |
| [E03d](tasks/E03d.md) | Request recovery and consumer | E03a, b for count use | verified | Lead / ux/modernize | 81f68c18 and e287d0c4 · 887 tests + two-client replay |
| E03 | Shared state and activity contracts | E00 | verified | Lead / ux/modernize | E03a–d, Go suite, build, lint and browser |
| [E03e](tasks/E03e.md) | Work evidence and inspector discovery | E00 | verified | lead | D02 · lineage and safety review |
| [E03f](tasks/E03f.md) | Scoped Git changes | E03e | verified | git_changes / ux/e03f-changes | a36faddd · 12 tests, Atlas and full Go |
| [E03g](tasks/E03g.md) | Explicit parent reports | E03e | verified | lead / ux/modernize | 11 checks, Go and Atlas 100 |
| [E03h](tasks/E03h.md) | Scope-checked child archive | E03e | verified | Sol / ux/e03h-archive | 10ff591d |
| [E04a](tasks/E04a.md) | Real integrated slice | E02 E03 | verified | lead / ux/modernize | 9baf5609 · 895 tests + browser |
| [E04b](tasks/E04b.md) | Shell and navigation | E04a | verified | Sol / ux/e04b-nav | 62bca52a · 203 checks and browser |
| [E04c](tasks/E04c.md) | Concentric session indicators | E04b E03c | verified locally | Lead / main | D07 · sidebar layout and three-theme review |
| [E04d](tasks/E04d.md) | Synchronized sidebar requests | E04c | verified locally | Lead / main | D08 · motion and reduced-motion review |
| [E05](tasks/E05.md) | Conversation, activity and composer | E04a | verified | Sol / ux/e05-chat | 9c83032d · 381 checks |
| [E05b](tasks/E05b.md) | Contextual composer | E05 | verified locally | Lead / main | D05 · 60 Atlas captures |
| [E05c](tasks/E05c.md) | Structured input in the composer | E05b E03 | verified locally | Lead / main | D06 · Atlas input and reconnect |
| [E06](tasks/E06.md) | Intent-first session creation | E04a | verified | Sol / ux/e06-create | 590c6e5a |
| [E07](tasks/E07.md) | Session Work view | E04b E05 E03 | verified | Sol + lead | b5109851 · 20 and 100 Atlas |
| [E08b](tasks/E08b.md) | Insights | E04b | verified | Sol + lead | ef1c8c9e |
| [E08a](tasks/E08a.md) | Home | E09 E07 contracts | verified | Sol + lead | 0288c02d · 184 checks and browser |
| E08 | Home and Insights | E04b E09 E07 | verified | lead | 8f0d40b2 |
| [E09](tasks/E09.md) | Inbox | E04b E03 | verified | Sol + lead | acbacb2c · scoped reads and reconnect |
| [E10a](tasks/E10a.md) | Scoped skills catalog | E02 and existing skills API | verified | Sol catalog polish / ux/e10a-catalog | 9d74fdc0 · 111 checks and browser |
| [E10b](tasks/E10b.md) | Skills draft target | E10a | verified | Sol + lead | 82990222 · two scoped drafts |
| E10 | Skills | E02 E03 | verified | lead | 82990222 |
| [E11a](tasks/E11a.md) | First use | E06 E10 contracts | verified | Sol + lead | 628b7a94 |
| E11 | First use and resume | E06 E10 | verified | lead | 71ac58b3 · E06d and E12 |
| [E12a](tasks/E12a.md) | Goal lint baseline | E00 | verified | quality_goal / ux/e12a-goal | 965666da · 98 tests, lint, build |
| [E12b](tasks/E12b.md) | Wave four review | E04–09 | verified | Sol / ux/e12b-review | b5ee4e73 · 6 findings |
| [E12](tasks/E12.md) | Integrated quality | E04–E11 | verified | lead | b181b0b7 · Chromium, WebKit, Go, 1,029 tests, embedded |
| [E13a](tasks/E13a.md) | Study preparation | E01 | verified | Sol / ux/e13a-study | 601aedfe |
| [E13](tasks/E13.md) | Public demonstration and adoption | E12 for final captures | verified | lead | aa2aa853 · b5a21d96 · 2824c774 · local only |
| [E03i](tasks/E03i.md) | Outcome identity | Wave 5 | verified | Sol + lead | e5b8002f |
| [E12c](tasks/E12c.md) | Archive recovery | Wave 5 | verified | Sol + lead | 1dd1857e |
| [E13b](tasks/E13b.md) | Synthetic tour | Wave 5 | verified | Sol + lead | 32eee19d · 33 seconds |
| [E12d](tasks/E12d.md) | Final acceptance review | Wave 5 | verified | Sol / ux/e12d-final | ed10c0e9 · fixes through b181b0b7 |
| [E06d](tasks/E06d.md) | Creation recovery | E12d ed10c0e9 | verified | Sol / ux/e06d-receipt | c182693f · ec99eec1 |
| [E14](tasks/E14.md) | Website and launch | E13 | verified | lead + Sol read-only review | 743fb1a5 + v0.23.0 |
