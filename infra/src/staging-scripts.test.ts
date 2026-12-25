import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// These run the real scripts in a temporary folder, with real git. Docker, curl,
// and systemctl are stand-ins that write down their calls. Only Linux runs them,
// since the server does, and Git for Windows has a dash too.
const onLinux =
  process.platform === "linux" &&
  spawnSync("dash", ["-c", "true"]).status === 0;

let root: string;
let server: string;
let remote: string;

const at = (...parts: string[]) => path.join(root, ...parts);
const onServer = (...parts: string[]) => path.join(server, ...parts);
const read = (file: string) => readFileSync(file, "utf8");
const git = (...args: string[]) =>
  execFileSync("git", args, { encoding: "utf8" }).trim();

function stub(name: string, body: string) {
  writeFileSync(at("bin", name), `#!/bin/sh\n${body}`);
  chmodSync(at("bin", name), 0o755);
}

/** Runs a script with the server's paths moved into the temporary folder */
function run(name: string) {
  writeFileSync(at("calls"), "");
  const script = read(path.join(import.meta.dirname, "..", "staging", name))
    .replaceAll("/opt/meritory", server)
    .replaceAll("/etc/systemd/system", at("systemd"))
    .replaceAll("/etc/systemd/journald.conf.d", at("journald"));
  const { status, stdout, stderr } = spawnSync("dash", ["-s"], {
    input: script,
    encoding: "utf8",
    env: { PATH: `${at("bin")}:${process.env.PATH}` },
  });
  return { status, output: stdout + stderr, calls: read(at("calls")) };
}

/** Puts a new bundle on the remote's bundle branch, and returns its id */
function publish(text: string): string {
  writeFileSync(at("bundle.json"), text);
  const inRemote = ["-C", remote];
  const id = git(...inRemote, "hash-object", "-w", at("bundle.json"));
  const tree = execFileSync("git", [...inRemote, "mktree"], {
    input: `100644 blob ${id}\tbundle.json\n`,
    encoding: "utf8",
  }).trim();
  const author = ["-c", "user.name=Test", "-c", "user.email=test@example.test"];
  const commit = git(
    ...inRemote,
    ...author,
    "commit-tree",
    tree,
    "-m",
    "Publish",
  );
  git(...inRemote, "update-ref", "refs/heads/bundle", commit);
  return id;
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "meritory-staging-"));
  server = at("server");
  remote = at("remote.git");
  for (const dir of ["bin", "systemd"]) mkdirSync(at(dir));
  stub("systemctl", `echo "systemctl $*" >> ${at("calls")}\n`);
  stub(
    "curl",
    `while [ $# -gt 0 ]\ndo\n  if [ "$1" = -o ]; then echo downloaded > "$2"; fi\n  shift\ndone\n`,
  );
  writeFileSync(at("image"), "image-1\n");
  stub(
    "docker",
    `echo "docker $* LESSONS_ID=$LESSONS_ID" >> ${at("calls")}
case "$1 $2" in
  "image inspect") cat ${at("image")} ;;
  "run --rm") if [ -f ${at("unreadable")} ]; then echo "doesn't fit"; exit 1; fi ;;
  "compose up") if [ -f ${at("unhealthy")} ]; then exit 1; fi ;;
esac
`,
  );
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe.runIf(onLinux)("deploy.sh", () => {
  const CHECK = "docker run --rm --network none";
  const UP = "docker compose up --detach";
  const lessons = () => readdirSync(onServer("lessons")).sort();

  beforeEach(() => {
    git("init", "--quiet", "--bare", remote);
    mkdirSync(onServer("lessons"), { recursive: true });
    git("init", "--quiet", "--bare", onServer("lessons.git"));
    git("-C", onServer("lessons.git"), "remote", "add", "origin", remote);
  });

  it("downloads the lessons, checks them with the new image, then starts the stack", () => {
    const id = publish("first");
    const { status, calls } = run("deploy.sh");
    expect(status).toBe(0);
    expect(read(onServer("lessons", `${id}.json`))).toBe("first");
    expect(calls).toContain(
      `type=bind,src=${server}/lessons/${id}.json,dst=/lessons/bundle.json,readonly ghcr.io/codemakesmesmile/meritory-api:staging node apps/api/src/check-content.ts /lessons/bundle.json`,
    );
    expect(calls.indexOf(CHECK)).toBeLessThan(calls.indexOf(UP));
    expect(calls).toMatch(new RegExp(`${UP}.* LESSONS_ID=${id}\n`));
    expect(read(onServer("lessons", "deployed"))).toBe(`${id} image-1\n`);
    expect(read(onServer("lessons", "current.json"))).toBe("first");
  });

  it("skips the check when nothing changed", () => {
    publish("first");
    run("deploy.sh");
    const { status, calls } = run("deploy.sh");
    expect(status).toBe(0);
    expect(calls).not.toContain(CHECK);
    expect(calls).toContain(UP);
  });

  it("switches to new lessons and removes the old file", () => {
    publish("first");
    run("deploy.sh");
    const id = publish("second");
    const { calls } = run("deploy.sh");
    expect(calls).toContain(CHECK);
    expect(calls).toMatch(new RegExp(`${UP}.* LESSONS_ID=${id}\n`));
    expect(lessons()).toEqual(
      [`${id}.json`, "current.json", "deployed"].sort(),
    );
    expect(read(onServer("lessons", "current.json"))).toBe("second");
  });

  it("checks again when only the image is new", () => {
    publish("first");
    run("deploy.sh");
    writeFileSync(at("image"), "image-2\n");
    expect(run("deploy.sh").calls).toContain(CHECK);
    expect(run("deploy.sh").calls).not.toContain(CHECK);
  });

  it("leaves the running stack alone when the two don't fit, and tries again", () => {
    const first = publish("first");
    run("deploy.sh");
    publish("second");
    writeFileSync(at("unreadable"), "");
    for (const _ of [1, 2]) {
      const { status, calls, output } = run("deploy.sh");
      expect(status).not.toBe(0);
      expect(calls).toContain(CHECK);
      expect(calls).not.toContain(UP);
      expect(output).toContain("doesn't fit");
    }
    expect(read(onServer("lessons", "deployed"))).toBe(`${first} image-1\n`);
    expect(read(onServer("lessons", "current.json"))).toBe("first");
    expect(lessons()).toContain(`${first}.json`);
    rmSync(at("unreadable"));
    expect(run("deploy.sh").status).toBe(0);
  });

  it("keeps the last good lessons when the download fails", () => {
    const id = publish("first");
    run("deploy.sh");
    renameSync(remote, at("away.git"));
    writeFileSync(at("image"), "image-2\n");
    const { status, calls, output } = run("deploy.sh");
    expect(status).toBe(0);
    expect(output).toContain("the last good ones stay");
    expect(calls).toMatch(new RegExp(`${UP}.* LESSONS_ID=${id}\n`));
  });

  it("starts nothing when the first download fails", () => {
    const { status, calls, output } = run("deploy.sh");
    expect(status).not.toBe(0);
    expect(output).toContain("the server has none yet");
    expect(calls).not.toContain(UP);
  });

  it("starts nothing when the branch has no bundle.json", () => {
    const tree = git(
      "-C",
      remote,
      "hash-object",
      "-w",
      "-t",
      "tree",
      "/dev/null",
    );
    const author = ["-c", "user.name=T", "-c", "user.email=t@example.test"];
    const commit = git("-C", remote, ...author, "commit-tree", tree, "-m", "x");
    git("-C", remote, "update-ref", "refs/heads/bundle", commit);
    const { status, calls } = run("deploy.sh");
    expect(status).not.toBe(0);
    expect(calls).not.toContain(UP);
  });

  it("recovers from an empty record of the last deploy", () => {
    const id = publish("first");
    writeFileSync(onServer("lessons", "deployed"), "");
    const { status, calls } = run("deploy.sh");
    expect(status).toBe(0);
    expect(calls).toContain(CHECK);
    expect(read(onServer("lessons", "deployed"))).toBe(`${id} image-1\n`);
  });

  it("doesn't count a deploy that never got healthy", () => {
    publish("first");
    writeFileSync(at("unhealthy"), "");
    expect(run("deploy.sh").status).not.toBe(0);
    expect(existsSync(onServer("lessons", "deployed"))).toBe(false);
    rmSync(at("unhealthy"));
    expect(run("deploy.sh").calls).toContain(CHECK);
  });
});

