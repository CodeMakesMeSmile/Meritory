// Runs inside the sandbox next to solution.ts, signature.json, and cases.json
// It only reports what came back. The runner judges it, since nothing here knows the answers.
import { appendFileSync, readFileSync } from "node:fs";

class ListNode {
  val: number;
  next: ListNode | null;
  constructor(val = 0, next: ListNode | null = null) {
    this.val = val;
    this.next = next;
  }
}

class TreeNode {
  val: number;
  left: TreeNode | null;
  right: TreeNode | null;
  constructor(
    val = 0,
    left: TreeNode | null = null,
    right: TreeNode | null = null,
  ) {
    this.val = val;
    this.left = left;
    this.right = right;
  }
}

// Solutions use them without importing, as on LeetCode
Object.assign(globalThis, { ListNode, TreeNode });

type Callable = (...args: unknown[]) => unknown;
type Param = { name: string; type: string; hidden?: boolean };
type Signature = {
  function?: string;
  class?: string;
  params: Param[];
  returns?: string;
  checks?: string;
  anyOrder?: boolean;
  methods?: { name: string; params: Param[]; returns: string }[];
};
type Case = { name: string; input: Record<string, unknown> };
type Line = Record<string, unknown>;

const RESULTS = "results.jsonl";
const MAX_NODES = 100000;

function record(line: object) {
  appendFileSync(RESULTS, `${JSON.stringify(line)}\n`);
}

function toList(values: number[]): ListNode | null {
  const head = new ListNode();
  let tail = head;
  for (const value of values) {
    tail.next = new ListNode(value);
    tail = tail.next;
  }
  return head.next;
}

function toTree(values: (number | null)[]): TreeNode | null {
  if (values.length === 0 || values[0] === null) return null;
  const root = new TreeNode(values[0]);
  const queue = [root];
  let at = 1;
  for (let i = 0; i < queue.length && at < values.length; i++) {
    const node = queue[i] as TreeNode;
    for (const side of ["left", "right"] as const) {
      const value = values[at++];
      if (value !== null && value !== undefined) {
        node[side] = new TreeNode(value);
        queue.push(node[side]);
      }
    }
  }
  return root;
}

function fromList(head: unknown): number[] {
  const values: number[] = [];
  let node = head as ListNode | null;
  while (node && values.length < MAX_NODES) {
    values.push(node.val);
    node = node.next;
  }
  return values;
}

function fromTree(root: unknown): (number | null)[] {
  const values: (number | null)[] = [];
  const queue = [root as TreeNode | null];
  for (let i = 0; i < queue.length && values.length < MAX_NODES; i++) {
    const node = queue[i] ?? null;
    values.push(node ? node.val : null);
    if (node) queue.push(node.left, node.right);
  }
  while (values.length > 0 && values[values.length - 1] === null) values.pop();
  return values;
}

/** Turns a JSON value into what the solution takes */
function build(type: string, value: unknown): unknown {
  if (type.endsWith("[]") && Array.isArray(value)) {
    const inner = type.slice(0, -2);
    if (inner.startsWith("ListNode") || inner.startsWith("TreeNode")) {
      return value.map((item) => build(inner, item));
    }
  }
  if (type === "ListNode") return toList(value as number[]);
  if (type === "TreeNode") return toTree(value as (number | null)[]);
  return structuredClone(value);
}

/** Turns what the solution returned back into JSON */
function back(type: string, value: unknown): unknown {
  if (type === "ListNode") return fromList(value);
  if (type === "TreeNode") return fromTree(value);
  if (type.endsWith("[]") && Array.isArray(value)) {
    const inner = type.slice(0, -2);
    return value.map((item) => back(inner, item));
  }
  return value;
}

function show(value: unknown): string {
  try {
    const text = JSON.stringify(value, named);
    if (text !== undefined) return text.replace(MARKED, "$1");
  } catch {
    // Falls through to the plain name below
  }
  try {
    return String(value);
  } catch {
    return "a value that can't be shown";
  }
}

// JSON turns these into null, which would pass a case that expects null
function exact(this: unknown, key: string, value: unknown): unknown {
  const number = value instanceof Number ? value.valueOf() : value;
  const empty =
    value === undefined ||
    typeof value === "function" ||
    typeof value === "symbol";
  // An invalid date, or anything else whose own JSON form is null
  const madeNull =
    value === null && (this as Record<string, unknown>)[key] !== null;
  const lost =
    (typeof number === "number" && !Number.isFinite(number)) ||
    (empty && Array.isArray(this)) ||
    madeNull;
  if (lost) throw new TypeError("JSON can't carry this value");
  return value;
}

// Shown by name, where JSON would print null
function named(this: unknown, key: string, value: unknown): unknown {
  const number = value instanceof Number ? value.valueOf() : value;
  if (typeof number === "number" && !Number.isFinite(number)) {
    return `${MARK}${number}${MARK}`;
  }
  const original = (this as Record<string, unknown>)[key];
  if (value === null && original !== null) {
    const name = original instanceof Date ? "Invalid Date" : typeof original;
    return `${MARK}${name}${MARK}`;
  }
  const empty =
    value === undefined ||
    typeof value === "function" ||
    typeof value === "symbol";
  return empty && Array.isArray(this)
    ? `${MARK}${value === undefined ? "undefined" : typeof value}${MARK}`
    : value;
}

