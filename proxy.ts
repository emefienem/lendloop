import { clerkMiddleware } from "@clerk/nextjs/server";

// Clerk's middleware attaches the session to each request so `auth()` works
// in pages, route handlers and Server Functions. It makes no access
// decisions: each protected page calls `auth.protect()` itself (enforced by
// tests/unit/route-protection.test.ts), and Convex functions authorize every
// data access independently.
export default clerkMiddleware();

export const config = {
  matcher: [
    // Skip Next.js internals and static files unless found in search params.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
