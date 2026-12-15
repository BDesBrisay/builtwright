import { test as base, type PlaywrightWorkerArgs } from "@playwright/test";
import { type AppCopy, startCopy } from "./app.js";
import { RECORD_ENV, server } from "./coverage.js";
import { findSetup } from "./setup.js";

type Running = { url: string; storageState?: Awaited<ReturnType<SavesState>> };
type SavesState = Awaited<ReturnType<PlaywrightWorkerArgs["browser"]["newContext"]>>["storageState"];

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
            server.startup = await copy.takeCoverage();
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
