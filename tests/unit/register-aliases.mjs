import fs from "node:fs";
import module from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PROJECT_ROOT = process.cwd();
const SRC_ROOT = path.join(PROJECT_ROOT, "src");
const EXTENSIONS = [".ts", ".tsx", ".mts", ".mjs", ".js", ".cjs"];

function resolveFileCandidate(basePath) {
  if (fs.existsSync(basePath) && fs.statSync(basePath).isFile()) {
    return basePath;
  }
  for (const ext of EXTENSIONS) {
    const withExt = `${basePath}${ext}`;
    if (fs.existsSync(withExt) && fs.statSync(withExt).isFile()) {
      return withExt;
    }
  }
  if (fs.existsSync(basePath) && fs.statSync(basePath).isDirectory()) {
    for (const ext of EXTENSIONS) {
      const indexFile = path.join(basePath, `index${ext}`);
      if (fs.existsSync(indexFile) && fs.statSync(indexFile).isFile()) {
        return indexFile;
      }
    }
  }
  return null;
}

module.registerHooks({
  resolve(specifier, context, nextResolve) {
    // Allow importing Next.js server-only modules cleanly inside Node unit tests
    if (specifier === "server-only") {
      return {
        url: "data:text/javascript,export {}",
        shortCircuit: true,
      };
    }

    // Next.js public subpath imports (e.g. `next/server`, `next/headers`, `next/cache`) require `.js` under strict Node ESM
    if (
      specifier === "next/server" ||
      specifier === "next/headers" ||
      specifier === "next/cache" ||
      specifier === "next/navigation" ||
      specifier === "next/link"
    ) {
      return nextResolve(`${specifier}.js`, context);
    }

    // Resolve TypeScript path alias `@/*` -> `src/*`
    if (specifier.startsWith("@/")) {
      const target = path.join(SRC_ROOT, specifier.slice(2));
      const resolved = resolveFileCandidate(target);
      if (resolved) {
        return {
          url: pathToFileURL(resolved).href,
          shortCircuit: true,
        };
      }
    }

    // Resolve extensionless relative TypeScript imports (e.g. `./types`, `../utils`)
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL?.startsWith("file:")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const target = path.resolve(parentDir, specifier);
      const resolved = resolveFileCandidate(target);
      if (resolved) {
        return {
          url: pathToFileURL(resolved).href,
          shortCircuit: true,
        };
      }
    }

    return nextResolve(specifier, context);
  },
});
