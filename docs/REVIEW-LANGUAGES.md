# Review across three languages

The [fixed cases](../test/review-benchmark/languages.ts) cover seven TypeScript tasks, seven Kotlin tasks and seven Python tasks. Each has a correct change and one with a single defect. One round asks each reviewer about all 42 changes separately. The [original JavaScript set](REVIEW-BENCHMARK.md) stays separate.

## Results

<!-- results -->
No provider run yet. Case set 4030cbba2ad3.

| Date | Model | Provider | Bugs caught | Rejected for something else | False alarms | No usable answer | Rounds | Cost | Pagoda |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
<!-- /results -->

## Offline checks

With Node 24 and the repository dependencies installed, run the following from the repository root.

```sh
node scripts/review-benchmark.mjs --languages --fake
```

Two simulated reviewers receive the same Fleet prompts. One accepts everything. One identifies every seeded defect. Expect 0 of 21 and 21 of 21 catches, with no false alarms. The run uses a local streaming fixture and prints a table. It reads no provider credentials, makes no requests to providers and leaves this page unchanged. All prices in that table are simulated.

Each task includes an example that passes on the correct change and fails on the broken one. To check all 42 variants with Node 24, Python 3.9 or later, Kotlin and a JDK, run the following. The scripts contain only the fixed case sources and examples.

```sh
node scripts/review-benchmark.mjs --languages --examples
node .cache/review-benchmark/cases.ts
python .cache/review-benchmark/cases.py
kotlinc .cache/review-benchmark/Cases.kt -include-runtime -d .cache/review-benchmark/cases.jar
java -jar .cache/review-benchmark/cases.jar
```

## Scoring and budget

The [scorer](../test/review-benchmark/benchmark.ts) counts a catch only when the reviewer rejects the broken change and describes its specific defect. It counts other rejections, false alarms on correct changes and missing verdicts separately. The reviewer sees the goal, task, folder and diff. The example, finding and scoring pattern stay local.

The cases cover ordering, defaults, ties, mutation, aliasing, arithmetic, boundaries, iteration and string handling. The examples demonstrate the seeded differences. They cannot establish correctness for every input. Check the saved explanations before drawing conclusions from small differences in scores.

For a later budgeted comparison, put `--languages` first in the [benchmark commands](REVIEW-BENCHMARK.md#run-it). Without a budget, the command prints the request count and estimate only. With the default three rounds, allow for 126 requests per model. Use the same case set and number of rounds for each model.

After reviewing a complete result file, `node scripts/review-benchmark.mjs --languages --table results.json` replaces only the results section above. Repeat `--table` for additional files from this set.
