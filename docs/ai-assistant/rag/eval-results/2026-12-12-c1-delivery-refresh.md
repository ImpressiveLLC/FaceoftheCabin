# C1 offline delivery refresh, 2026-12-12

Both clean-clone runs delivered the expected section whole on **103/103 development rows**, matching the [November 18 closeout](2026-11-18-c1-delivery-closeout.md). All 103 row records and the coverage-map results were identical across the two December reports despite the routing change in #762. The largest recorded context left 40 characters under the cap.

## Measured revisions

- November 18 closeout (historical) `6d3360fd844c7aefbbc59489f9c6da5a4a457f77`
- December 12 before #762 (A) `a04d1c65a067bb528d00c2f7cb41511e68727723`
- December 12 after #762 (B) `5d6a89c5324c4f7bb6db83dedf6cb802de913b51`

| Measure | Nov 18 | Dec 12 A | Dec 12 B |
|---|---:|---:|---:|
| Administrator expected section delivered whole | 98/98 | 98/98 | 98/98 |
| Administrator expected category in selected set | 88/98 | 88/98 | 88/98 |
| Administrator first category agrees | 84/98 | 84/98 | 84/98 |
| Administrator no category | 0 | 0 | 0 |
| Administrator selected but undelivered | 0 | 0 | 0 |
| Household expected section delivered whole | 5/5 | 5/5 | 5/5 |
| Household expected category in selected set | 4/5 | 4/5 | 4/5 |
| Household no category or selected but undelivered | 0 | 0 | 0 |
| Audience leaks | 0 | 0 | 0 |
| Contexts over 6,000 characters | 0 | 0 | 0 |
| Largest recorded context in characters | 5,960 | 5,960 | 5,960 |
| Coverage-map phrasings with no category | 16/150 | 16/150 | 16/150 |

Household first-category agreement was 4/5 in both December runs. Different categories can deliver the same expected section.

**C2 remains historical.** The [November 18 administrator probe](../../corpus/ask-coverage-c2-check-2026-11-18.md) delivered 13/20 at routing-map revision `f7459bd68e91c8b1e26fc206fec90899c0ecbefd`. The backend probe was never committed, so this refresh did not rerun it. The 150-phrasing count measures a separate set.

## Reproduction and limits

At each December revision in a clean clone with cached Maven dependencies, run from the repository root and retain the report before switching revisions.

```sh
mvn -o -q -Dtest=AskDeliveryHarnessTest -f cabin-orchestration-platform/backend/pom.xml test
```

In `cabin-orchestration-platform/backend/target/c1-s1-delivery-report.json`, verify `inputs.measuredRevision`, compare `summaryByAudience`, leak and budget counts and `coverageMapPhrasings`, then take the maximum `results[].deliveredChars`. All recorded input SHA-256 values matched the LF-normalized files at each pin. Only the routing-map fingerprint changed between runs, identically in both copies.

The harness uses the real context builder with reviewed documents and no knowledge nodes. These spent development rows measure section delivery only. Held-out generalization, generated answers, model capacity and live behavior remain unevaluated here. No training or model run occurred.
