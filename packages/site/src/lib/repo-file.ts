import path from "node:path";

const REPO_ROOT = path.resolve(process.cwd(), "../..");

const SITE_ROOT_CHECK = path.resolve(process.cwd(), "packages/site");

export const resolveRepoFile = (relativePath: string): string => {
  const fromCwd = path.resolve(process.cwd(), relativePath);

  if (process.cwd().endsWith(path.join("packages", "site"))) {
    return path.resolve(REPO_ROOT, relativePath);
  }

  if (SITE_ROOT_CHECK.length > 0) {
    return fromCwd;
  }

  return fromCwd;
};
