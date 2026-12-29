// Content-Security-Policy for every page, built per request in proxy.ts.
//
// Scripts: only those carrying this request's nonce, plus what they load
// ('strict-dynamic'), so injected markup cannot run script. Next.js and
// Clerk's <ClerkProvider dynamic> add the nonce to their own tags.
// Connections: this app, Clerk's Frontend API for this instance, and the
// Convex deployment (HTTP and WebSocket). Nothing else is reachable.
//
// One deliberate relaxation: style-src allows 'unsafe-inline' because
// Clerk's components inject their styles at runtime without a nonce. Inline
// styles cannot run script; scripts stay nonce-only.

// Clerk Protect (fraud and bot detection) probes its hosts on several ports,
// so Clerk's own policy allows any port there. Its script needs no entry:
// it is loaded by Clerk's nonced script ('strict-dynamic').
const CLERK_PROTECT = "https://*.protect.clerk.com";
const CLERK_PROTECT_CONNECT = `${CLERK_PROTECT}:*`;

export type CspOptions = {
  nonce: string;
  /** NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY; the Frontend API host is encoded in it. */
  clerkPublishableKey: string | undefined;
  /** NEXT_PUBLIC_CONVEX_URL. */
  convexUrl: string | undefined;
  /** React needs eval in development for its debugging stacks only. */
  development: boolean;
};

/** Decodes the Clerk Frontend API host from a publishable key, or null. */
export function clerkFrontendApi(publishableKey: string | undefined) {
  const match = /^pk_(test|live)_([A-Za-z0-9+/=_-]+)$/.exec(
    publishableKey ?? "",
  );
  if (!match) return null;
  let decoded: string;
  try {
    decoded = atob(match[2]!.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
  const host = decoded.replace(/\$$/, "");
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) ? `https://${host}` : null;
}

/** The Convex deployment's HTTP origin and its WebSocket twin, or []. */
function convexOrigins(convexUrl: string | undefined): string[] {
  if (!convexUrl) return [];
  let url: URL;
  try {
    url = new URL(convexUrl);
  } catch {
    return [];
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return [];
  const ws = url.protocol === "https:" ? "wss:" : "ws:";
  return [url.origin, `${ws}//${url.host}`];
}

export function buildCsp({
  nonce,
  clerkPublishableKey,
  convexUrl,
  development,
}: CspOptions): string {
  const clerk = clerkFrontendApi(clerkPublishableKey);
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(development ? ["'unsafe-eval'"] : []),
    ],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "https://img.clerk.com"],
    "font-src": ["'self'"],
    "connect-src": [
      "'self'",
      ...(clerk ? [clerk] : []),
      ...convexOrigins(convexUrl),
      CLERK_PROTECT_CONNECT,
    ],
    // Clerk's bot protection: Cloudflare Turnstile on sign-up, and Clerk
    // Protect's frames.
    "frame-src": ["https://challenges.cloudflare.com", CLERK_PROTECT],
    "worker-src": ["'self'", "blob:"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
  };
  const policy = Object.entries(directives).map(
    ([name, values]) => `${name} ${values.join(" ")}`,
  );
  // Only when the backend is https too: upgrading would break a production
  // build run locally against Convex on http://127.0.0.1.
  if (!development && convexUrl?.startsWith("https://")) {
    policy.push("upgrade-insecure-requests");
  }
  return policy.join("; ");
}

/** 16 random bytes, base64: unpredictable and safe inside an HTML attribute. */
export function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
