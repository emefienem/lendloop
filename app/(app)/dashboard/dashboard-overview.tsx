"use client";

import Link from "next/link";
import { useCurrentUser } from "@/components/providers/current-user-provider";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

// Overview for Phase 5; request and loan summaries arrive with those features.
export function DashboardOverview() {
  const state = useCurrentUser();
  if (state.status !== "ready") return null; // AccountGate handles other states
  const { user } = state;

  return (
    <>
      <PageHeader
        title={`Welcome, ${user.name}`}
        description="Share what you own and borrow what you need."
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="rounded-lg border p-5">
          <h2 className="font-medium">Find a tool</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Browse what your neighbours are lending.
          </p>
          <Button asChild variant="outline" className="mt-4">
            <Link href="/tools">Browse tools</Link>
          </Button>
        </section>
        <section className="rounded-lg border p-5">
          <h2 className="font-medium">Lend a tool</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            List something you&apos;re happy to lend.
          </p>
          <Button asChild className="mt-4">
            <Link href="/listings/new">List a tool</Link>
          </Button>
        </section>
      </div>

      <section
        aria-labelledby="account-heading"
        className="mt-8 rounded-lg border p-5"
      >
        <h2 id="account-heading" className="font-medium">
          Your account
        </h2>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Name</dt>
          <dd>{user.name}</dd>
          <dt className="text-muted-foreground">Email</dt>
          <dd className="break-all">
            {user.email ?? "Not provided"}{" "}
            <Badge variant={user.emailVerified ? "secondary" : "outline"}>
              {user.emailVerified ? "Verified" : "Not verified"}
            </Badge>
          </dd>
          <dt className="text-muted-foreground">Role</dt>
          <dd>{user.role === "admin" ? "Administrator" : "Member"}</dd>
          <dt className="text-muted-foreground">Trusted lender</dt>
          <dd>{user.isTrusted ? "Yes" : "No"}</dd>
        </dl>
      </section>
    </>
  );
}
