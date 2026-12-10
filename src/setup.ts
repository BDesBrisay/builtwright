import { type Page, type PlaywrightTestArgs, test } from "@playwright/test";

const SETUP = Symbol.for("proofwright.setup");

export type Setup = { readonly [SETUP]: true; run: (args: { page: Page }) => Promise<void> };

/**
 * Signs in once before the flows run. Export it as the default from the file the config's
 * `setup` points at; every flow then starts with this browser state (cookies, local storage).
 */
export function defineSetup(run: (args: { page: Page }) => Promise<void>): Setup {
  if (typeof run !== "function") throw new Error("defineSetup takes an async function");
  return { [SETUP]: true, run };
}

export function findSetup(file: string, module: Record<string, unknown>): Setup {
  const setup = [module.default, (module.default as any)?.default].find(
    (candidate): candidate is Setup => (candidate as Setup | undefined)?.[SETUP] === true,
  );
  if (!setup) throw new Error(`${file} must \`export default defineSetup(async ({ page }) => { ... })\``);
  return setup;
}

/** The setup test; the generated setup entry declares it. */
export function setupTest(
  file: string,
  module: Record<string, unknown>,
): { title: string; body: (args: PlaywrightTestArgs) => Promise<void> } {
  const setup = findSetup(file, module);
  return {
    title: `setup (${file})`,
    body: async ({ page }) => {
      await setup.run({ page });
      const authFile = test.info().project.metadata?.authFile;
      if (typeof authFile !== "string") throw new Error("The setup project has no authFile");
      await page.context().storageState({ path: authFile });
    },
  };
}
