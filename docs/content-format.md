# Content format

The app builds its lessons from tracks, which are folders of files. This guide covers every file in one, so you can write your own.

The guide, its examples, and the sample track are under the AGPL, like the code.

The examples below build one small track, and a test builds them on every pull request, so each one passes the content check as written. Synthetic data for tests lives with the code, not in `content/`.

Paths below start at `content/`. Git ignores every folder there except `sample/`, so keep your own tracks in a [private track](#private-tracks) or in [another folder](#tracks-in-another-folder).

- [Add a chapter](#add-a-chapter)
- [Layout](#layout)
- [Rules for every file](#rules-for-every-file)
- [Track](#track)
- [Chapter](#chapter)
- [Explanation](#explanation)
- [Cards](#cards)
- [Rubrics](#rubrics)
- [Exercises](#exercises)
- [Coding exercises](#coding-exercises)
- [Design exercises](#design-exercises)
- [Certifications](#certifications)
- [Versions](#versions)
- [Sample track](#sample-track)
- [Private tracks](#private-tracks)
- [Tracks in another folder](#tracks-in-another-folder)
- [Decision briefs](#decision-briefs)
- [Stack decisions facts](#stack-decisions-facts)
- [Commands](#commands)

## Add a chapter

You need the repo running locally, as described in [CONTRIBUTING.md](../CONTRIBUTING.md), and a track with a `track.yaml`.

1. Make a folder in `chapters/` named with the chapter's id.
2. Write `chapter.yaml` with the chapter's title, its order in the track, and the skills it teaches.
3. Write `explanation.md`, the text a learner reads first.
4. Write `cards.yaml`. Give every skill at least one card that asks why or when.
5. Add exercises in pairs of siblings under `exercises/`, each naming a rubric from the track's `rubrics/` folder. Every skill needs at least one exercise that names it.
6. To record hashes for new cases and versions for new or changed items, run `pnpm content:lock`.
7. To check the whole track and build the bundle, run `pnpm content:build`. Fix each problem it prints at its file and line, then run it again until it passes.

Commit the chapter with the `cases.lock.json` and `versions.json` changes that `pnpm content:lock` made.

## Layout

```text
content/
  dsa/
    track.yaml
    versions.json
    certifications.yaml
    rubrics/
      coding-practice.yaml
      design-review.yaml
    chapters/
      prefix-sums/
        chapter.yaml
        explanation.md
        cards.yaml
        exercises/
          running-sum/
            exercise.yaml
            statement.md
            cases.json
            cases.lock.json
            solutions/
              solution.ts
              solution.py
              Solution.java
              solution.c
          view-counter/
            exercise.yaml
            statement.md
            answer.md
            checklist.yaml
  stack-decisions/
    categories.yaml
    facts/
      code-hosting.yaml
```

A folder is a track once it has a `chapters/` folder with a chapter in it. Tracks without chapters are still checked, but they're left out of the bundle.

## Rules for every file

- **Ids** are lowercase words joined by hyphens, like `prefix-sums`, up to 80 characters. A track's id matches its folder, a chapter's and an exercise's match theirs, and a rubric's matches its file name.
- **Unique in a track**: chapter ids, chapter orders, skill ids, card ids, exercise ids, and case uuids.
- **YAML** is read as YAML 1.2, and a file that starts with a `%YAML 1.1` directive is refused, because 1.1 turns values like `no` into false.
- **Text** can hold any character except control characters. Tab and newline are fine.
- **Markdown** is CommonMark. It can't hold raw HTML, and links and images must start with `https://` or `#`. Explanations, statements, model answers, rubric levels, and every card field except `id`, `skill`, `asks`, `type`, `title`, `term`, `matchHeading`, `matchName`, and `url` are Markdown.
- **Unknown fields** are refused, so a typo in a field name is caught.

## Track

`content/dsa/track.yaml`

```yaml
id: dsa
title: Data structures and algorithms
order: 1
```

| Field | Rule |
|---|---|
| `id` | Matches the folder name |
| `title` | Text, up to 80 characters |
| `order` | Optional. Where the track sits among tracks, from 1. Home starts new learners on the first chapter of the first track. Tracks without one come last, by folder name |

## Chapter

`content/dsa/chapters/prefix-sums/chapter.yaml`

```yaml
id: prefix-sums
title: Prefix sums
order: 1
skills:
  - id: build-prefix-sums
    name: Build a prefix sum array
  - id: answer-range-sums
    name: Answer a range sum from prefix sums
```

| Field | Rule |
|---|---|
| `id` | Matches the folder name |
| `title` | Text, up to 120 characters |
| `order` | Where the chapter sits in the track, from 1 to 999, and unique in the track |
| `skills` | At least one, each with an `id` and a `name` of up to 120 characters |
| `prerequisites` | Optional. Ids of chapters in the same track to finish first. A chapter can't list itself, and prerequisites can't go in a circle. |
| `confusedWith` | Optional. Ids of chapters in the same track whose problems look alike, so mixed practice can put them side by side. Each pair is listed in both chapters, and a chapter can't list itself or the same id twice. |

## Explanation

`content/dsa/chapters/prefix-sums/explanation.md`

````markdown
# Prefix sums

A prefix sum array holds, at each index, the total of every value before it. Once it's built, the sum of any range is one subtraction, as shown in [Answering a range](#answering-a-range).

## Building it

Start with 0, then add each value to the last total. That takes one pass over the input.

## Answering a range

```ts
const sum = prefix[right + 1] - prefix[left];
```
````

The explanation can't be empty, and it follows the Markdown rules.

## Cards

`cards.yaml` is a list of recall cards in four types.

`content/dsa/chapters/prefix-sums/cards.yaml`

```yaml
- id: why-one-pass
  skill: build-prefix-sums
  asks: why
  type: prompt
  prompt: Why does building a prefix sum array take only one pass?
  reworded: What lets you fill a prefix sum array without going back?
  points:
    - Each total is the previous total plus one new value.
    - No earlier value has to be read twice.
  misconception: That each total needs its own loop over the values before it.
  lesson:
    title: Each total builds on the last
    explanation: The total at index i is the total at i - 1 plus the value at i, so one loop fills the array.
    fix: Keep the last total in a variable and add one value to it at each step.
- id: range-sum-steps
  skill: answer-range-sums
  asks: what
  type: ordering
  prompt: Put the steps for answering a range sum in order.
  reworded: In what order do you answer a range sum query?
  steps:
    - Build the prefix array with a leading 0.
    - Read the total just past the right end.
    - Subtract the total at the left end.
  terms:
    - term: Prefix array
      definition: The running totals, with 0 at index 0.
  lesson:
    title: One subtraction per query
    explanation: The total past the right end minus the total at the left end leaves only the range.
- id: when-prefix-sums
  skill: answer-range-sums
  asks: when
  type: matching
  prompt: Match each problem to what fits it best.
  reworded: What would you use for each of these problems?
  matchHeading: Approaches
  matchName: an approach
  pairs:
    - item: Many range sum queries on a list that never changes
      match: Prefix sums
    - item: One range sum on a list you read once
      match: A single loop
  extraMatches:
    - Sorting first
  lesson:
    title: Prefix sums pay off over many queries
    explanation: Building the array costs one pass, so it only helps when many queries share it.
- id: why-leading-zero
  skill: build-prefix-sums
  asks: why
  type: pick-one
  prompt: Why does the prefix array start with a 0?
  reworded: What is the 0 at the front of the prefix array for?
  options:
    - text: So a range that starts at index 0 needs no special case
      correct: true
      reason: The total before index 0 is 0, so the same subtraction works for every range.
    - text: So the array is easier to sort
      reason: Prefix arrays are never sorted.
  lesson:
    title: Nothing comes before index 0
    explanation: The 0 is the total of no values, which is what comes before index 0.
```

Every card has these fields.

| Field | Rule |
|---|---|
| `id` | Unique in the track |
| `skill` | A skill from this chapter |
| `asks` | `what`, `why`, or `when`. Every skill needs at least one card that asks `why` or `when`. |
| `type` | `prompt`, `ordering`, `matching`, or `pick-one` |
| `prompt` | Markdown, up to 2,000 characters |
| `reworded` | The same question in other words, for the retry after a miss. It can't match `prompt`, ignoring case and spacing. |
| `misconception` | Optional. Markdown, up to 1,000 characters |
| `lesson` | What a learner sees after a miss: a `title` of up to 120 characters and an `explanation`, plus optional `happened`, `fix`, and `source`. Each Markdown field holds up to 3,000 characters. |
| `facts` | Optional. 1 to 12 ids of facts in the card's track, each listed once. Recall leaves the card out from the day one of them is due for a recheck, and brings it back, with its schedule kept, once that fact is checked again. See [Stack decisions facts](#stack-decisions-facts). |

A `source` has an `https://` `url` with no `@` before its path, and a `title` of up to 200 characters.

Each type adds its own fields.

| Type | Fields |
|---|---|
| `prompt` | `points`: 1 to 8 things a good answer covers, shown on reveal, up to 500 characters each |
| `ordering` | `steps`: 3 to 10 steps in the right order, shuffled when shown, up to 300 characters each and none repeated. Optional `terms`: up to 10, each a `term` and its `definition`. |
| `matching` | `pairs`: 2 to 6, each an `item` and its `match`. Optional `extraMatches`: up to 4 wrong matches. `matchHeading`: the name above the matches, up to 40 characters. `matchName`: one match with its article, as it reads mid-sentence, such as `a cost` or `an approach`, up to 40 characters. It must start with `a` or `an`. The hints use it, as in "Now pick a cost" and "Tap a box, then the cost that goes in it." No item or match can repeat. |
| `pick-one` | `options`: 2 to 6, each with `text`, a `reason` shown after the answer, and `correct: true` on exactly one. No option can repeat. |

Keep the options about the same length, and put extra detail in the reason. The build warns, without stopping, when the right option is more than 1.5 times as long as every wrong one, since a learner could pick it by its length alone.

## Rubrics

Rubrics live in the track's `rubrics/` folder, and each exercise names one. Every criterion is scored from 1 to 4.

`content/dsa/rubrics/coding-practice.yaml`

```yaml
id: coding-practice
title: Coding practice
criteria:
  - id: correctness
    name: Correctness
    scoredBy: tests
    levels:
      - Few or none of the cases pass.
      - The main cases pass, but several others don't.
      - Nearly every case passes.
      - Every case passes.
  - id: complexity
    name: Time and space
    scoredBy: self
    levels:
      - Can't say how the time grows.
      - States the time but not the space.
      - States both, with one mistake.
      - States both correctly and names the trade-off.
pass:
  total: 6
  lowest: 2
```

`content/dsa/rubrics/design-review.yaml`

```yaml
id: design-review
title: Design review
criteria:
  - id: requirements
    name: Requirements
    scoredBy: self
    levels:
      - Starts designing without asking what's needed.
      - Lists some requirements but misses the main one.
      - Covers the main requirements.
      - Covers them and says which matter most.
  - id: trade-offs
    name: Trade-offs
    scoredBy: self
    levels:
      - Names no alternatives.
      - Names an alternative without comparing it.
      - Compares one alternative on cost or speed.
      - Compares alternatives and explains the choice.
pass:
  total: 6
  lowest: 2
```

| Field | Rule |
|---|---|
| `id` | Matches the file name |
| `title` | Text, up to 120 characters |
| `criteria` | 1 to 10, each with an `id` unique in the rubric, a `name` of up to 80 characters, `scoredBy`, and `levels` |
| `scoredBy` | `tests` when the code runner scores it, or `self` when the learner does |
| `levels` | Exactly 4, written from level 1 up, each Markdown of up to 500 characters and not empty |
| `pass.total` | The lowest total that passes, from 1 up to 4 times the number of criteria |
| `pass.lowest` | The lowest level any one criterion can score in a pass, from 1 to 4 |

## Exercises

Each exercise is a folder in its chapter's `exercises/` folder, with `exercise.yaml` and `statement.md`. Exercises come in pairs of siblings: two exercises of the same kind in the same chapter that test the same skills in different settings, each naming the other.

Every skill in a chapter needs at least one exercise, coding or design, that lists it in `skills`. The build fails until each one has.

| Field | Rule |
|---|---|
| `id` | Matches the folder name, and unique in the track |
| `kind` | `coding` or `design` |
| `title` | Text, up to 120 characters |
| `difficulty` | `easy`, `medium`, or `hard` |
| `skills` | At least one skill from this chapter |
| `sibling` | The other exercise in the pair. It must name this one back and be the same kind. |
| `rubric` | A rubric in this track. A coding exercise's rubric needs at least one criterion scored by tests, and a design exercise's can't have any. |
| `requires` | Optional. Criteria from the rubric that must reach level 3 to pass, each listed once |
| `brief` | Optional, design exercises only. Makes the answer a decision record. See [Decision briefs](#decision-briefs). |
| `signature` | Coding exercises only. See below. |
| `whyThisPattern` | Optional. Text, up to 200 characters, saying why this chapter's pattern fits and a look-alike's doesn't. The Debrief shows it after mixed practice. |

`statement.md` is what the learner is asked to do, and it follows the Markdown rules.

## Coding exercises

A coding exercise also has `cases.json`, `cases.lock.json`, and a `solutions/` folder.

### Signatures

A function signature names the function, its parameters, and what it returns.

`content/dsa/chapters/prefix-sums/exercises/running-sum/exercise.yaml`

```yaml
id: running-sum
kind: coding
title: Running sum
difficulty: easy
skills:
  - build-prefix-sums
sibling: range-sum
rubric: coding-practice
requires:
  - correctness
signature:
  function: runningSum
  params:
    - name: nums
      type: int[]
  returns: int[]
```

`content/dsa/chapters/prefix-sums/exercises/running-sum/statement.md`

```markdown
# Running sum

Given a list of numbers, return a list where each value is the sum of every number up to and including that index.
```

A class signature is for a problem tested by calls on one object. Its `params` are what the constructor takes.

`content/dsa/chapters/prefix-sums/exercises/range-sum/exercise.yaml`

```yaml
id: range-sum
kind: coding
title: Range sum queries
difficulty: medium
skills:
  - build-prefix-sums
  - answer-range-sums
sibling: running-sum
rubric: coding-practice
signature:
  class: RangeSum
  params:
    - name: nums
      type: int[]
  methods:
    - name: sumRange
      params:
        - name: left
          type: int
        - name: right
          type: int
      returns: int
```

`content/dsa/chapters/prefix-sums/exercises/range-sum/statement.md`

```markdown
# Range sum queries

Build a `RangeSum` from a list of numbers. Then `sumRange(left, right)` returns the sum of the numbers from index `left` to index `right`, inclusive, and it should be fast for many calls.
```

| Field | Rule |
|---|---|
| `function` | camelCase, up to 40 characters |
| `class` | PascalCase, up to 40 characters |
| `params` | For a function, 1 to 8. For a constructor or a method, up to 8. Each has a camelCase `name`, unique in its list, and a `type`. |
| `hidden` | Optional on a function's parameter. It sets up the input but isn't passed in, like where a list's cycle starts. |
| `returns` | A type, or `void` |
| `checks` | Required when a function returns `void`, and only then. It names the parameter whose final value is checked, which can't be hidden. |
| `anyOrder` | Optional on a function. The answer is a list whose order doesn't matter. |
| `methods` | 1 to 12, each with a unique camelCase `name`, `params`, and `returns` |

Types are `int`, `long`, `double`, `boolean`, `char`, `string`, `ListNode`, and `TreeNode`, each with up to two `[]` for lists, like `int[][]`.

| Type | Written in JSON as |
|---|---|
| `int` | A whole number that fits in 32 bits |
| `long` | A whole number up to 2^53 - 1 either way, since JSON loses digits past that |
| `double` | Any finite number. Answers match within 0.00001. |
| `boolean` | `true` or `false` |
| `char` | A string of one ASCII character |
| `string` | A string |
| `ListNode` | A list of ints, from the head |
| `TreeNode` | A list of ints in level order, with `null` for a missing child. The root can't be `null`. |

### Cases

`cases.json` follows [Exercism's canonical data format](https://github.com/exercism/problem-specifications). Cases can sit in groups, which have a `description` and their own `cases`.

`content/dsa/chapters/prefix-sums/exercises/running-sum/cases.json`

```json
{
  "exercise": "running-sum",
  "cases": [
    {
      "uuid": "9373a0b3-110c-4051-a269-85590dbdaea2",
      "description": "adds each number to the ones before it",
      "property": "runningSum",
      "input": { "nums": [1, 2, 3, 4] },
      "expected": [1, 3, 6, 10]
    },
    {
      "description": "edge cases",
      "cases": [
        {
          "uuid": "5e943a73-6c25-499e-aa3b-e322a49ce55c",
          "description": "an empty list has no sums",
          "property": "runningSum",
          "input": { "nums": [] },
          "expected": []
        },
        {
          "uuid": "6cc039bd-464c-47af-8d60-1243aed909c4",
          "description": "negative numbers lower the sum",
          "property": "runningSum",
          "input": { "nums": [3, -5, 2] },
          "expected": [3, -2, 0]
        }
      ]
    }
  ]
}
```

A class's cases list the calls in order, starting with the constructor, and the arguments for each. `expected` has one value per call, with `null` for the constructor and for methods that return `void`.

`content/dsa/chapters/prefix-sums/exercises/range-sum/cases.json`

```json
{
  "exercise": "range-sum",
  "cases": [
    {
      "uuid": "da0fe180-cfbf-4239-8166-8683c4669c74",
      "description": "answers ranges at the start, middle, and end",
      "property": "RangeSum",
      "input": {
        "calls": ["RangeSum", "sumRange", "sumRange", "sumRange"],
        "args": [[[1, 2, 3, 4]], [0, 1], [1, 2], [2, 3]]
      },
      "expected": [null, 3, 5, 7]
    },
    {
      "uuid": "94897c1e-1a6b-4baa-aa13-f69e49991aac",
      "description": "a range of one number is that number",
      "property": "RangeSum",
      "input": {
        "calls": ["RangeSum", "sumRange"],
        "args": [[[5, -1]], [1, 1]]
      },
      "expected": [null, -1]
    }
  ]
}
```

| Field | Rule |
|---|---|
| `exercise` | The exercise's id |
| `uuid` | A lowercase version 4 uuid, unique in the track. Make one with `node -p "crypto.randomUUID()"`. |
| `description` | Text, up to 200 characters |
| `property` | The function or class name |
| `input` | For a function, every parameter by name. For a class, `calls` and `args`, two lists of the same length. |
| `expected` | A value of the return type, or of the `checks` parameter's type when the function returns `void`. Use `{ "error": "..." }` when the input must be refused. |
| `reimplements` | Optional. The uuid of an earlier case in this file that this one fixes |
| `comments` | Optional. A list of notes, up to 500 characters each |

### Long inputs

Write a long, regular input as a recipe, so a reader can see what the case tests. A recipe can stand for any value in `input`, or for part of one, and `content:build` expands it before anything else reads the case.

| Recipe | What it makes |
|---|---|
| `{ "$repeat": 1, "times": 3 }` | `[1, 1, 1]`. The repeated value can be a list or another recipe. |
| `{ "$repeat": "ab", "times": 3, "as": "text" }` | `"ababab"`, one longer text and not a list |
| `{ "$range": [1, 5] }` | `[1, 2, 3, 4, 5]`, with both ends included |
| `{ "$chain": 4 }` | `[[0, 1], [1, 2], [2, 3]]`, the links that join 4 numbers in a row |

A 60 by 60 grid of 1s is `{ "$repeat": { "$repeat": 1, "times": 60 }, "times": 60 }`.

- One recipe can make up to 100,000 values or letters.
- `expected` can't hold a recipe.
- The lock covers the expanded data, so a locked case can become a recipe when the data stays the same.
- Write irregular data out in full.

### Locked cases never change

`pnpm content:lock` writes each new case's hash to `cases.lock.json`. The hash covers `property`, `input`, and `expected`, so editing a `description` or `comments` is fine. Once a case is locked:

- Don't change what it tests. The check fails if you do.
- Don't remove it. The check fails if you do.
- To fix a wrong case, leave it in the file and add a new case with a new uuid and `reimplements` set to the old case's uuid.

Never edit `cases.lock.json` by hand.

### Reference solutions

Each coding exercise has a reference solution in `solutions/` for every language: `solution.ts`, `solution.py`, `Solution.java`, and `solution.c`. None of them can be empty. They stay in the repo for the code runner and are never sent to learners.

An exercise that only makes sense in some languages names them in `exercise.yaml`, for example `languages: [typescript, python]`. It then needs a solution for each listed language and none for the others, and learners are offered only those languages. The names are `typescript`, `python`, `java`, and `c`.

<details>
<summary>Reference solutions for both exercises</summary>

`content/dsa/chapters/prefix-sums/exercises/running-sum/solutions/solution.ts`

```ts
export function runningSum(nums: number[]): number[] {
  const sums: number[] = [];
  let total = 0;
  for (const num of nums) {
    total += num;
    sums.push(total);
  }
  return sums;
}
```

`content/dsa/chapters/prefix-sums/exercises/running-sum/solutions/solution.py`

```python
class Solution:
    def runningSum(self, nums: list[int]) -> list[int]:
        sums = []
        total = 0
        for num in nums:
            total += num
            sums.append(total)
        return sums
```

`content/dsa/chapters/prefix-sums/exercises/running-sum/solutions/Solution.java`

```java
class Solution {
    public int[] runningSum(int[] nums) {
        int[] sums = new int[nums.length];
        int total = 0;
        for (int i = 0; i < nums.length; i++) {
            total += nums[i];
            sums[i] = total;
        }
        return sums;
    }
}
```

`content/dsa/chapters/prefix-sums/exercises/running-sum/solutions/solution.c`

```c
#include <stdlib.h>

int* runningSum(int* nums, int numsSize, int* returnSize) {
    int* sums = malloc(sizeof(int) * (numsSize > 0 ? numsSize : 1));
    int total = 0;
    for (int i = 0; i < numsSize; i++) {
        total += nums[i];
        sums[i] = total;
    }
    *returnSize = numsSize;
    return sums;
}
```

`content/dsa/chapters/prefix-sums/exercises/range-sum/solutions/solution.ts`

```ts
export class RangeSum {
  private prefix: number[] = [0];

  constructor(nums: number[]) {
    for (const num of nums) {
      this.prefix.push(this.prefix[this.prefix.length - 1] + num);
    }
  }

  sumRange(left: number, right: number): number {
    return this.prefix[right + 1] - this.prefix[left];
  }
}
```

`content/dsa/chapters/prefix-sums/exercises/range-sum/solutions/solution.py`

```python
class RangeSum:
    def __init__(self, nums: list[int]):
        self.prefix = [0]
        for num in nums:
            self.prefix.append(self.prefix[-1] + num)

    def sumRange(self, left: int, right: int) -> int:
        return self.prefix[right + 1] - self.prefix[left]
```

`content/dsa/chapters/prefix-sums/exercises/range-sum/solutions/Solution.java`

```java
class RangeSum {
    private final int[] prefix;

    public RangeSum(int[] nums) {
        prefix = new int[nums.length + 1];
        for (int i = 0; i < nums.length; i++) {
            prefix[i + 1] = prefix[i] + nums[i];
        }
    }

    public int sumRange(int left, int right) {
        return prefix[right + 1] - prefix[left];
    }
}
```

`content/dsa/chapters/prefix-sums/exercises/range-sum/solutions/solution.c`

```c
#include <stdlib.h>

typedef struct {
    int* prefix;
} RangeSum;

RangeSum* rangeSumCreate(int* nums, int numsSize) {
    RangeSum* obj = malloc(sizeof(RangeSum));
    obj->prefix = malloc(sizeof(int) * (numsSize + 1));
    obj->prefix[0] = 0;
    for (int i = 0; i < numsSize; i++) {
        obj->prefix[i + 1] = obj->prefix[i] + nums[i];
    }
    return obj;
}

int rangeSumSumRange(RangeSum* obj, int left, int right) {
    return obj->prefix[right + 1] - obj->prefix[left];
}

void rangeSumFree(RangeSum* obj) {
    free(obj->prefix);
    free(obj);
}
```

</details>

## Design exercises

A design exercise has no signature, cases, lock file, or solutions. Instead it has `answer.md`, a model answer the learner sees after scoring themselves against the rubric.

`content/dsa/chapters/prefix-sums/exercises/view-counter/exercise.yaml`

```yaml
id: view-counter
kind: design
title: Page views between two days
difficulty: medium
skills:
  - answer-range-sums
sibling: step-tracker
rubric: design-review
```

`content/dsa/chapters/prefix-sums/exercises/view-counter/statement.md`

```markdown
# Page views between two days

A site records how many times a page is viewed each day. Design a way to answer "how many views between day a and day b?" quickly, many times a second.
```

`content/dsa/chapters/prefix-sums/exercises/view-counter/answer.md`

```markdown
# Model answer

## Running totals

Keep a running total of views for each day. A query is the total at day b minus the total the day before a, so it takes the same time for any range.

## The current day

Today's count still changes, so add it to the total when the day ends, and answer ranges that include today from the live count.

## Why not add up the days

Adding up the days in a range on every query needs no extra storage. It gets slower as the range grows, though, and this question comes in many times a second.
```

`content/dsa/chapters/prefix-sums/exercises/step-tracker/exercise.yaml`

```yaml
id: step-tracker
kind: design
title: Steps over any date range
difficulty: medium
skills:
  - answer-range-sums
sibling: view-counter
rubric: design-review
```

`content/dsa/chapters/prefix-sums/exercises/step-tracker/statement.md`

```markdown
# Steps over any date range

A fitness app stores each user's steps per day for years. Design how it shows the total steps for any range of dates the user picks.
```

`content/dsa/chapters/prefix-sums/exercises/step-tracker/answer.md`

```markdown
# Model answer

Store a running total of steps per user per day next to the daily count. Any range is then one subtraction, whether it covers a week or five years.

If a past day's steps are corrected, every running total after it changes, so recompute from that day on.
```

### Checklists

A design exercise can also have `checklist.yaml`, the points a good answer covers. They give scoring something specific to check. An exercise works the same without one, and is then only scored by the learner.

`content/dsa/chapters/prefix-sums/exercises/view-counter/checklist.yaml`

```yaml
- id: one-subtraction
  text: A range is answered by subtracting one running total from another.
  skill: answer-range-sums
  criterion: requirements
  answer: Running totals
- id: today-apart
  text: Today's views are counted apart until the day ends.
  skill: answer-range-sums
  criterion: requirements
  answer: The current day
- id: against-adding-up
  text: Adding up the days on every query is turned down, because it slows as the range grows.
  skill: answer-range-sums
  criterion: trade-offs
  answer: Why not add up the days
```

| Field | Rule |
|---|---|
| `id` | Unique in the exercise |
| `text` | One plain sentence on one line, up to 200 characters. It's text, not Markdown. |
| `skill` | One of the exercise's `skills` |
| `criterion` | A criterion in the exercise's rubric |
| `answer` | The heading of the part of `answer.md` that explains the point |

A part of the answer is a heading and everything under it, up to the next heading at the same level or above. Name it by the heading's words, exactly as written and with the same capitals, but without the `#` marks or any Markdown marks inside it. A heading written as ``## Reading `by index` `` is named `Reading by index`.

- The file is a list of 1 to 40 points. An empty file is refused, so delete the file to go without a checklist.
- Every skill the exercise lists needs at least one point.
- A point can't name a skill the exercise doesn't list, even one from the same chapter.
- A criterion can go without a point. Some criteria judge how an answer is given, such as how clearly, and no point can cover that.
- `answer` can't name the title on the answer's first line, which stands for the whole answer, or a heading the answer has twice.
- Only a design exercise can have a checklist, and the file must be named `checklist.yaml` exactly.

The checklist has a [version](#versions) of its own, apart from its exercise's. Adding, changing, or removing a point needs `pnpm content:lock`, so the checklist's version always says which points an answer was scored against. The exercise's version stays as it was, because it only covers what learners are sent.

The checklist isn't sent to learners. The build writes it into the bundle for the API, and the API takes it out of what it serves at `/v1/content`. Nothing that is sent shows which exercises have a checklist or when one changes. An exercise's hash and version leave the checklist out, and the hash and ETag of `/v1/content` are made from what is sent, not from the built file.

## Certifications

A track can list free certificates and badges from other providers that its skills prepare a learner for. The Skill map shows them under the track as "Take it further", and marks one ready once every skill it lists is Independent or Retained. The file is optional, and a track without one says it has nothing to suggest.

The provider below is made up.

`content/dsa/certifications.yaml`

```yaml
- id: range-queries-badge
  name: Range Queries Badge
  provider: Example Algorithms Academy
  link:
    url: https://www.example.com/badges/range-queries
    text: See the Example Algorithms Academy badge page
  skills:
    - build-prefix-sums
    - answer-range-sums
  time: A timed test of 45 minutes with 3 questions. Free.
  retakes: You can try again 14 days after your last attempt
  studyToo: Prefix sums over a grid, which the test also asks about
  sources:
    - url: https://www.example.com/badges/range-queries
      title: Range Queries Badge
    - url: https://www.example.com/help/retakes
      title: Retake rules
  checkedOn: 2026-12-23
```

| Field | Rule |
|---|---|
| `id` | Unique in the file |
| `name` | Text, up to 120 characters, with at least one letter or digit |
| `provider` | Who runs it, up to 80 characters, with at least one letter or digit. The page shows it after "Run by". |
| `link` | Where the learner goes: a `url`, and the link's `text` of up to 80 characters, with at least one letter or digit. The `url` starts with `https://` and has no user name, query string, or fragment. |
| `skills` | At least one skill from this track, each listed once |
| `time` | How long it takes and what it costs, up to 200 characters |
| `retakes` | Optional. The provider's rule for trying again, up to 200 characters |
| `oneAttempt` | Optional. `true` when the test can never be taken again. The page then says so before the link. It can't be used with `retakes`. |
| `studyToo` | Optional. What it covers that the track doesn't, up to 300 characters |
| `sources` | At least one, each with an `https://` `url` and a `title`. List every page the entry's details came from. |
| `checkedOn` | The day the link and every source were last read, as YYYY-MM-DD, and not after today |

- List only what's free, and say so in `time`.
- Write down only what the provider's own pages say. Leave an optional field out when they give nothing for it, and the page leaves that row out.
- The link goes straight to the provider's page. A query string or a fragment is refused, since that's where tracking and referral codes go, so use the page's plain address. A semicolon, an equals sign, or an ampersand in the path is refused for the same reason.
- Write the `url` the way a browser reads it, with the host in lowercase ASCII letters. The host is a name with a dot in it, not an IP address or `localhost`. When the build refuses an address for how it's written, it prints the form to use.
- `name`, `provider`, and the link's `text` can't hold zero width or text direction characters.
- The file must be named `certifications.yaml`. One that ends in `.yml` isn't read, and the build says so.
- Don't promise a job or a result, and don't suggest the provider has any tie to the app.
- Every field is plain text, not Markdown.

An entry is due for a recheck 6 calendar months after `checkedOn`, the same as a [fact](#stack-decisions-facts). From that day it's hidden from learners until it's checked again, and it stays in the bundle so that a rebuild isn't needed to hide it. Certifications have no versions.

## Versions

Every chapter, card, exercise, checklist, and rubric has a version, so a practice session is scored against exactly what the learner saw. `pnpm content:lock` writes them to the track's `versions.json`, which maps each item to the list of hashes it has had. The version number is the length of that list.

| Item | Its version changes when you edit |
|---|---|
| Chapter | `chapter.yaml` or `explanation.md` |
| Card | That card in `cards.yaml` |
| Exercise | Any of its files except `solutions/` and `checklist.yaml` |
| Checklist | Its `checklist.yaml` |
| Rubric | Its file |

After an edit, the check fails until you run `pnpm content:lock`, which adds one version to each changed item and leaves the rest alone. It won't record versions while the track has other problems. Never edit `versions.json` by hand.

The lock also records the chapter each card is in, because learners' recall progress is stored per chapter. A card can't move to another chapter after it's locked. To move one, give it a new id in its new chapter.

## Sample track

`content/sample/` is a small track for running the app and its tests without any lessons. `pnpm content:build` always checks it, but leaves it out of the bundle when there's another track, so learners only see it when it's all there is.

The build also writes the sample track on its own to `packages/content/dist/sample.json`. With `LESSONS_FOR=approved` in `.env`, an account the owner hasn't approved gets that file, and approved accounts get the lessons. See [decision 0010](architecture/decisions/0010-lessons-for-approved-accounts.md).

## Private tracks

A track whose folder starts with `private-`, like `content/private-notes/`, is ignored by git. It follows every rule above and loads in the app like any other track, but only on the machine that has it. Use one for material that mustn't be public. CI never sees private tracks, so the content check there passes without them.

## Tracks in another folder

To keep tracks outside this repo, set `LESSONS_DIR` in `.env` to the folder that holds them:

```text
LESSONS_DIR=../my-lessons
```

With that, a track's file is at `../my-lessons/dsa/track.yaml`. Every [command](#commands) then reads the tracks in that folder, and only the private tracks and the sample from `content/`.

- A relative path starts at the repo root.
- Use forward slashes on Windows too, and put quotes around a path with a `#` in it.
- The commands stop if `LESSONS_DIR` is blank, isn't a folder, has no track with chapters, or is inside this repo. They also stop if a track is in both places.
- Tests don't read `.env`. To include those tracks in `pnpm test`, set `LESSONS_DIR` in the shell.

## Decision briefs

A design exercise with a `brief` asks for a decision record in place of free text. The learner compares up to three options against the brief's access patterns in a table, then writes the decision, its consequences, and what would make them revisit it. They score the record against the exercise's rubric like any other design exercise.

The brief is a block in `exercise.yaml`:

```text
brief:
  team: 2 volunteers, both know spreadsheets
  load: 300 loans a week, 5 at once on Saturdays
  latency: A loan saves in under 2 seconds
  budget: $40 a month
  data: Names and phone numbers of borrowers
  patterns:
    - id: lend-a-tool
      text: Lend a tool to a member
    - id: overdue-list
      text: List the tools that are overdue
  facts:
    - github-readme-limit
```

| Field | Rule |
|---|---|
| `team`, `load`, `latency`, `budget`, `data` | Text, up to 160 characters each. `data` says what the data is and any compliance need |
| `patterns` | 2 to 6 access patterns, each with an `id` that's unique in the brief and a `text` of up to 120 characters. They become the first rows of the learner's table |
| `facts` | 1 to 12 ids of facts in the exercise's track, each listed once |

The page shows the day the brief's oldest fact was checked, with a link to every fact's sources. From the day any of its facts is due for a recheck, the exercise is paused: it can't be started until that fact is checked again. Records already written are kept.

Never name a right product in a brief or its `answer.md`. The rubric marks the reasoning, and the only pick that fails by itself is one that can't serve an access pattern the brief states. List that criterion under `requires`.

## Stack decisions facts

The Stack decisions track holds dated facts about tools and services. Each fact file has one category from `categories.yaml`.

`content/stack-decisions/categories.yaml`

```yaml
- id: code-hosting
  name: Code hosting
```

`content/stack-decisions/facts/code-hosting.yaml`

```yaml
category: code-hosting
facts:
  - id: github-readme-limit
    claim: GitHub cuts off a README's content after 500 KiB when it's viewed on the site.
    examples:
      - product: GitHub
    sources:
      - url: https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-readmes
        title: About the repository README file
    checkedOn: 2026-11-18
```

| Field | Rule |
|---|---|
| `id` | Unique in the track |
| `claim` | Text, up to 1,000 characters |
| `examples` | Optional. Products, each with a `product` and an optional `version` |
| `sources` | At least one, each with an `https://` `url` and a `title` |
| `checkedOn` | The day every source was last read, as YYYY-MM-DD, and not after today |

A category has an `id` and a `name` of up to 80 characters, and can't be listed twice. A fact is due for a recheck 6 calendar months after `checkedOn`, and it's hidden from learners from that day until it's checked again.

A track's facts go into the bundle with their category, so the apps can show a brief's sources and pause it on the right day.

## Commands

Run these from the repo root.

```powershell
pnpm content:lock
```

Records hashes for new cases and versions for new or changed items, in every track.

```powershell
pnpm content:build
```

Checks every track and writes the bundle to `packages/content/dist/bundle.json`, which isn't committed. If anything is wrong, it prints each problem as `file:line`, writes nothing, and fails. CI runs it on every pull request. The API serves the bundle at `/v1/content` to signed-in users, without the [checklists](#checklists), and won't start without it.

```powershell
pnpm content:recheck
```

Lists the facts and certifications in every track that are due for a recheck, or will be within 30 days, after a line saying how many of each it read and in how many tracks. It fails when it finds no tracks. Add `--strict` to fail on an overdue fact or certification too.
