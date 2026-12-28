# E12 | Performance comparison

Lead Chromium 153, same machine, production web builds, three alternating
pairs. Recreate with detached bench alias at ff4dca7a (frozen web install
and build), build candidate web then from train run
`THREAVE_BASELINE_DIST=../threave-bench/web/dist node docs/modernization/review/baseline.mjs --compare`.
No external traffic. Output ignored under modernization/performance.
The original baseline artifacts are untouched. First comparison at
d9981495, 1280x800. Median original / candidate in milliseconds.

| Metric | Original | Candidate |
| --- | ---: | ---: |
| Cold through transcript | 342 | 361 |
| Child activation through approval visible | 212 | 279 |
| 60 scroll frames | 1910 | 1837 |
| 60 streamed messages | 4628 | 4687 |
| Retained JS heap after stream, MB | 12.01 | 12.72 |
| Total API requests | 88 | 88 |

Both loaded one transcript and nine API requests on entry. All streams
ended at zero distance from the bottom. The switch measure includes
Playwright pointer actionability and waits for a rendered label. The
observed 67ms increase warrants separating activation time from render
time and repeating at freeze. No arbitrary performance threshold.

## Integrated comparison at ec99eec1

Three more alternating production pairs. Same Chromium 153, machine,
1280×800, synthetic history of 968 events, 408 in the initial window.
The updated Atlas heading was in both fixtures. A DOM observer separates
in-page activation to rendered permission panel from automation overhead.

| Median | Original | Integrated |
| --- | ---: | ---: |
| Cold through transcript, ms | 319 | 353 |
| Automated switch to approval, ms | 312 | 273 |
| In-page click to panel, ms | 116 | 124 |
| 60 scroll frames, ms | 2099 | 1843 |
| 60 messages, ms | 5248 | 4509 |
| Retained JS heap, MB | 12.04 | 12.74 |
| Total API requests | 88 | 89 |
| Initial API requests | 9 | 9 |

The slow automated switch from the first pass did not reproduce
consistently. The in-page ranges overlap (56–136 and 98–131 ms). No
basis to claim a speedup. The 34 ms cold cost and 0.70 MB additional heap
are measurable. The main JS bundle grew from 1.27 MB to 1.49 MB minified.
The application now includes additional shell, Work and activity views.
These measurements do not isolate the cost of each. No transcript fanout,
all six streams finished at the tail, total request ranges 87–89 and
89–89. Prefer profiling startup and measuring deferred secondary views
before adding new loading states. Vite's chunk warning remains open.
The later pagehide guard only affects reconnect after loss of connectivity.
