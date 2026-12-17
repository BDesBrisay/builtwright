import { test as base, type PlaywrightWorkerArgs } from "@playwright/test";
import { type AppCopy, startCopy } from "./app.js";
import { RECORD_ENV, server, withoutRepeats } from "./coverage.js";
import { findSetup } from "./setup.js";

type Running = { url: string; storageState?: Awaited<ReturnType<SavesState>> };
type SavesState = Awaited<ReturnType<PlaywrightWorkerArgs["browser"]["newContext"]>>["storageState"];

/** One more request like the one that found the app up, read to the end so its work is done. */
async function askAgain(url: string) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(10_000), redirect: "manual" });
    await response.arrayBuffer();
  } catch {
    // What it ran is still taken out; a failed request ran less.
  }
}

/**
 * Playwright's `test`, with one copy of the app per worker: tests that run at the same time never
 * share a server. The config's `setup`, when it has one, signs in to each copy.
 */
export function copiesTest(setup?: { file: string; module: Record<string, unknown> }) {
  const signIn = setup && findSetup(setup.file, setup.module);
  return base.extend<object, { app: Running }>({
    app: [
      async ({ browser }, use, info) => {
        const worker = info.parallelIndex;
        const config = info.project.metadata.app as AppCopy;
        const record = !!process.env[RECORD_ENV];
        // A Node too old for `--import` in NODE_OPTIONS won't start with server coverage: start it without.
        const copy = await startCopy(config, worker, record).catch((error) =>
          record && String(error).includes("exited before")
            ? startCopy(config, worker)
            : Promise.reject(error),
        );
        try {
          // The request that found the app up ran a request's work, not just starting up: ask once
          // more, so what a request runs every time counts only for the tests whose requests run it.
          const ready = copy.takeCoverage
            ? withoutRepeats(await copy.takeCoverage(), await askAgain(copy.url).then(copy.takeCoverage))
            : [];
          const running: Running = { url: copy.url };
          if (signIn) {
            const page = await browser.newPage({ baseURL: copy.url });
            page.setDefaultTimeout(30_000);
            await signIn.run({ page });
            running.storageState = await page.context().storageState();
            await page.close();
          }
          if (copy.takeCoverage) {
            // What starting up and signing in ran belongs to every test this copy serves.
            server.startup = [...ready, ...(await copy.takeCoverage())];
            server.take = copy.takeCoverage;
          }
          await use(running);
        } finally {
          server.take = undefined;
          server.startup = [];
          await copy.stop();
        }
      },
      // Starting the app has its own timeout, apart from the first test's.
      { scope: "worker", auto: true, timeout: 0 },
    ],
    baseURL: ({ app }, use) => use(app.url),
    storageState: ({ app, storageState }, use) => use(app.storageState ?? storageState),
  });
}
