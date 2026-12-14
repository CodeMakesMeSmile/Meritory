/**
 * Runs one small exercise for each kind of input and answer a signature allows,
 * so the harnesses are covered without any lessons
 */
import { describe, expect, it } from "vitest";
import type { Param } from "./judge.ts";
import { LANGUAGES, type Language, type RunRequest, runCode } from "./run.ts";
import { directSandbox } from "./sandbox.ts";

interface Small {
  kind: string;
  params: Param[];
  returns: string;
  checks?: string;
  anyOrder?: boolean;
  input: Record<string, unknown>;
  expected: unknown;
  /** A near miss the same answer must fail */
  wrong: unknown;
  code: Record<Language, string>;
}

const param = (name: string, type: string): Param => ({ name, type });

/** A `solve` method around one body, as learners write it */
const py = (args: string, ...body: string[]) =>
  `class Solution:\n    def solve(self, ${args}):\n${body.map((line) => `        ${line}\n`).join("")}`;

const SMALL: Small[] = [
  {
    kind: "int[][]",
    params: [param("rows", "int[][]")],
    returns: "int[]",
    input: { rows: [[1, 2], [], [-5]] },
    expected: [3, 0, -5],
    wrong: [3, 0, 5],
    code: {
      typescript:
        "export const solve = (rows: number[][]) => rows.map((row) => row.reduce((a, b) => a + b, 0));",
      python: py("rows", "return [sum(row) for row in rows]"),
    },
  },
  {
    kind: "long",
    params: [param("n", "long")],
    returns: "long",
    input: { n: Number.MAX_SAFE_INTEGER - 1 },
    expected: Number.MAX_SAFE_INTEGER,
    wrong: Number.MAX_SAFE_INTEGER - 1,
    code: {
      typescript: "export const solve = (n: number) => n + 1;",
      python: py("n", "return n + 1"),
    },
  },
  {
    kind: "double, within the tolerance",
    params: [param("n", "double")],
    returns: "double",
    input: { n: 1 },
    expected: 0.333333,
    wrong: 0.3334,
    code: {
      typescript: "export const solve = (n: number) => n / 3;",
      python: py("n", "return n / 3"),
    },
  },
  {
    kind: "double[] with whole values",
    params: [param("values", "double[]")],
    returns: "double[]",
    input: { values: [4, 1] },
    expected: [2, 0.5],
    wrong: [2, 0.6],
    code: {
      typescript:
        "export const solve = (values: number[]) => values.map((value) => value / 2);",
      python: py("values", "return [value / 2 for value in values]"),
    },
  },
  {
    kind: "boolean",
    params: [param("a", "boolean"), param("b", "boolean")],
    returns: "boolean",
    input: { a: true, b: false },
    expected: false,
    wrong: true,
    code: {
      typescript: "export const solve = (a: boolean, b: boolean) => a && b;",
      python: py("a, b", "return a and b"),
    },
  },
  {
    kind: "char",
    params: [param("letter", "char")],
    returns: "char",
    input: { letter: "a" },
    expected: "b",
    wrong: "a",
    code: {
      typescript:
        "export const solve = (letter: string) => String.fromCharCode(letter.charCodeAt(0) + 1);",
      python: py("letter", "return chr(ord(letter) + 1)"),
    },
  },
  {
    kind: "string and char[]",
    params: [param("word", "string")],
    returns: "char[]",
    input: { word: 'a"\\' },
    expected: ["a", '"', "\\"],
    wrong: ["a", '"'],
    code: {
      typescript: "export const solve = (word: string) => [...word];",
      python: py("word", "return list(word)"),
    },
  },
  {
    kind: "string[][], past ASCII",
    params: [param("words", "string[][]")],
    returns: "string[][]",
    input: { words: [["café", "日本"], []] },
    expected: [["日本", "café"], []],
    wrong: [["café", "日本"], []],
    code: {
      typescript:
        "export const solve = (words: string[][]) => words.map((row) => [...row].reverse());",
      python: py("words", "return [row[::-1] for row in words]"),
    },
  },
  {
    kind: "ListNode",
    params: [param("head", "ListNode")],
    returns: "ListNode",
    input: { head: [4, 5, 6] },
    expected: [4, 5, 6, 0],
    wrong: [4, 5, 6],
    code: {
      typescript: [
        "export function solve(head: ListNode): ListNode {",
        "  let node = head;",
        "  while (node.next) node = node.next;",
        "  node.next = new ListNode();",
        "  return head;",
        "}",
      ].join("\n"),
      python: py(
        "head",
        "node = head",
        "while node.next:",
        "    node = node.next",
        "node.next = ListNode()",
        "return head",
      ),
    },
  },
  {
    kind: "ListNode[], with an empty list",
    params: [param("heads", "ListNode[]")],
    returns: "ListNode[]",
    input: { heads: [[1, 2], [], [3]] },
    expected: [[2], [], []],
    wrong: [[2], []],
    code: {
      typescript:
        "export const solve = (heads: (ListNode | null)[]) => heads.map((head) => head?.next ?? null);",
      python: py(
        "heads",
        "return [head.next if head else None for head in heads]",
      ),
    },
  },
  {
    kind: "TreeNode, with missing children",
    params: [param("root", "TreeNode")],
    returns: "TreeNode",
    input: { root: [1, null, 2, 3] },
    expected: [1, 9, 2, null, null, 3],
    wrong: [1, 9, 2, 3],
    code: {
      typescript:
        "export function solve(root: TreeNode): TreeNode { root.left = new TreeNode(9); return root; }",
      python: py("root", "root.left = TreeNode(9)", "return root"),
    },
  },
  {
    kind: "a list changed in place",
    params: [param("values", "int[]"), param("to", "int")],
    returns: "void",
    checks: "values",
    input: { values: [1, 2, 3], to: 7 },
    expected: [7, 2, 3],
    wrong: [1, 2, 3],
    code: {
      typescript:
        "export function solve(values: number[], to: number): void { values[0] = to; }",
      python: py("values, to", "values[0] = to"),
    },
  },
  {
    kind: "an answer in any order",
    params: [param("values", "int[]")],
    returns: "int[]",
    anyOrder: true,
    input: { values: [1, 10, 2, 2] },
    expected: [2, 10, 1, 2],
    // The same values, but not the same number of each
    wrong: [2, 10, 1, 1],
    code: {
      typescript: "export const solve = (values: number[]) => values;",
      python: py("values", "return values"),
    },
  },
  {
    kind: "an empty answer from nothing",
    params: [param("head", "ListNode")],
    returns: "ListNode",
    input: { head: [] },
    expected: [],
    wrong: [0],
    code: {
      typescript: "export const solve = (head: ListNode | null) => head;",
      python: py("head", "return head"),
    },
  },
];

