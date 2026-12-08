/**
 * Resolve extensionless TypeScript imports (and `@/` aliases) so Node's
 * built-in type stripping can load the app's source in unit tests.
 * No extra dependencies — used only by `npm test`.
 */
import { statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function isFile(candidate) {
  try {
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

function resolveAsTypeScript(absBase) {
  const candidates = [
    absBase,
    `${absBase}.ts`,
    `${absBase}.tsx`,
    `${absBase}.mts`,
    path.join(absBase, "index.ts"),
    path.join(absBase, "index.tsx"),
  ];
  for (const candidate of candidates) {
    if (isFile(candidate)) return candidate;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  const parent = context.parentURL ? fileURLToPath(context.parentURL) : null;
  let abs = null;
  if (specifier.startsWith("@/")) {
    abs = path.join(root, "src", specifier.slice(2));
  } else if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    parent
  ) {
    abs = path.resolve(path.dirname(parent), specifier);
  }
  if (abs) {
    const file = resolveAsTypeScript(abs);
    if (file) {
      return nextResolve(pathToFileURL(file).href, context);
    }
  }
  return nextResolve(specifier, context);
}
