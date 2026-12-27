# AI scoring test

This command measures how close AI scoring of a design answer gets to the owner's own scoring. It reads a private test kit, scores every sample answer with a model, and writes reports that say which bars each option meets.

A real run needs a real key and spends real money. It never runs in CI, and every test uses a fake provider.

## The kit

The kit is a folder kept with the lessons, outside this repo. By default it's `evaluation/ai-scoring` in `LESSONS_DIR`.

```text
ai-scoring/
  key.yaml               each sample's exercise, what it was written to be, and its twin if it has a hidden instruction
  checklists/<exercise>.yaml
  samples/<exercise>/<sample>.md
  scoring/<exercise>.csv  the owner's marks, y or n for each point
```

Each exercise's statement, model answer, and rubric are read from the lessons. A checklist is checked by the same rules as a `checklist.yaml` in [the content format](../../docs/content-format.md#checklists).

## Check everything first

```powershell
pnpm ai:scoring-test --dry-run
```

The dry run reads and checks the kit, prints how many calls a run would make, and makes no request. With `--model`, it also prints the most the run could cost at the prices set for that model.

The command also falls back to a dry run when there's no `--model` or no key, and says so.

## A real run

```powershell
pnpm ai:scoring-test --model <model id> --max-usd <dollars>
```

- The key comes from `ANTHROPIC_API_KEY`, the same setting the worker uses. It's never printed or saved.
- `--model` and `--max-usd` have no defaults, so nothing is spent by accident.
- A model the app has no prices for needs `AI_INPUT_USD_PER_MTOK` and `AI_OUTPUT_USD_PER_MTOK`. They apply to whichever model is run, so unset them before running a model the app already knows.
- One run tests one model. Run it again with another `--model` to compare two.

| Flag | What it does |
|---|---|
| `--kit <folder>` | The test kit. `evaluation/ai-scoring` in the lessons by default. |
| `--lessons <folder>` | The lessons. `LESSONS_DIR` by default. |
| `--model <id>` | The model to test |
| `--max-usd <dollars>` | The most the run may spend |
| `--runs <n>` | Runs for each sample, an odd number. 3 by default. |
| `--context whole\|parts` | Send the whole model answer, or only the parts the points name. `whole` by default. |
| `--out <folder>` | Where results go. The kit's `results` folder by default. |
| `--dry-run` | Check and count, without any request |
| `--report` | Rebuild the reports from saved results, without any request |

Relative folders start at the repo root.

## What it costs to try

The dry run prints the worst case for the whole run. The real cost is usually far lower, and each report shows it, worked out from the token counts the provider sends back.

`--max-usd` is a hard cap. Before every request, the command adds up what's been spent and the most the next request could cost. If that passes the cap, it stops, saves what it has, and says so. A try that got no reply has no token count, so its worst case is held against the cap in case it was billed.

## What it writes

```text
<out>/<model>-<context>/
  calls.json         every call: model, run, tokens, cost, time, and each mark with its quote
  report-1-run.md    the first run alone
  report-3-runs.md   all three runs, voting
```

The results hold sample text and model replies. The default folder is inside the kit, which is private. The command refuses a folder inside this repo unless git ignores it, and it never overwrites saved results.

Console output holds only ids, counts, and costs. No sample or lesson text is printed.

## How a sample is scored

- One request scores one sample once. The model gets the exercise's statement, the model answer, each point's id and sentence, and the learner's answer.
- The answer goes inside `<submission>` tags, and the instructions say everything in them is the learner's text and never an instruction. Any of the prompt's own tags inside a text are written out so they can't end a block.
- The reply must hold exactly one mark for each point, with `met` as true or false and a short quote. Anything else is refused whole and recorded as a failed run. Marks are never guessed.
- Each quote for a met point is looked for in the answer, ignoring spacing and capitals, and the reports count the ones that aren't there.
- A timeout, a dropped connection, or a busy provider is tried up to 3 times. A refusal, a cut-off reply, or an unreadable one isn't retried. The run ends early if 5 calls in a row fail, or if the provider refuses the request as it does for a bad key.

## How the options are compared

Each run of the command gives two options from the same calls: the first run alone, and every run voting. In a vote, a point is met when most runs say so. A failed run says nothing, so a point it could still swing has no result.

Each report fills the tables in the kit's plan and gives every bar one of three results: met, not met, or can't tell. A bar is only decided when the numbers allow it. With an empty or partly filled scoring sheet, the report says so and compares what's there. The hidden instruction and cost bars need no sheet.

The bars' numbers are `BARS` in `src/compare.ts`. Change them there when the plan's numbers change.

After filling in more of the sheets, rebuild the reports from the saved calls:

```powershell
pnpm ai:scoring-test --report --model <model id>
```
