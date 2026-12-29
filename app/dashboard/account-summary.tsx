"use client";

import { SignOutButton, UserButton } from "@clerk/nextjs";
import { useCurrentUser } from "@/components/providers/current-user-provider";
import { Button } from "@/components/ui/button";

// Placeholder account panel; the full dashboard is built in later phases.
export function AccountSummary() {
  const state = useCurrentUser();

  return (
    <section aria-live="polite" className="flex flex-col gap-4">
      {state.status === "loading" && (
        <p className="text-muted-foreground">Setting up your account…</p>
      )}
      {state.status === "signed-out" && (
        <p className="text-destructive">
          Convex did not accept your session. Try signing out and in again.
        </p>
      )}
      {state.status === "error" && (
        <div className="flex items-center gap-3">
          <p className="text-destructive">
            We couldn&apos;t set up your account.
          </p>
          <Button variant="outline" onClick={state.retry}>
            Try again
          </Button>
        </div>
      )}
      {state.status === "ready" && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Name</dt>
          <dd>{state.user.name}</dd>
          <dt className="text-muted-foreground">Email</dt>
          <dd>{state.user.email ?? "Not provided"}</dd>
          <dt className="text-muted-foreground">Email verified</dt>
          <dd>{state.user.emailVerified ? "Yes" : "No"}</dd>
          <dt className="text-muted-foreground">Role</dt>
          <dd>{state.user.role === "admin" ? "Administrator" : "Member"}</dd>
          <dt className="text-muted-foreground">Trusted lender</dt>
          <dd>{state.user.isTrusted ? "Yes" : "No"}</dd>
        </dl>
      )}
      <div className="flex items-center gap-3">
        <UserButton />
        <SignOutButton>
          <Button variant="outline">Sign out</Button>
        </SignOutButton>
      </div>
    </section>
  );
}
