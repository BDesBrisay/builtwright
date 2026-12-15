// End-to-end self-test: copies the fixture app into a temp git repo and drives the built CLI
// through the whole loop: run, read-only, subtrees, spec, coverage guard, hooks, broken flows.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = join(repo, "dist", "cli", "index.js");
const dir = mkdtempSync(join(tmpdir(), "builtwright-selftest-"));
const keep = process.argv.includes("--keep");
// Usage stats go to a home of the self-test's own, not the developer's.
const home = mkdtempSync(join(tmpdir(), "builtwright-selftest-home-"));

function sh(command, args, input) {
  const result = spawnSync(command, args, {
    cwd: dir,
    encoding: "utf8",
    input,
    env: { ...process.env, CI: "", BUILTWRIGHT_HOME: home, BUILTWRIGHT_METRICS: "" },
  });
  return { status: result.status, out: `${result.stdout}${result.stderr}` };
}
const pw = (...args) => sh(process.execPath, [cli, ...args]);
const hook = (name, input) => sh(process.execPath, [cli, "check", "--hook", name], JSON.stringify(input));
const git = (...args) => {
  const result = sh("git", args);
  assert.equal(result.status, 0, result.out);
};
const report = () => JSON.parse(readFileSync(join(dir, ".builtwright/report/report.json"), "utf8"));
const outcomes = () => Object.fromEntries(report().flows.map((flow) => [flow.title, flow.outcome]));
const step = (name) => console.log(`• ${name}`);

