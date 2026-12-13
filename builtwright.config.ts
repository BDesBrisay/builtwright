import { defineConfig } from "builtwright";

// BuiltWright, verified by itself: `site` flows test the website and `cli` flows run the built CLI.
export default defineConfig({
  app: {
    command: "python3 -m http.server {port} --bind 127.0.0.1 --directory docs",
    url: "http://127.0.0.1:{port}",
  },
  coverage: { include: ["src/**", "templates/**"] },
  playwright: { workers: 3 },
  // The `cli` flows run the built CLI, which git doesn't keep.
  prove: { build: "npm run build" },
});
