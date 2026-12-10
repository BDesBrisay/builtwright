import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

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

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });

/** Starts a copy of the app for one worker, and waits until it answers. */
export async function startCopy(
  app: AppCopy,
  worker: number,
): Promise<{ url: string; stop(): Promise<void> }> {
  const port = String(await freePort());
  const fill = (text: string) => text.replaceAll(PORT_MARK, port).replaceAll(WORKER_MARK, String(worker));
  const url = fill(app.url);
  const command = fill(app.command);
  mkdirSync(app.logDir, { recursive: true });
  const logFile = join(app.logDir, `app-${worker}.log`);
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
  };

  const deadline = Date.now() + app.timeout;
  while (!(await isUp(url))) {
    if (exited || Date.now() > deadline) {
      const why = exited ? "exited before it answered" : `didn't answer within ${app.timeout / 1000}s`;
      await stop();
      const tail = readFileSync(logFile, "utf8").trim().split("\n").slice(-15).join("\n");
      throw new Error(`\`${command}\` ${why} at ${url}${tail ? `:\n\n${tail}` : "."}`);
    }
    await sleep(100);
  }
  return { url, stop };
}
