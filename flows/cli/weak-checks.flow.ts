import { defineFlow, expect } from "proofwright";
import type { Project } from "../project";

const flow = (title: string, name: string, body: string) => `import { defineFlow, expect } from "proofwright";
export default defineFlow({
  title: "${title}",
  run: async ({ page, check }) => {
    await check("${name}", async () => { ${body} }, { shot: false });
  },
});
`;
const LIST = 'await expect(page.getByRole("heading")).toBeVisible();';

export default defineFlow<{ project: Project }>({
  title: "Find checks that don't prove what they claim",
  run: async ({ check, parent: { project } }) => {
    project.write("flows/todos/trees.flow.ts", flow("Trees", "trees line the street", LIST));
    project.write("flows/todos/houses.flow.ts", flow("Houses", "there's a row of houses", LIST));
    project.write("flows/todos/empty.flow.ts", flow("Nothing", "it works", "await page.title();"));
    await check(
      "`check` names flows that do the same thing under different names",
      async () => {
        const { out } = await project.proofwright("check");
        expect(out).toContain(
          "flows/todos/houses.flow.ts, flows/todos/trees.flow.ts do exactly the same thing under different names",
        );
      },
      { shot: false },
    );
    await check(
      "`run` names a check that passed without asserting anything",
      async () => {
        const { out } = await project.proofwright("run", "todos/empty", "todos/trees");
        expect(out).toContain('The check "it works" passed without asserting anything');
        expect(out).not.toContain('"trees line the street" passed without');
      },
      { shot: false },
    );
  },
});
