# Modernization board

Lead updates this index. Split E04 into a and b on claim. Add rows for individual tickets and link task records. Early audits are permitted per EXECUTION.md.

Target main at ff4dca7a (local origin/main) · train ux/modernize · plan 74380c81 · verified baseline 6b2727e1

| ID | Outcome | Depends on | State | Owner / branch | Merge / evidence |
|---|---|---|---|---|---|
| [E00](tasks/E00.md) | Baseline and characterization | – | verified | Lead / ux/modernize | 6b2727e1 · fixtures, five sizes, interaction probes |
| [E01](tasks/E01.md) | Unified reference after selection | E00 | verified | Lead / ux/modernize | [D01 accepted](DECISIONS.md) · 023dce8a, 54f460ea, browser checks |
| [E02a](tasks/E02a.md) | Preference compatibility | E01.4 | claimed | appearance / ux/e02a-preferences | pre-paint, theme, density |
| [E02b](tasks/E02b.md) | Semantic system and menu | E01.4 | claimed | Lead / ux/modernize | joins E02a |
| E02 | Design system | E01 reference | claimed | Lead / ux/modernize | E02a–b |
| [E03a](tasks/E03a.md) | Characterize live summaries | E00 | verified | state_recovery / ux/e03a-state | 9e572a55 · 850 tests, build |
| [E03b](tasks/E03b.md) | Authoritative control counts | E03a | claimed | control_store / ux/e03b-counts | isolated Go tests |
| [E03c](tasks/E03c.md) | Shared selectors | E00 | claimed | projections / ux/e03c-projection | isolated TypeScript |
| [E03d](tasks/E03d.md) | Request recovery and consumer | E03a, b for count use | claimed | Lead / ux/modernize | staged integration |
| E03 | Shared state and activity contracts | E00 | claimed | Lead / ux/modernize | E03a–d |
| E04 | Shell and navigation | E02 E03 | queued | – | – |
| E05 | Conversation, activity and composer | E04a | queued | – | – |
| E06 | Intent-first session creation | E04a | queued | – | – |
| E07 | Session Work view | E04b E05 E03 | queued | – | – |
| E08 | Home and Insights | E04b E09 E07 | queued | – | – |
| E09 | Inbox | E04b E03 | queued | – | – |
| E10 | Skills | E02 E03 | queued | – | – |
| E11 | First use and resume | E06 E10 | queued | – | – |
| E12 | Integrated quality | E04–E11 | queued | – | – |
| E13 | Public demonstration and adoption | E12 for final captures | queued | – | – |
