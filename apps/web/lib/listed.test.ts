import { expect, it } from "vitest";
import { listed } from "./listed";

it("joins names the way a sentence would", () => {
  expect(listed([])).toBe("");
  expect(listed(["A"])).toBe("A");
  expect(listed(["A", "B"])).toBe("A and B");
  expect(listed(["A", "B", "C"])).toBe("A, B, and C");
});
