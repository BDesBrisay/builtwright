// A tiny todo app with sign-in, for the self-test. No dependencies.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const PORT = Number(process.env.PORT ?? 4319);

const page = (title, body) => `<!doctype html>
<html><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px system-ui;margin:40px auto;max-width:480px}li.done span{text-decoration:line-through}</style>
</head><body>${body}</body></html>`;

const login = page(
  "Sign in · Todos",
  `<h1>Sign in</h1>
  <form method="post" action="/login">
    <label>Email <input name="email" type="email" required></label>
    <label>Password <input name="password" type="password" required></label>
    <button>Sign in</button>
  </form>`,
);

// The "legacy" list has a bug the self-test keeps as an expected failure: it never counts.
const todos = (list) =>
  page(
    "Todos",
    `<h1>Todos</h1>
  <p>List: <strong>${list}</strong></p>
  <form id="new"><input placeholder="What needs to be done?" aria-label="New todo"><button>Add</button></form>
  <ul aria-label="Todos"></ul>
  <p role="status" id="count"></p>
  <button id="clear">Clear completed</button>
  <script>const list = ${JSON.stringify(list)};</script>
  <script src="/todos.js"></script>`,
  );

createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const signedIn = /(?:^|;\s*)session=1/.test(req.headers.cookie ?? "");
  const send = (status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "text/html", ...headers });
    res.end(body);
  };
  if (url.pathname === "/login" && req.method === "POST") {
    return send(303, "", { location: "/todos", "set-cookie": "session=1; Path=/" });
  }
  if (url.pathname === "/login") return send(200, login);
  if (url.pathname === "/todos.js") {
    return send(200, readFileSync(new URL("./todos.js", import.meta.url)), {
      "content-type": "text/javascript",
    });
  }
  if (url.pathname === "/" || url.pathname === "/todos") {
    if (!signedIn) return send(303, "", { location: "/login" });
    return send(200, todos(url.searchParams.get("list") ?? "inbox"));
  }
  send(404, page("Not found", "<h1>Not found</h1>"));
}).listen(PORT, () => console.log(`todos on http://localhost:${PORT}`));
