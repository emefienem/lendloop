import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

// Default deny for pages. Clerk 7 deprecates path matching in middleware, so
// each protected route file checks the session itself. This test fails when
// a new page, layout, template or default file outside the public allowlist
// forgets that check.

const APP_DIR = join(process.cwd(), "app");
const ROUTE_FILE = /^(page|layout|template|default)\.(tsx|ts|jsx|js)$/;

// Paths relative to app/, with route groups kept as written.
const PUBLIC_ROUTE_FILES = new Set([
  "layout.tsx", // root layout: renders public and protected pages alike
  "page.tsx", // landing page
  "sign-in/[[...sign-in]]/page.tsx",
  "sign-up/[[...sign-up]]/page.tsx",
]);

function listRouteFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listRouteFiles(path);
    return ROUTE_FILE.test(entry.name) ? [path] : [];
  });
}

const routeFiles = listRouteFiles(APP_DIR).map((path) => ({
  path,
  route: relative(APP_DIR, path).split(sep).join("/"),
}));

describe("page route protection", () => {
  it("finds the public allowlist on disk", () => {
    const routes = routeFiles.map(({ route }) => route);
    for (const route of PUBLIC_ROUTE_FILES) {
      expect(routes).toContain(route);
    }
  });

  const protectedFiles = routeFiles.filter(
    ({ route }) => !PUBLIC_ROUTE_FILES.has(route),
  );

  it("has at least one protected route file", () => {
    expect(protectedFiles.length).toBeGreaterThan(0);
  });

  it.each(protectedFiles)("$route calls auth.protect()", ({ path }) => {
    const source = readFileSync(path, "utf8");
    expect(source).toMatch(/\bawait auth\.protect\(/);
    expect(source).toMatch(
      /import\s*\{[^}]*\bauth\b[^}]*\}\s*from\s*["']@clerk\/nextjs\/server["']/,
    );
  });
});
