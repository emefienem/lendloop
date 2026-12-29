import { describe, expect, it } from "vitest";
import { buildCsp, clerkFrontendApi, generateNonce } from "../../lib/csp";

// "pk_test_" + base64("example-app-12.clerk.accounts.dev$"): a made-up key.
const KEY = `pk_test_${btoa("example-app-12.clerk.accounts.dev$")}`;

function directives(csp: string): Map<string, string[]> {
  return new Map(
    csp.split("; ").map((part) => {
      const [name, ...values] = part.split(" ");
      return [name!, values];
    }),
  );
}

const base = {
  nonce: "abc123==",
  clerkPublishableKey: KEY,
  convexUrl: "https://happy-otter-123.convex.cloud",
  development: false,
};

describe("clerkFrontendApi", () => {
  it("decodes the Frontend API host from a publishable key", () => {
    expect(clerkFrontendApi(KEY)).toBe(
      "https://example-app-12.clerk.accounts.dev",
    );
  });

  it("rejects missing, placeholder and malformed keys", () => {
    expect(clerkFrontendApi(undefined)).toBeNull();
    expect(clerkFrontendApi("pk_test_replace_me")).toBeNull();
    expect(
      clerkFrontendApi(`pk_test_${btoa("evil.com/x; script-src *$")}`),
    ).toBeNull();
    expect(clerkFrontendApi("sk_test_abc")).toBeNull();
  });
});

describe("buildCsp", () => {
  it("allows scripts only by nonce, with no unsafe-inline or eval in production", () => {
    const script = directives(buildCsp(base)).get("script-src");
    expect(script).toEqual(["'self'", "'nonce-abc123=='", "'strict-dynamic'"]);
  });

  it("adds unsafe-eval in development only", () => {
    expect(
      directives(buildCsp({ ...base, development: true })).get("script-src"),
    ).toContain("'unsafe-eval'");
  });

  it("connects only to the app, Clerk, Convex and Clerk Protect", () => {
    expect(directives(buildCsp(base)).get("connect-src")).toEqual([
      "'self'",
      "https://example-app-12.clerk.accounts.dev",
      "https://happy-otter-123.convex.cloud",
      "wss://happy-otter-123.convex.cloud",
      "https://*.protect.clerk.com:*",
    ]);
    expect(
      directives(buildCsp({ ...base, convexUrl: "http://127.0.0.1:3210" })).get(
        "connect-src",
      ),
    ).toContain("ws://127.0.0.1:3210");
  });

  it("locks down objects, framing, base URI and forms", () => {
    const d = directives(buildCsp(base));
    expect(d.get("object-src")).toEqual(["'none'"]);
    expect(d.get("frame-ancestors")).toEqual(["'none'"]);
    expect(d.get("base-uri")).toEqual(["'self'"]);
    expect(d.get("form-action")).toEqual(["'self'"]);
    expect(d.get("default-src")).toEqual(["'self'"]);
  });

  it("upgrades insecure requests only when the backend is https", () => {
    expect(buildCsp(base)).toContain("upgrade-insecure-requests");
    expect(
      buildCsp({ ...base, convexUrl: "http://127.0.0.1:3210" }),
    ).not.toContain("upgrade-insecure-requests");
    expect(buildCsp({ ...base, development: true })).not.toContain(
      "upgrade-insecure-requests",
    );
  });

  it("ignores a Convex URL that is not http(s)", () => {
    expect(
      directives(buildCsp({ ...base, convexUrl: "javascript:alert(1)" })).get(
        "connect-src",
      ),
    ).not.toContain("javascript:");
  });
});

describe("generateNonce", () => {
  it("is 16 random bytes in base64 and differs every time", () => {
    const a = generateNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(generateNonce()).not.toBe(a);
  });
});