// Wraps a name, so its quotes can come off after JSON adds them
const MARK = "\u0000";
const MARKED =
  /"\\u0000(NaN|-?Infinity|Invalid Date|undefined|function|symbol|object)\\u0000"/g;

/** Adds what came back, or how it looks when JSON can't carry it */
function carry(line: Line, value: unknown): Line {
  try {
    if (JSON.stringify(value, exact) !== undefined) {
      return { ...line, actual: value };
    }
  } catch {
    // Falls through to how it looks
  }
  return { ...line, shown: show(value) };
}

function describe(error: unknown): string {
  return error instanceof Error
    ? `${error.name}: ${error.message}`
    : `Threw ${show(error)}`;
}

/**
 * Waits for an async answer. A timer keeps the process alive meanwhile, so a
 * promise that never settles ends at the time limit like a loop that never ends.
 */
async function settled(value: unknown): Promise<unknown> {
  const then = (value as { then?: unknown } | null)?.then;
  if (typeof then !== "function") return value;
  const alive = setInterval(() => {}, 1000);
  try {
    return await value;
  } finally {
    clearInterval(alive);
  }
}

/** Calls a function and reports what it returned, or what it changed */
async function runFunction(
  fn: Callable,
  signature: Signature,
  test: Case,
): Promise<Line> {
  const args = new Map<string, unknown>();
  for (const param of signature.params) {
    args.set(param.name, build(param.type, test.input[param.name]));
  }
  // A hidden int marks where a list's tail links back to, -1 for no cycle
  const hidden = signature.params.find((p) => p.hidden);
  const list = signature.params.find((p) => p.type === "ListNode" && !p.hidden);
  if (hidden && list) {
    const at = test.input[hidden.name] as number;
    let node = args.get(list.name) as ListNode | null;
    let target: ListNode | null = null;
    for (let i = 0; node; i++) {
      if (i === at) target = node;
      if (!node.next) {
        node.next = target;
        break;
      }
      node = node.next;
    }
  }
  const passed = signature.params.filter((p) => !p.hidden);
  let value: unknown;
  try {
    value = await settled(fn(...passed.map((p) => args.get(p.name))));
  } catch (error) {
    return { status: "threw", message: describe(error) };
  }
  const checked = signature.checks
    ? signature.params.find((p) => p.name === signature.checks)
    : undefined;
  const type = checked ? checked.type : (signature.returns as string);
  return carry(
    { status: "done" },
    back(type, checked ? args.get(checked.name) : value),
  );
}

/** Makes the object, then makes each call in order, reporting each value */
async function runClass(
  Made: new (...args: unknown[]) => object,
  signature: Signature,
  test: Case,
  note: (line: Line) => void,
): Promise<Line> {
  const calls = test.input.calls as string[];
  const argLists = test.input.args as unknown[][];
  let object: Record<string, Callable> | null = null;
  for (let i = 0; i < calls.length; i++) {
    const name = calls[i] as string;
    const method =
      i === 0 ? null : signature.methods?.find((m) => m.name === name);
    const params = i === 0 ? signature.params : (method?.params ?? []);
    const args = (argLists[i] ?? []).map((arg, at) =>
      build(params[at]?.type ?? "", arg),
    );
    let value: unknown;
    try {
      if (i === 0) {
        object = new Made(...args) as Record<string, Callable>;
        note({ status: "call", actual: null });
        continue;
      }
      const fn = object?.[name];
      if (typeof fn !== "function") {
        return {
          status: "error",
          message: `${signature.class} has no method ${name}`,
        };
      }
      value = await settled(fn.apply(object, args));
    } catch (error) {
      return {
        status: "threw",
        message: `Call ${i + 1}, ${name}: ${describe(error)}`,
      };
    }
    const returns = method?.returns ?? "void";
    note(
      carry(
        { status: "call" },
        returns === "void" ? null : back(returns, value),
      ),
    );
  }
  return { status: "done" };
}

const signature = JSON.parse(
  readFileSync("signature.json", "utf8"),
) as Signature;
const cases = JSON.parse(readFileSync("cases.json", "utf8")) as Case[];
// A variable path keeps the type checker from looking for the learner's file
const solutionPath = "./solution.ts";
let solution: Record<string, unknown> = {};
try {
  solution = (await import(solutionPath)) as Record<string, unknown>;
} catch (error) {
  const line = /solution\.ts:(\d+)/.exec(
    error instanceof Error ? (error.stack ?? "") : "",
  );
  record({
    status: "broken",
    message: `${describe(error)}${line ? ` (line ${line[1]})` : ""}`,
  });
  process.exit(0);
}
const name = signature.class ?? signature.function ?? "";
const target = solution[name];

for (const test of cases) {
  record({ name: test.name, status: "started" });
  if (typeof target !== "function") {
    record({
      name: test.name,
      status: "error",
      message: `solution.ts doesn't export ${signature.class ? "a class" : "a function"} named ${name}`,
    });
    continue;
  }
  const result = signature.class
    ? await runClass(
        target as new (
          ...args: unknown[]
        ) => object,
        signature,
        test,
        (line) => record({ name: test.name, ...line }),
      )
    : await runFunction(target as Callable, signature, test);
  record({ name: test.name, ...result });
}
// A timer left running in the solution would hold the box until the time limit
process.exit(0);
