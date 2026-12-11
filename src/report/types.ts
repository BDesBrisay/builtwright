export type ShotResult = { caption: string; file: string };

export type StepResult = {
  title: string;
  check: boolean;
  passed: boolean;
  durationMs: number;
  error?: string;
  shots: ShotResult[];
  steps: StepResult[];
};

export type FlowResult = {
  flowId: string;
  title: string;
  file?: string;
  subject?: string;
  tags: string[];
  /** Playwright's verdict: `expected` covers passes and expected failures. */
  outcome: "expected" | "unexpected" | "flaky" | "skipped";
  status: string;
  expectFail?: string;
  skipReason?: string;
  /** The ancestor flow whose step failed, when the test never reached its own. */
  failedIn?: string;
  notes: string[];
  durationMs: number;
  /** How many times Playwright retried it. */
  retries?: number;
  /** The flow whose checkpoint it started from, when it skipped replaying its ancestors. */
  checkpoint?: string;
  error?: string;
  steps: StepResult[];
};

export type FlowReport = {
  startedAt: string;
  baseURL: string;
  status: string;
  durationMs: number;
  setupFailures: { title: string; error?: string }[];
  flows: FlowResult[];
};