const sandbox = directSandbox();

/** Runs an answer on cases given as pairs of input and expected value */
const run = (
  language: Language,
  code: string,
  signature: Record<string, unknown>,
  cases: [Record<string, unknown>, unknown][],
) => {
  const request: RunRequest = {
    language,
    code,
    signature,
    cases: cases.map(([input, expected], i) => ({
      uuid: String(i),
      description: `case ${i + 1}`,
      input,
      expected,
    })),
  };
  return runCode(request, sandbox);
};

describe.each(LANGUAGES)("%s inputs and answers", (language) => {
  it.each(SMALL)("handles $kind", async (small) => {
    const { kind, input, expected, wrong, code, ...rest } = small;
    const result = await run(
      language,
      code[language],
      { function: "solve", ...rest },
      [
        [input, expected],
        [input, wrong],
      ],
    );
    expect(result.tests[0]).toEqual({ name: "case 1", status: "pass" });
    expect(result.tests[1]).toMatchObject({ name: "case 2", status: "fail" });
  });

  it("links a list into a loop from a hidden input, without passing it", async () => {
    const code = {
      typescript: [
        "export function solve(...given: ListNode[]): boolean {",
        '  if (given.length !== 1) throw new Error("passed the hidden input");',
        "  let node: ListNode | null = given[0];",
        "  for (let i = 0; i < 10 && node; i++) node = node.next;",
        "  return node !== null;",
        "}",
      ].join("\n"),
      python: py(
        "*given",
        "if len(given) != 1:",
        "    raise ValueError('passed the hidden input')",
        "node = given[0]",
        "for _ in range(10):",
        "    node = node.next if node else None",
        "return node is not None",
      ),
    };
    const signature = {
      function: "solve",
      params: [
        param("head", "ListNode"),
        { ...param("at", "int"), hidden: true },
      ],
      returns: "boolean",
    };
    const result = await run(language, code[language], signature, [
      [{ head: [1, 2, 3], at: 1 }, true],
      [{ head: [1, 2, 3], at: -1 }, false],
    ]);
    expect(result.tests.map((t) => t.status)).toEqual(["pass", "pass"]);
  });

  it("passes a case that should be refused when the code throws", async () => {
    const code = {
      typescript:
        'export function solve(n: number): number { if (n < 0) throw new RangeError("too low"); return n; }',
      python: py(
        "n",
        "if n < 0:",
        "    raise ValueError('too low')",
        "return n",
      ),
    };
    const signature = {
      function: "solve",
      params: [param("n", "int")],
      returns: "int",
    };
    const result = await run(language, code[language], signature, [
      [{ n: -1 }, { error: "too low" }],
      [{ n: 1 }, { error: "too low" }],
    ]);
    expect(result.tests.map((t) => t.status)).toEqual(["pass", "fail"]);
  });

  describe("classes", () => {
    const shelf = {
      class: "Shelf",
      params: [param("size", "int")],
      methods: [
        { name: "put", params: [param("item", "string")], returns: "void" },
        { name: "items", params: [], returns: "string[]" },
        { name: "room", params: [], returns: "int" },
      ],
    };
    const code = {
      typescript: [
        "export class Shelf {",
        "  size: number;",
        "  kept: string[] = [];",
        "  constructor(size: number) { this.size = size; }",
        '  put(item: string) { if (this.room() === 0) throw new Error("full"); this.kept.push(item); }',
        "  items() { return this.kept; }",
        "  room() { return this.size - this.kept.length; }",
        "}",
      ].join("\n"),
      python: [
        "class Shelf:",
        "    def __init__(self, size):",
        "        self.size = size",
        "        self.kept = []",
        "    def put(self, item):",
        "        if self.room() == 0:",
        "            raise ValueError('full')",
        "        self.kept.append(item)",
        "    def items(self):",
        "        return self.kept",
        "    def room(self):",
        "        return self.size - len(self.kept)",
      ].join("\n"),
    };

    it("makes one object for each case and checks every call", async () => {
      const input = {
        calls: ["Shelf", "put", "room", "put", "items"],
        args: [[2], ["jar"], [], ["tin"], []],
      };
      const result = await run(language, code[language], shelf, [
        [input, [null, null, 1, null, ["jar", "tin"]]],
        [input, [null, null, 1, null, ["tin", "jar"]]],
        [input, [null, null, 0, null, ["jar", "tin"]]],
      ]);
      expect(result.tests).toEqual([
        { name: "case 1", status: "pass" },
        {
          name: "case 2",
          status: "fail",
          message:
            'Call 5, items: expected ["tin","jar"] but got ["jar","tin"]',
        },
        {
          name: "case 3",
          status: "fail",
          message: "Call 3, room: expected 0 but got 1",
        },
      ]);
    });

    it("names the call that threw, and a method that's missing", async () => {
      const result = await run(
        language,
        code[language],
        {
          ...shelf,
          methods: [
            ...shelf.methods,
            { name: "clear", params: [], returns: "void" },
          ],
        },
        [
          [{ calls: ["Shelf", "put"], args: [[0], ["jar"]] }, [null, null]],
          [{ calls: ["Shelf", "clear"], args: [[1], []] }, [null, null]],
        ],
      );
      expect(result.tests[0]?.status).toBe("error");
      expect(result.tests[0]?.message).toMatch(/^Call 2, put: \w*Error: full$/);
      expect(result.tests[1]).toEqual({
        name: "case 2",
        status: "error",
        message: "Shelf has no method clear",
      });
    });
  });
});
