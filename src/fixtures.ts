import { test as base, type PlaywrightWorkerArgs } from "@playwright/test";
import { type AppCopy, startCopy } from "./app.js";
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
        const copy = await startCopy(info.project.metadata.app as AppCopy, info.parallelIndex);
        try {
          const running: Running = { url: copy.url };
          if (signIn) {
            const page = await browser.newPage({ baseURL: copy.url });
            page.setDefaultTimeout(30_000);
            await signIn.run({ page });
            running.storageState = await page.context().storageState();
            await page.close();
          }
          await use(running);
        } finally {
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
