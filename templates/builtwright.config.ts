import { defineConfig } from "builtwright";

export default defineConfig({
  // How agents and CI start the app. A server already running at `url` is reused.
  app: { command: "{{command}}", url: "{{url}}"{{env}} },
  // App code: a change to these files needs a flow change too (see `npx builtwright check`).
  coverage: { include: {{include}} },
});
