"use client";

import { useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Brand } from "./brand";

export function PublicHeader() {
  // Signed-out is the default so the call to action is visible immediately,
  // before Clerk has loaded.
  const { isLoaded, isSignedIn } = useAuth();
  const signedIn = isLoaded && isSignedIn;

  return (
    <header className="border-b">
      <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4">
        <Brand />
        <nav aria-label="Main" className="flex items-center gap-2">
          <Link
            href="#tools"
            className="hidden rounded-md px-3 py-2 text-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none sm:inline-block"
          >
            Available tools
          </Link>
          <Button asChild size="lg">
            {signedIn ? (
              <Link href="/dashboard">Go to dashboard</Link>
            ) : (
              <Link href="/sign-in">Sign in to lend or borrow</Link>
            )}
          </Button>
        </nav>
      </div>
    </header>
  );
}
