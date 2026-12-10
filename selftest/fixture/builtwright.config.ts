import { defineConfig } from "builtwright";

export default defineConfig({
  app: { command: "node app.mjs", url: "http://localhost:4319" },
  setup: "flows/setup.ts",
  coverage: { include: ["app.mjs", "todos.js"] },
});
