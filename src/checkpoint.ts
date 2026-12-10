import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext, Page } from "@playwright/test";
import { writeIfChanged } from "./discover.js";
import type { FlowState } from "./flow.js";

/** Set by `builtwright run`: a hash of the app's code, and where saved checkpoints live. */
export const CODE_ENV = "BUILTWRIGHT_CODE";
export const CHECKPOINTS_ENV = "BUILTWRIGHT_CHECKPOINTS";
const RESTORED_KEY = "builtwright:restored";

type Storage = Awaited<ReturnType<BrowserContext["storageState"]>>;
type Saved = { code: string; url: string; storage: Storage; state: FlowState };

const fileFor = (flowId: string, subject: string) => {
  const dir = process.env[CHECKPOINTS_ENV];
  if (!dir || !process.env[CODE_ENV]) return undefined;
  return join(dir, `${createHash("sha1").update(`${flowId}\0${subject}`).digest("hex").slice(0, 16)}.json`);
};

/** The page's path, so a test on another copy of the app opens it there. */
const relativeUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    return /^https?:$/.test(parsed.protocol) ? `${parsed.pathname}${parsed.search}${parsed.hash}` : url;
  } catch {
    return url;
  }
};

/** Saves where a flow left the browser, unless a checkpoint for this code is already saved. */
export async function saveCheckpoint(page: Page, flowId: string, subject: string, state: FlowState) {
  const file = fileFor(flowId, subject);
  if (!file || load(file)) return;
  let json: string;
  try {
    const saved: Saved = {
      code: process.env[CODE_ENV]!,
      url: relativeUrl(page.url()),
      storage: await page.context().storageState(),
      state,
    };
    json = JSON.stringify(saved);
  } catch {
    return; // What `run` returned isn't JSON, so children have to replay this flow.
  }
  writeIfChanged(file, json);
}

function load(file: string): Saved | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
    return saved.code === process.env[CODE_ENV] ? saved : undefined;
  } catch {
    return undefined;
  }
}

/** Puts the browser back where the flow left it. Undefined when nothing is saved for this code. */
export async function restoreCheckpoint(
  page: Page,
  flowId: string,
  subject: string,
): Promise<FlowState | undefined> {
  const file = fileFor(flowId, subject);
  const saved = file && load(file);
  if (!saved) return undefined;
  await page.context().addCookies(saved.storage.cookies);
  // Local storage is set once per tab, before the app's own scripts, so a later reload keeps
  // whatever the flow changes.
  await page.addInitScript(
    ({ origins, key }) => {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, "1");
      // Each worker can run its own copy of the app on its own port.
      const host = (origin: string) => new URL(origin).hostname;
      const own =
        origins.find((origin) => origin.origin === location.origin) ??
        origins.find((origin) => host(origin.origin) === location.hostname);
      for (const item of own?.localStorage ?? []) localStorage.setItem(item.name, item.value);
    },
    { origins: saved.storage.origins, key: RESTORED_KEY },
  );
  if (saved.url && saved.url !== "about:blank") await page.goto(saved.url);
  return saved.state;
}