try {
  cpSync(join(repo, "selftest/fixture"), dir, { recursive: true });
  mkdirSync(join(dir, "node_modules/@playwright"), { recursive: true });
  for (const pkg of ["@playwright/test", "playwright", "playwright-core", "typescript"]) {
    symlinkSync(join(repo, "node_modules", pkg), join(dir, "node_modules", pkg));
  }
  symlinkSync(repo, join(dir, "node_modules/builtwright"));
  writeFileSync(join(dir, "package.json"), '{ "name": "fixture", "private": true, "type": "module" }\n');
  writeFileSync(join(dir, ".gitignore"), "node_modules\n.builtwright/\n");
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "root");
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "fixture");

  step("run: every flow, with an expected failure");
  let result = pw("run");
  assert.equal(result.status, 0, result.out);
  assert.deepEqual(outcomes(), {
    "todos [legacy]": "expected",
    "todos [work]": "expected",
    "todos/add [legacy]": "expected",
    "todos/add [work]": "expected",
    "todos/add/clear [work]": "expected",
    "todos/add/complete [work]": "expected",
  });
  assert.match(result.out, /✓ todos\/add \[legacy\] {2}failed as expected: the legacy list never counts/);
  assert.match(result.out, /5 passed · 1 failed as expected against http:\/\/localhost:4319/);
  const md = readFileSync(join(dir, ".builtwright/report/report.md"), "utf8");
  assert.match(md, /5 passed · 1 failed as expected/);
  assert.match(md, /failed as expected: the legacy list never counts/);
  assert.match(md, /Completing "Write the release notes"/, "notes and parent state reach the report");
  assert.match(md, /!\[the counter shows 0 items left\]\(shots\/\d+-the-counter-shows-0-items-left\.png\)/);

  step("a regression names the failing check, and children name the ancestor");
  const appFile = join(dir, "todos.js");
  const appSource = readFileSync(appFile, "utf8");
  writeFileSync(appFile, appSource.replace("!item.done).length", "!item.done).length * 2"));
  result = pw("run", "todos/add", "--subject", "work");
  writeFileSync(appFile, appSource);
  assert.equal(result.status, 1);
  assert.match(
    result.out,
    /✗ todos\/add \[work\] {2}failed[^\n]*\n\s+at check "the counter shows 1 item left"/,
  );
  assert.match(result.out, /Expected: "1 item left"\n\s+Received: "2 items left"/);
  assert.match(
    result.out,
    /✗ todos\/add\/complete \[work\] {2}failed in `todos\/add`, before its own steps ran/,
  );
  assert.match(result.out, /trace: npx playwright show-trace /);
  assert.doesNotMatch(result.out, /Call log/);
  assert.equal(result.out.match(/ at check /g)?.length, 1, "descendants don't repeat the ancestor's error");

  step("run --read-only skips writes");
  result = pw("run", "--all", "--read-only");
  assert.equal(result.status, 0, result.out);
  assert.equal(outcomes()["todos/add/clear [work]"], "skipped");

  step("run <subtree> --subject");
  result = pw("run", "flows/todos/add.flow.ts", "--subject", "work");
  assert.equal(result.status, 0, result.out);
  assert.deepEqual(Object.keys(outcomes()), [
    "todos/add [work]",
    "todos/add/clear [work]",
    "todos/add/complete [work]",
  ]);

  step("an unknown flow fails before the app starts, with suggestions");
  result = pw("run", "clear");
  assert.equal(result.status, 1);
  assert.match(result.out, /No flow "clear" in flows\/.*Did you mean todos\/add\/clear\?/);
  assert.doesNotMatch(result.out, /passed/);

  step("check writes the spec, then --ci passes");
  result = pw("check");
  assert.equal(result.status, 0, result.out);
  assert.doesNotMatch(result.out, /type errors/, result.out);
  const product = readFileSync(join(dir, "PRODUCT.md"), "utf8");
  assert.match(product, /### `todos\/add`: Add a todo/);
  assert.match(product, /`legacy` \(expected to fail: the legacy list never counts\)/);
  assert.equal(pw("check", "--ci").status, 0);
  git("add", "-A");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "spec");

  step("check --ci fails on a stale spec");
  git("checkout", "-q", "-b", "feature");
  const addFlow = join(dir, "flows/todos/add.flow.ts");
  writeFileSync(
    addFlow,
    readFileSync(addFlow, "utf8").replace("the counter shows 1 item left", "the counter counts it"),
  );
  result = pw("check", "--ci");
  assert.equal(result.status, 1);
  assert.match(result.out, /Behavior section of PRODUCT.md is out of date/);
  result = pw("check");
  assert.equal(result.status, 0, result.out);
  assert.match(
    result.out,
    /Changed: `todos\/add`: Add a todo\n {4}− the counter shows 1 item left\n {4}\+ the counter counts it/,
  );
  assert.match(result.out, /Verify with `npx builtwright run todos\/add`/);
  git("checkout", "-q", "--", ".");

  step("an app change without a flow change fails check and both hooks");
  const app = join(dir, "app.mjs");
  writeFileSync(
    app,
    readFileSync(app, "utf8").replace("<h1>Todos</h1>", "<h1>Todos</h1><p>Stay on top of it.</p>"),
  );
  result = pw("check");
  assert.equal(result.status, 1);
  assert.match(result.out, /App code changed \(app\.mjs\) but no flow/);
  result = hook("cursor", { status: "completed" });
  assert.equal(result.status, 0);
  const followup = JSON.parse(result.out).followup_message;
  assert.match(followup, /App code changed/);
  assert.match(followup, /The code changed after the last flow run/);
  result = hook("claude", { stop_hook_active: false });
  assert.equal(result.status, 2);
  assert.match(result.out, /App code changed/);
  assert.equal(hook("claude", { stop_hook_active: true }).status, 0, "never loops");

  step("a No-Flow commit trailer satisfies the coverage check");
  git("add", "-A");
  git(
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@t",
    "commit",
    "-q",
    "-m",
    "Add a tagline\n\nNo-Flow: copy only",
  );
  result = pw("check");
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /No flow changed: copy only/);

  step("the hook passes once a run covers the change");
  result = hook("cursor", {});
  assert.match(JSON.parse(result.out).followup_message ?? "", /The code changed after the last flow run/);
  assert.equal(pw("run", "todos").status, 0);
  assert.equal(hook("cursor", {}).out.trim(), "{}");

  step("a broken flow file is a check problem");
  writeFileSync(join(dir, "flows/todos/broken.flow.ts"), "export const nope = 1;\n");
  result = pw("check");
  assert.equal(result.status, 1);
  assert.match(result.out, /flows\/todos\/broken\.flow\.ts must `export default defineFlow/);
  assert.doesNotMatch(result.out, /Listing tests|flows\.spec\.ts/);
  writeFileSync(
    join(dir, "flows/todos/broken.flow.ts"),
    'import { defineFlow } from "builtwright";\n\nexport default defineFlow({ title: "", run: async () => {} });\n',
  );
  result = pw("run", "--all");
  assert.equal(result.status, 1);
  assert.match(result.out, /A flow needs a title\n {2}at flows\/todos\/broken\.flow\.ts:3/);
  assert.match(result.out, /No flows ran\. Fix the error above\./);
  assert.doesNotMatch(result.out, /No tests found|0 passed/);
  rmSync(join(dir, "flows/todos/broken.flow.ts"));

  step("checks named with code and type errors are warnings");
  writeFileSync(
    join(dir, "flows/todos/dynamic.flow.ts"),
    'import { defineFlow } from "builtwright";\nexport default defineFlow({ title: "Dynamic", run: async ({ check }) => { const label: string = 1; for (const n of [1]) await check(`item ${n} ${label}`, async () => {}); } });\n',
  );
  result = pw("check");
  assert.match(result.out, /flows\/todos\/dynamic\.flow\.ts names 1 check\(\.\.\.\) with code/);
  assert.match(
    result.out,
    /type errors[\s\S]*flows\/todos\/dynamic\.flow\.ts:2 Type 'number' is not assignable/,
  );
  rmSync(join(dir, "flows/todos/dynamic.flow.ts"));

  step("run with no flows named runs only what the changes affect");
  assert.equal(pw("run", "--all").status, 0);
  result = pw("run");
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /Nothing to run: no test runs the code that changed since the last run/);
  const todosJs = join(dir, "todos.js");
  const todosSource = readFileSync(todosJs, "utf8");
  writeFileSync(
    todosJs,
    todosSource.replace(
      "save(load().filter((item) => !item.done));",
      "save(load().filter((item) => item.done !== true));",
    ),
  );
  result = pw("run");
  assert.equal(result.status, 0, result.out);
  assert.match(result.out, /Affected: 2 of 6 tests/);
  assert.deepEqual(Object.keys(outcomes()).sort(), ["todos/add [work]", "todos/add/clear [work]"]);
  result = pw("run");
  assert.match(result.out, /Nothing to run/, "a passing run is the new baseline");
  writeFileSync(
    todosJs,
    todosSource.replace("items[i].done = !items[i].done;", "items[i].done = items[i].done !== true;"),
  );
  result = pw("run");
  assert.equal(result.status, 0, result.out);
  assert.ok(
    outcomes()["todos/add/complete [work]"],
    "lines that ran before a reload count: complete checks the box, then reloads",
  );
  writeFileSync(
    todosJs,
    todosSource.replace(
      "save(load().filter((item) => !item.done));",
      "save(load().filter((item) => !item.done && true));",
    ),
  );
  result = pw("run", "todos/add/complete", "--subject", "work");
  assert.equal(result.status, 0, result.out);
  result = pw("run");
  assert.match(result.out, /Affected: \d of 6 tests \(1 because it runs changed lines of todos\.js;/);
  assert.equal(outcomes()["todos/add/clear [work]"], "expected", "running other flows doesn't drop a change");
  writeFileSync(todosJs, todosSource);
  assert.equal(pw("run").status, 0);
  writeFileSync(
    todosJs,
    todosSource.replace(
      'document.querySelector("#new")',
      'function shout(text) {\n  return text.toUpperCase();\n}\ndocument.querySelector("#new")',
    ),
  );
  result = pw("run");
  assert.match(result.out, /Nothing to run/, "a new function nothing calls affects no test");
  writeFileSync(todosJs, todosSource);
  assert.match(pw("run").out, /Nothing to run/);
  writeFileSync(todosJs, todosSource.replace('" items left"', '" items to go"'));
  result = pw("run");
  assert.equal(result.status, 1, result.out);
  assert.ok(Object.keys(outcomes()).length >= 5, "a change every test runs picks them all");
  writeFileSync(todosJs, todosSource);
  result = pw("run");
  assert.equal(result.status, 0, result.out);
  assert.match(pw("run").out, /Nothing to run/, "fixed failures leave nothing to rerun");
  const serverSource = readFileSync(join(dir, "app.mjs"), "utf8");
  writeFileSync(join(dir, "app.mjs"), `${serverSource}// A server-side change\n`);
  result = pw("run");
  assert.match(result.out, /Running every test: app\.mjs changed, and no test loads it in the browser/);
  assert.match(result.out, /A Node server can tell instead: put \{port\} in app\.url/);
  writeFileSync(join(dir, "app.mjs"), serverSource);

  step("a checkpoint lets children start where their parent left off");
  const addFlowFile = join(dir, "flows/todos/add.flow.ts");
  const addFlowSource = readFileSync(addFlowFile, "utf8");
  writeFileSync(
    addFlowFile,
    addFlowSource.replace('title: "Add a todo",', 'title: "Add a todo",\n  checkpoint: true,'),
  );
  assert.equal(pw("run", "--all").status, 0);
  result = pw("run", "--all");
  assert.equal(result.status, 0, result.out);
  const started = (title) => report().flows.find((flow) => flow.title === title).steps[0].title;
  assert.equal(started("todos/add/complete [work]"), "Add a todo (from checkpoint)");
  assert.equal(started("todos/add/clear [work]"), "Add a todo (from checkpoint)");
  assert.equal(started("todos/add [work]"), "Open a todo list", "the flow itself always replays");
  assert.match(
    readFileSync(join(dir, ".builtwright/report/report.md"), "utf8"),
    /Completing "Write the release notes"/,
  );
  writeFileSync(addFlowFile, addFlowSource);

  console.log("\nselftest passed");
} finally {
  if (keep) console.log(`kept ${dir}`);
  else rmSync(dir, { recursive: true, force: true });
  rmSync(home, { recursive: true, force: true });
}
