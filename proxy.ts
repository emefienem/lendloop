import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { buildCsp, generateNonce } from "@/lib/csp";

// Clerk's middleware attaches the session to each request so `auth()` works
// in pages, route handlers and Server Functions. It makes no access
// decisions: each protected page calls `auth.protect()` itself (enforced by
// tests/unit/route-protection.test.ts), and Convex functions authorize every
// data access independently.
//
// It also sets a fresh nonce-based Content-Security-Policy (lib/csp.ts) on
// the request, where Next.js and Clerk read the nonce while rendering, and
// on the response, where the browser enforces it.
export default clerkMiddleware((_auth, request) => {
  const nonce = generateNonce();
  const csp = buildCsp({
    nonce,
    clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
    convexUrl: process.env.NEXT_PUBLIC_CONVEX_URL,
    development: process.env.NODE_ENV === "development",
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
