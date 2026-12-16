import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../", import.meta.url));
const hooks = fileURLToPath(new URL(".", import.meta.url)).replaceAll(
  "\\",
  "/",
);

describe("content/", () => {
  it("holds only the sample track", () => {
    const files = execFileSync("git", ["ls-files", "-z", "content"], {
      cwd: repo,
      encoding: "utf8",
    })
      .split("\0")
      .filter((file) => file !== "");
    expect(files).toContain("content/sample/track.yaml");
    expect(
      files.filter((file) => !/^content\/(README\.md|sample\/.+)$/.test(file)),
    ).toEqual([]);
  });
});

// Pushes through real git, which runs the hook with its own sh on every system
describe("pre-push", () => {
  let root: string;
  let env: NodeJS.ProcessEnv;

  const work = () => path.join(root, "work");
  const git = (...args: string[]) =>
    spawnSync("git", args, { cwd: work(), env, encoding: "utf8" });
  const push = (...args: string[]) => git("push", "--quiet", "origin", ...args);
  const remoteHas = (ref: string) =>
    spawnSync(
      "git",
      [
        "--git-dir",
        path.join(root, "remote.git"),
        "rev-parse",
        "--verify",
        "--quiet",
        ref,
      ],
      { env },
    ).status === 0;

  function commit(file: string) {
    mkdirSync(path.dirname(path.join(work(), file)), { recursive: true });
    writeFileSync(path.join(work(), file), `${file}\n`);
    expect(git("add", file).status).toBe(0);
    expect(git("commit", "--quiet", "--message", file).status).toBe(0);
  }

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), "pre-push-"));
    const config = path.join(root, "gitconfig");
    writeFileSync(config, "");
    env = {
      ...process.env,
      GIT_CONFIG_GLOBAL: config,
      GIT_CONFIG_NOSYSTEM: "1",
    };
    execFileSync("git", ["init", "--quiet", "--bare", "remote.git"], {
      cwd: root,
      env,
    });
    execFileSync(
      "git",
      ["init", "--quiet", "--initial-branch", "main", "work"],
      { cwd: root, env },
    );
    for (const [key, value] of [
      ["user.name", "Test"],
      ["user.email", "test@example.com"],
      ["commit.gpgsign", "false"],
      ["core.hooksPath", hooks],
    ]) {
      expect(git("config", key, value).status).toBe(0);
    }
    expect(git("remote", "add", "origin", "../remote.git").status).toBe(0);
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("pushes the sample track and every other folder", () => {
    commit("content/README.md");
    commit("content/sample/track.yaml");
    commit("docs/content/notes.md");
    commit("contents/notes.md");
    expect(push("main").status).toBe(0);
    expect(remoteHas("main")).toBe(true);
  });

  it("refuses another track, and pushes nothing", () => {
    commit("content/sample/track.yaml");
    commit("content/dsa/track.yaml");
    const result = push("main");
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("content/dsa/track.yaml");
    expect(result.stderr).not.toContain("content/sample/track.yaml");
    expect(remoteHas("main")).toBe(false);
  });

  it("refuses a file at the top of content/", () => {
    commit("content/notes.md");
    expect(push("main").stderr).toContain("content/notes.md");
    expect(remoteHas("main")).toBe(false);
  });

  it("refuses a track that a later commit removes", () => {
    commit("content/dsa/track.yaml");
    expect(git("rm", "--quiet", "content/dsa/track.yaml").status).toBe(0);
    expect(git("commit", "--quiet", "--message", "remove").status).toBe(0);
    expect(push("main").status).not.toBe(0);
    expect(remoteHas("main")).toBe(false);
  });

  it("refuses the whole push when one branch has a track", () => {
    commit("content/sample/track.yaml");
    expect(git("switch", "--quiet", "--create", "topic").status).toBe(0);
    commit("content/dsa/track.yaml");
    expect(push("main", "topic").status).not.toBe(0);
    expect(remoteHas("main")).toBe(false);
    expect(remoteHas("topic")).toBe(false);
  });

  it("deletes a branch", () => {
    commit("content/sample/track.yaml");
    expect(push("main", "main:topic").status).toBe(0);
    expect(push("--delete", "topic").status).toBe(0);
    expect(remoteHas("topic")).toBe(false);
  });

  it("refuses a track added in a merge", () => {
    commit("content/sample/track.yaml");
    expect(git("switch", "--quiet", "--create", "side").status).toBe(0);
    commit("docs/side.md");
    expect(git("switch", "--quiet", "main").status).toBe(0);
    commit("docs/main.md");
    expect(
      git("merge", "--quiet", "--no-ff", "--no-commit", "side").status,
    ).toBe(0);
    commit("content/dsa/track.yaml");
    expect(push("main").stderr).toContain("content/dsa/track.yaml");
    expect(remoteHas("main")).toBe(false);
  });

  it("checks only the commits the remote doesn't have", () => {
    commit("content/dsa/track.yaml");
    expect(push("--no-verify", "main").status).toBe(0);
    commit("content/sample/track.yaml");
    expect(push("main").status).toBe(0);
    expect(git("rm", "--quiet", "content/dsa/track.yaml").status).toBe(0);
    expect(git("commit", "--quiet", "--message", "remove").status).toBe(0);
    expect(push("main").status).toBe(0);
  });
});
