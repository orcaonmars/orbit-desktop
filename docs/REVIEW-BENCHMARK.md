# Reviewer benchmark

In a Fleet goal, one model checks what another model wrote. This benchmark measures how well a model does that job.

Use the [TypeScript, Kotlin and Python set](REVIEW-LANGUAGES.md) for the 21-task comparison and offline rehearsal.

## Results

<!-- results -->
No run has been published yet. Case set 4309253424be.
<!-- /results -->

## How it works

There are 12 small cases. Each has a goal, a task and two finished changes: one is correct and one has a single bug, such as a missing `await` or a lost input check. The test suite runs both, so the bug is real and the correct change is clean.

The model gets the same instructions as a reviewer in a Fleet goal, then the goal, the task and the diff. It sees one change at a time and isn't told that this is a test. Every round asks about all 24 changes.

- **Bugs caught**: the model rejected the change with the bug and named the bug.
- **Rejected for something else**: it rejected that change, but its words don't match the bug.
- **False alarms**: it rejected a correct change.
- **No usable answer**: the reply had no clear verdict, broke off or took more than five minutes.

No model scores another model. A fixed list of words per case decides whether a bug was named. That can be wrong now and then, so the result file keeps every reply for a check by hand.

## Run it

You need the repository, Node 24 and `npm ci`. This prints the number of requests and the most they can cost, and sends nothing:

```
node scripts/review-benchmark.mjs --model openai:gpt-5.2 --model ollama:qwen3
```

Put each key in a variable named after its provider, such as `ORBIT_BENCHMARK_KEY_OPENAI`, and add a budget:

```
node scripts/review-benchmark.mjs --model openai:gpt-5.2 --max-usd 5
```

- Requests go straight to each provider and are billed to your key. Every reply is limited so that the run stays inside the budget. If the next request might not fit, the run ends.
- xAI can bill hidden thinking beyond that limit.
- For a model whose price Pagoda doesn't know, add US dollars per million input and output tokens: `--model openrouter:maker/model@1.5,6`.
- `--rounds` sets how often each change is asked about. The default is 3.
- Results go to `.cache/review-benchmark`, or to the file after `--out`. They never contain a key.

`--table results.json` writes the table on this page. Repeat it for more files. It refuses unfinished runs and results from another case set.

## Limits

- The cases are short JavaScript files with one bug each. Real changes are longer and harder to judge.
- The cases are public, so a newer model may have seen them.
- Answers vary. A difference of one or two bugs between models means little.
