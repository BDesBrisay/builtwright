import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { toPosix } from "../discover.js";
import { UserError } from "./project.js";

export function git(cwd: string, args: string[], input?: string): string | undefined {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, input });
  return result.status === 0 ? result.stdout : undefined;
}

const lines = (text: string | undefined) => (text ?? "").split("\n").filter(Boolean);

/**
 * The commit this change branched from. `--base`, then `BUILTWRIGHT_BASE`, then the PR's base
 * branch in GitHub Actions, then the remote's default branch, then main or master.
 */
function findBase(cwd: string, explicit?: string): { ref: string; sha: string } | undefined {
  const candidates = [
    explicit,
    process.env.BUILTWRIGHT_BASE,
    process.env.GITHUB_BASE_REF && `origin/${process.env.GITHUB_BASE_REF}`,
    git(cwd, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"])?.trim(),
    "origin/main",
    "origin/master",
    "main",
    "master",
  ].filter((ref): ref is string => !!ref);
  for (const ref of candidates) {
    const sha = git(cwd, ["merge-base", "HEAD", ref])?.trim();
    if (sha) return { ref, sha };
    if (ref === explicit)
      throw new UserError(`Can't find the base "${ref}". Fetch it, or pass another --base.`);
  }
  return undefined;
}

export type Changes = {
  gitRoot: string;
  base?: { ref: string; sha: string };
  /** Changed since the base, committed or not, relative to `root`. Includes deletions. */
  files: string[];
  /** The commit messages since the base. */
  messages: string;
};

export function changesSince(root: string, explicitBase?: string): Changes | undefined {
  const gitRoot = git(root, ["rev-parse", "--show-toplevel"])?.trim();
  if (!gitRoot) return undefined;
  const hasHead = git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]) !== undefined;
  const base = hasHead ? findBase(root, explicitBase) : undefined;
  const fromGitRoot = [
    ...lines(git(gitRoot, ["diff", "--name-only", base?.sha ?? (hasHead ? "HEAD" : "--cached")])),
    ...lines(git(gitRoot, ["ls-files", "--others", "--exclude-standard"])),
  ];
  const files = [...new Set(fromGitRoot.map((file) => toPosix(relative(root, join(gitRoot, file)))))].sort();
  const messages = base ? (git(root, ["log", "--format=%B", `${base.sha}..HEAD`]) ?? "") : "";
  return { gitRoot, ...(base ? { base } : {}), files, messages };
}

/** A hash of these files' current contents; deleted files, and folders (or links to them), count as empty. */
export function fingerprint(root: string, files: readonly string[]): string {
  const hash = createHash("sha1");
  for (const file of [...files].sort()) {
    const path = join(root, file);
    hash.update(`${file}\0`);
    if (statSync(path, { throwIfNoEntry: false })?.isFile()) hash.update(readFileSync(path));
    hash.update("\0");
  }
  return hash.digest("hex");
}

/** A file's content at a commit, relative to `root`. */
export function showAt(root: string, sha: string, file: string): string | undefined {
  return git(root, ["show", `${sha}:./${file}`]);
}
