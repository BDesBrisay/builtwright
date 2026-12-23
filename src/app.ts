import { spawn, spawnSync } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

/** In `app.url`, it gives each Playwright worker its own copy of the app, on its own port. */
export const PORT_MARK = "{port}";
const WORKER_MARK = "{worker}";

/** How a worker starts its copy; the config hands it over through the project's metadata. */
export type AppCopy = {
  command: string;
  url: string;
  /** Milliseconds to wait for it to answer. */
  timeout: number;
  env: Record<string, string>;
  root: string;
  logDir: string;
};

/** Whether anything answers at `url`. */
export async function isUp(url: string): Promise<boolean> {
  try {
    await fetch(url, { signal: AbortSignal.timeout(1500), redirect: "manual" });
    return true;
  } catch {
    return false;
  }
}

/** The process listening at `url`'s port on this machine: its id, folder and how long it has run. */
export function serverAt(url: string): { pid: number; cwd?: string; ageMs?: number } | undefined {
  if (process.platform === "win32") return undefined;
  let port: string;
  try {
    const parsed = new URL(url);
    port = parsed.port || (parsed.protocol === "https:" ? "443" : "80");
  } catch {
    return undefined;
  }
  const out = (command: string, args: string[]) =>
    spawnSync(command, args, { encoding: "utf8", timeout: 3000 }).stdout ?? "";
  const pid = Number(
    out("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"])
      .trim()
      .split("\n")[0],
  );
  if (!pid) return undefined;
  const cwd = out("lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"])
    .split("\n")
    .find((line) => line.startsWith("n"))
    ?.slice(1);
  const ageMs = elapsedMs(out("ps", ["-o", "etime=", "-p", String(pid)]).trim());
  return { pid, ...(cwd ? { cwd } : {}), ...(ageMs === undefined ? {} : { ageMs }) };
}

/** `ps`'s elapsed time, `[[dd-]hh:]mm:ss`, in milliseconds. */
export function elapsedMs(etime: string): number | undefined {
  const match = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)$/.exec(etime);
  if (!match) return undefined;
  const [days, hours, minutes, secs] = match.slice(1).map((part) => Number(part ?? 0));
  return ((((days ?? 0) * 24 + (hours ?? 0)) * 60 + (minutes ?? 0)) * 60 + (secs ?? 0)) * 1000;
}

/** A duration the way a person says it: "40s", "12 min", "3h", "2 days". */
export function ago(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 2 * 86400) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 86400)} days`;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });

/** Whether nothing on this machine listens on `port`. */
const portFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.listen(port, () => server.close(() => resolve(true)));
  });

/** The first port from `start` up that nothing answers on and nothing listens on. */
export async function nextFreePort(start: number): Promise<number | undefined> {
  for (let port = start; port < start + 50 && port < 65_536; port++) {
    if ((await portFree(port)) && !(await isUp(`http://localhost:${port}`))) return port;
  }
  return undefined;
}

/** A script of the app's server code, with V8's coverage of it. */
export type ServerScript = {
  url: string;
  /** The source's length, when its top-level code ran while coverage was on. */
  length?: number;
  /** The code Node ran, when it isn't the file on disk as written (TypeScript through a loader). */
  source?: string;
  /** With `source`: the sha1 of the file on disk when Node ran it. */
  disk?: string;
  functions: { ranges: { startOffset: number; endOffset: number; count: number }[] }[];
  /** Built code with no source map that ran (functions left out): `run` can't tell what it came from. */
  unmapped?: true;
};

const HOOK = new URL("./server-hook.js", import.meta.url).href;

/**
 * Turns on coverage in each Node process the app starts (see `server-hook.ts`), and returns what
 * they all ran since the last call. Processes that aren't Node, or have exited, have nothing to say.
 */
