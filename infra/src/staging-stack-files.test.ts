import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const read = (name: string) =>
  readFileSync(new URL(`../staging/${name}`, import.meta.url), "utf8");

interface Mount {
  type: string;
  source: string;
  target: string;
  read_only?: boolean;
  bind?: { create_host_path?: boolean };
}

interface Service {
  image: string;
  depends_on?: Record<string, { condition: string }>;
  environment?: Record<string, string>;
  pre_start?: { command: string[] }[];
  ports?: string[];
  volumes?: (string | Mount)[];
  mem_limit?: string;
  restart?: string;
  logging?: { driver: string; options?: Record<string, string> };
}

const compose = parse(read("compose.yml")) as {
  name: string;
  services: Record<string, Service>;
};
const { services } = compose;
const lessons = services.api?.volumes?.find(
  (volume): volume is Mount => typeof volume !== "string",
);
const lessonsPath = services.api?.environment?.CONTENT_BUNDLE_PATH;
const APPS = ["api", "worker", "web"];
const SCRIPTS = ["deploy.sh", "install.sh"];
const hasDash = spawnSync("dash", ["-c", "true"]).status === 0;

const megabytes = (limit: string) => Number(limit.replace(/m$/, ""));

describe("the staging compose file", () => {
  it("never shares containers or volumes with the local dev stack", () => {
    const local = parse(
      readFileSync(
        new URL("../../docker-compose.yml", import.meta.url),
        "utf8",
      ),
    ) as { name: string };
    expect(compose.name).not.toBe(local.name);
  });

  it("starts Postgres, then the api with its migrations, then worker, then web", () => {
    expect(services.api?.depends_on).toEqual({
      postgres: { condition: "service_healthy" },
    });
    expect(services.api?.pre_start?.[0]?.command).toEqual([
      "node",
      "packages/server/src/db/migrate.ts",
    ]);
    expect(services.worker?.depends_on).toEqual({
      api: { condition: "service_healthy" },
    });
    expect(services.web?.depends_on).toMatchObject({
      api: { condition: "service_healthy" },
      worker: { condition: "service_started" },
    });
  });

  it.each(APPS)("caps %s's memory and its Node heap below that", (name) => {
    const service = services[name];
    const heap = /--max-old-space-size=(\d+)/.exec(
      service?.environment?.NODE_OPTIONS ?? "",
    );
    expect(service?.mem_limit).toMatch(/^\d+m$/);
    expect(Number(heap?.[1])).toBeLessThan(megabytes(service?.mem_limit ?? ""));
  });

  it("fits every cap into the 1 GB server with room for the system", () => {
    const total = Object.values(services).reduce(
      (sum, service) => sum + megabytes(service.mem_limit ?? ""),
      0,
    );
    expect(total).toBeLessThanOrEqual(900);
  });

  it("runs the staging images from ghcr.io and a pinned Postgres", () => {
    for (const name of APPS) {
      expect(services[name]?.image).toBe(
        `ghcr.io/codemakesmesmile/meritory-${name}:staging`,
      );
    }
    expect(services.postgres?.image).toMatch(/^postgres:\d+\.\d+-alpine$/);
  });

  it("publishes only web, and only on the server itself", () => {
    for (const [name, service] of Object.entries(services)) {
      expect(service.ports ?? []).toEqual(
        name === "web" ? ["127.0.0.1:3000:3000"] : [],
      );
    }
  });

  it("points web's server-rendered pages at the api container", () => {
    expect(services.web?.environment?.API_ORIGIN).toBe("http://api:4000");
    expect(services.web?.environment?.WEB_ORIGIN).toMatch(/^\$\{WEB_ORIGIN:\?/);
    const dockerfile = readFileSync(
      new URL("../../apps/web/Dockerfile", import.meta.url),
      "utf8",
    );
    const run = dockerfile.slice(dockerfile.indexOf(" AS run"));
    expect(run).toContain("ENV API_ORIGIN=");
  });

  it("gives the api the downloaded lessons, read-only", () => {
    expect(lessonsPath).toBe("/lessons/bundle.json");
    expect(lessons).toEqual({
      type: "bind",
      source: `./lessons/\${LESSONS_ID:-current}.json`,
      target: lessonsPath,
      read_only: true,
      bind: { create_host_path: false },
    });
  });

  it("mounts files from the server into the api only", () => {
    for (const [name, service] of Object.entries(services)) {
      const fromServer = (service.volumes ?? []).filter((volume) =>
        typeof volume === "string"
          ? /^[./~]/.test(volume)
          : volume.type === "bind",
      );
      expect(fromServer.length > 0).toBe(name === "api");
    }
  });

  it("restarts every service after a crash or a reboot", () => {
    for (const service of Object.values(services)) {
      expect(service.restart).toBe("unless-stopped");
    }
  });

  it("sends every service's logs to the journal, where they expire", () => {
    for (const service of Object.values(services)) {
      expect(service.logging).toEqual({ driver: "journald" });
    }
  });

  it("starts without GitHub and Google sign-in, and gives their settings to the api only", () => {
    const names = ["GITHUB", "GOOGLE"].flatMap((provider) => [
      `${provider}_CLIENT_ID`,
      `${provider}_CLIENT_SECRET`,
    ]);
    for (const [name, service] of Object.entries(services)) {
      const own = Object.entries(service.environment ?? {}).filter(([key]) =>
        /GITHUB|GOOGLE/.test(key),
      );
      // ":-" gives an empty value, where ":?" would stop the stack
      expect(Object.fromEntries(own)).toEqual(
        name === "api"
          ? Object.fromEntries(names.map((key) => [key, `\${${key}:-}`]))
          : {},
      );
    }
  });
});

describe("the journal's settings", () => {
  const settings = Object.fromEntries(
    [...read("journald.conf").matchAll(/^(\w+)=(.+)$/gm)].map((m) => [
      m[1],
      m[2],
    ]),
  );
  const days = (value: string | undefined) =>
    Number(/^(\d+)day$/.exec(value ?? "")?.[1]);

  it("never keep an entry past 30 days", () => {
    // A whole file goes at once, so its newest entry can wait one file longer
    expect(
      days(settings.MaxRetentionSec) + days(settings.MaxFileSec),
    ).toBeLessThanOrEqual(30);
  });

  it("make no second copy in syslog, which keeps logs longer", () => {
    expect(settings.ForwardToSyslog).toBe("no");
    // Ubuntu's syslog.conf turns the copy on, and the last file read wins
    const file = /journald\.conf\.d\/(\S+\.conf)/.exec(read("install.sh"))?.[1];
    expect(file).toBeDefined();
    expect(["syslog.conf", file].sort().at(-1)).toBe(file);
  });
});

describe("the .env template", () => {
  const template = read(".env.example");
  const keys = [...template.matchAll(/^([A-Z_]+)=(.*)$/gm)];

  it("names every setting the compose file reads from it", () => {
    const used = new Set(
      [...read("compose.yml").matchAll(/\$\{([A-Z_]+)/g)].map((m) => m[1]),
    );
    // deploy.sh sets these on each run
    for (const [, name] of read("deploy.sh").matchAll(/^export ([A-Z_]+)$/gm)) {
      used.delete(name);
    }
    expect(new Set(keys.map((m) => m[1]))).toEqual(used);
  });

  it("holds no values", () => {
    expect(keys.filter((m) => m[2] !== "")).toEqual([]);
  });
});

describe("the deploy scripts", () => {
  it("checks for new images every 5 minutes", () => {
    expect(read("meritory-deploy.timer")).toContain("OnUnitActiveSec=5min");
    expect(read("meritory-deploy.service")).toContain(
      "ExecStart=/opt/meritory/deploy.sh",
    );
  });

  it("recreates only what changed, after checking the new compose file", () => {
    const deploy = read("deploy.sh");
    const steps = [
      "config --quiet",
      "mv compose.yml.new",
      "pull",
      "up --detach",
    ];
    const at = steps.map((step) => deploy.indexOf(step));
    expect(at.every((index) => index >= 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(deploy).not.toContain("--force-recreate");
  });

  it("checks the lessons with the image compose runs", () => {
    expect(read("deploy.sh")).toContain(`API_IMAGE=${services.api?.image}\n`);
  });

  it("checks the lessons at the path the api reads them from", () => {
    const deploy = read("deploy.sh");
    expect(deploy).toContain(`dst=${lessonsPath},readonly`);
    expect(deploy).toContain(`check-content.ts ${lessonsPath}\n`);
  });

  it("saves the lessons under the names the api's mount uses", () => {
    const deploy = read("deploy.sh");
    expect(deploy).toMatch(/^cd \/opt\/meritory$/m);
    expect(deploy).toMatch(/^export LESSONS_ID$/m);
    expect(deploy).toContain('mv lessons/new "lessons/$LESSONS_ID.json"');
    expect(deploy).toContain(
      'ln -f "lessons/$LESSONS_ID.json" lessons/current.json',
    );
  });

  it("keeps the .env readable by root only", () => {
    expect(read("install.sh")).toContain("chmod 0600 /opt/meritory/.env");
  });

  it.each(SCRIPTS)("%s downloads only from this repo's main branch", (name) => {
    const urls = read(name).match(/https:\/\/\S+/g) ?? [];
    expect(urls).toEqual([
      "https://raw.githubusercontent.com/CodeMakesMeSmile/Meritory/main/infra/staging",
    ]);
  });

  it.each(SCRIPTS)("%s is plain POSIX sh with Unix line endings", (name) => {
    const script = read(name);
    expect(script).toMatch(/^#!\/bin\/sh\n/);
    expect(script).toMatch(/^set -eu$/m);
    expect(script).not.toMatch(/pipefail|\[\[|\bfunction\b|\bsource\b|\r/);
  });

  it.runIf(hasDash).each(SCRIPTS)("%s parses under dash", (name) => {
    const check = spawnSync("dash", ["-n"], { input: read(name) });
    expect(check.stderr.toString()).toBe("");
    expect(check.status).toBe(0);
  });
});
