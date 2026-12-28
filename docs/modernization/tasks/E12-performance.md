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
