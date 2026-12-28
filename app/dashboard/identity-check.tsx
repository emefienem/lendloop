"use client";

import { SignOutButton, UserButton } from "@clerk/nextjs";
import {
  Authenticated,
  AuthLoading,
  Unauthenticated,
  useQuery,
} from "convex/react";
import { api } from "@/convex/_generated/api";
import { Button } from "@/components/ui/button";

export function IdentityCheck() {
  return (
    <section aria-live="polite" className="flex flex-col gap-3">
      <AuthLoading>
        <p className="text-muted-foreground">Connecting to Convex…</p>
      </AuthLoading>
      <Unauthenticated>
        <p className="text-destructive">
          Signed in to Clerk, but Convex rejected the session token. Check that
          Clerk&apos;s Convex integration is active and CLERK_JWT_ISSUER_DOMAIN
          matches the Clerk Frontend API URL.
        </p>
      </Unauthenticated>
      <Authenticated>
        <ViewerIdentity />
      </Authenticated>
      <div className="flex items-center gap-3">
        <UserButton />
        <SignOutButton>
          <Button variant="outline">Sign out</Button>
        </SignOutButton>
      </div>
    </section>
  );
}

const MISSING_CLAIM = "Not in session token";

function ViewerIdentity() {
  const identity = useQuery(api.users.viewerIdentity);
  if (identity === undefined) {
    return <p className="text-muted-foreground">Loading identity…</p>;
  }
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted-foreground">Convex subject</dt>
      <dd className="font-mono">{identity.subject}</dd>
      <dt className="text-muted-foreground">Name</dt>
      <dd>{identity.name ?? MISSING_CLAIM}</dd>
      <dt className="text-muted-foreground">Email</dt>
      <dd>{identity.email ?? MISSING_CLAIM}</dd>
      <dt className="text-muted-foreground">Email verified</dt>
      <dd>
        {identity.emailVerified === null
          ? MISSING_CLAIM
          : identity.emailVerified
            ? "Yes"
            : "No"}
      </dd>
    </dl>
  );
}
