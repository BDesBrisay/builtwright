import { type Locator, type Page, test } from "@playwright/test";

export const CHECK_PREFIX = "check: ";
export const SHOT_TYPE = "image/png";
export const FAILED_SHOT_PREFIX = "failed: ";
export const NOTE = "note";
/** An element screenshot waits for the element, and a failed check's target may never appear. */
const SHOT_TIMEOUT_MS = 5_000;

export type FlowContext = {
  /**
   * One claim about the product, proven by `run`'s assertions. The name goes into the spec, so
   * write it as the behavior: "the cart badge shows 1". Screenshots `shot` (default: the page)
   * on pass and on fail; `shot: false` skips it.
   */
  check(name: string, run: () => Promise<void>, options?: { shot?: Locator | false }): Promise<void>;
  /** Attaches a screenshot, captioned with what it shows. */
  shot(caption: string, target?: Locator): Promise<void>;
  /** Adds a line to the report. */
  note(text: string): void;
};

export const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "shot";

export function createContext(page: Page): FlowContext {
  let count = 0;
  const shot = async (caption: string, target?: Locator) => {
    const info = test.info();
    const path = info.outputPath(`${String(++count).padStart(2, "0")}-${slug(caption)}.png`);
    if (target) await target.screenshot({ path, timeout: SHOT_TIMEOUT_MS });
    else await page.screenshot({ path });
    await info.attach(caption, { path, contentType: SHOT_TYPE });
  };
  return {
    shot,
    check: (name, run, options) =>
      test.step(`${CHECK_PREFIX}${name}`, async () => {
        try {
          await run();
        } catch (error) {
          if (options?.shot !== false) {
            const caption = `${FAILED_SHOT_PREFIX}${name}`;
            await shot(caption, options?.shot || undefined)
              .catch(() => shot(caption))
              .catch(() => undefined);
          }
          throw error;
        }
        if (options?.shot !== false) await shot(name, options?.shot || undefined);
      }),
    note: (text) => {
      test.info().annotations.push({ type: NOTE, description: text });
    },
  };
}