function serverCoverage() {
  // Short, so the sockets' paths stay under the 104 characters macOS allows.
  const dir = mkdtempSync(join(tmpdir(), "bw-"));
  const sources = new Map<string, Pick<ServerScript, "source" | "disk">>();
  const ask = (socket: string) =>
    new Promise<ServerScript[]>((resolve) => {
      let out = "";
      const connection = connect(socket, () => connection.write("take"));
      connection.setEncoding("utf8");
      connection.on("data", (chunk) => {
        out += chunk;
      });
      connection.once("error", () => resolve([]));
      connection.once("end", () => {
        try {
          resolve(JSON.parse(out) as ServerScript[]);
        } catch {
          resolve([]);
        }
      });
      connection.setTimeout(10_000, () => connection.destroy());
    });
  return {
    env: {
      BUILTWRIGHT_SERVER_COVERAGE: dir,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import ${HOOK}`.trim(),
    },
    take: async () => {
      const sockets = readdirSync(dir).filter((name) => name.endsWith(".sock"));
      const scripts = (await Promise.all(sockets.map((name) => ask(join(dir, name))))).flat();
      // Each process sends a script's code once: every later take gets it from here.
      for (const script of scripts) {
        if (script.source !== undefined)
          sources.set(script.url, { source: script.source, disk: script.disk });
        else Object.assign(script, sources.get(script.url));
      }
      return scripts;
    },
    remove: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** Whether a server script's coverage can be read against the file on disk, offset for offset. */
export function sameSource(script: ServerScript, content: string) {
  return /\.[cm]?js$/.test(fileURLToPath(script.url)) && script.length === content.length;
}

/** Where the config sets a port of its own, as `init` does when it moves an app, next to `{port}`. */
export function fixedPort({ command, env }: Pick<AppCopy, "command" | "env">): string | undefined {
  const inCommand = /(?:--port[ =]|\bPORT=)\d{2,5}(?=\s|$)/.exec(command)?.[0];
  return inCommand ?? (/^\d+$/.test(env.PORT ?? "") ? `PORT: ${env.PORT}` : undefined);
}

/**
 * Starts a copy of the app for one worker, and waits until it answers. With `record`, the copy's
 * Node processes keep coverage, and `takeCoverage` returns what they ran since it was last called.
 */
export async function startCopy(
  app: AppCopy,
  worker: number,
  record = false,
): Promise<{ url: string; stop(): Promise<void>; takeCoverage?: () => Promise<ServerScript[]> }> {
  const port = String(await freePort());
  const fill = (text: string) => text.replaceAll(PORT_MARK, port).replaceAll(WORKER_MARK, String(worker));
  const url = fill(app.url);
  const command = fill(app.command);
  mkdirSync(app.logDir, { recursive: true });
  const logFile = join(app.logDir, `app-${worker}.log`);
  const coverage = record && process.platform !== "win32" ? serverCoverage() : undefined;
  const log = openSync(logFile, "w");
  const posix = process.platform !== "win32";
  const child = spawn(command, {
    cwd: app.root,
    shell: true,
    // Its own process group, so stopping it also stops whatever the shell started.
    detached: posix,
    stdio: ["ignore", log, log],
    env: {
      ...process.env,
      PORT: port,
      ...Object.fromEntries(Object.entries(app.env).map(([name, value]) => [name, fill(value)])),
      ...coverage?.env,
    },
  });
  closeSync(log);
  let exited = false;
  const exit = new Promise<void>((resolve) => {
    const done = () => {
      exited = true;
      resolve();
    };
    child.once("exit", done);
    child.once("error", done);
  });
  const kill = (signal: NodeJS.Signals) => {
    try {
      if (posix && child.pid) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      // Already gone.
    }
  };
  const killNow = () => kill("SIGKILL");
  process.once("exit", killNow);
  const stop = async () => {
    kill("SIGTERM");
    await Promise.race([exit, sleep(5_000, undefined, { ref: false })]);
    kill("SIGKILL");
    process.off("exit", killNow);
    coverage?.remove();
  };

  const deadline = Date.now() + app.timeout;
  while (!(await isUp(url))) {
    if (exited || Date.now() > deadline) {
      const why = exited ? "exited before it answered" : `didn't answer within ${app.timeout / 1000}s`;
      await stop();
      const tail = readFileSync(logFile, "utf8").trim().split("\n").slice(-15).join("\n");
      const fixed = fixedPort(app);
      const hint = fixed
        ? `\n\n\`${fixed}\` keeps the app on one port, so it isn't on the free one it was given. Use {port} there too: \`${fixed.replace(/\d+$/, PORT_MARK)}\`.`
        : "";
      throw new Error(`\`${command}\` ${why} at ${url}${tail ? `:\n\n${tail}` : "."}${hint}`);
    }
    await sleep(100);
  }
  return { url, stop, ...(coverage ? { takeCoverage: coverage.take } : {}) };
}