describe.runIf(onLinux)("install.sh", () => {
  it("puts the log settings in place, then restarts the journal", () => {
    const { status, calls } = run("install.sh");
    expect(status).toBe(0);
    expect(readdirSync(at("journald"))).toEqual(["zz-meritory.conf"]);
    expect(calls).toContain("systemctl restart systemd-journald\n");
  });

  const mode = (file: string) => (statSync(file).mode & 0o777).toString(8);

  it("makes a key only root can read, and prints only its public half", () => {
    const { status, output } = run("install.sh");
    expect(status).toBe(0);
    expect(mode(onServer("lessons_key"))).toBe("600");
    expect(output).toContain(read(onServer("lessons_key.pub")).trim());
    expect(output).not.toContain("PRIVATE KEY");
    expect(output).toContain("without write access");
    expect(output).toContain("remote add origin git@github.com:OWNER/REPO.git");
  });

  it("puts the scripts, the timer, and a private .env in place", () => {
    const { calls } = run("install.sh");
    expect(mode(onServer("deploy.sh"))).toBe("755");
    expect(mode(onServer(".env"))).toBe("600");
    expect(readdirSync(at("systemd")).sort()).toEqual([
      "meritory-deploy.service",
      "meritory-deploy.timer",
    ]);
    expect(calls).toContain("systemctl daemon-reload");
  });

  it("keeps the key, the .env, and the repo's address when it runs again", () => {
    run("install.sh");
    const key = read(onServer("lessons_key"));
    writeFileSync(onServer(".env"), "FILLED=in\n");
    git("-C", onServer("lessons.git"), "remote", "add", "origin", remote);
    const { status, output } = run("install.sh");
    expect(status).toBe(0);
    expect(read(onServer("lessons_key"))).toBe(key);
    expect(read(onServer(".env"))).toBe("FILLED=in\n");
    expect(
      git("-C", onServer("lessons.git"), "remote", "get-url", "origin"),
    ).toBe(remote);
    expect(output).not.toContain("Add this key");
  });

  it("uses only that key, and only with GitHub's published host key", () => {
    run("install.sh");
    const ssh = git("-C", onServer("lessons.git"), "config", "core.sshCommand");
    expect(ssh).toContain(`-i ${server}/lessons_key `);
    for (const option of [
      "IdentitiesOnly=yes",
      "IdentityAgent=none",
      "StrictHostKeyChecking=yes",
      `UserKnownHostsFile=${server}/known_hosts`,
      "GlobalKnownHostsFile=/dev/null",
    ]) {
      expect(ssh).toContain(`-o ${option}`);
    }
    // https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints
    const print = execFileSync(
      "ssh-keygen",
      ["-l", "-f", onServer("known_hosts")],
      { encoding: "utf8" },
    );
    expect(print).toContain(
      "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU github.com",
    );
  });
});
