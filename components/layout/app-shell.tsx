"use client";

import { UserButton } from "@clerk/nextjs";
import type { ReactNode } from "react";
import { useCurrentUser } from "@/components/providers/current-user-provider";
import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AppNav } from "./app-nav";
import { Brand } from "./brand";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="border-b">
        <div className="mx-auto flex max-w-5xl flex-col gap-2 px-4 py-3 sm:h-16 sm:flex-row sm:items-center sm:gap-6 sm:py-0">
          <div className="flex items-center justify-between">
            <Brand href="/dashboard" />
            <div className="sm:hidden">
              <UserButton />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <AppNav />
          </div>
          <div className="hidden sm:block">
            <UserButton />
          </div>
        </div>
      </header>
      <main
        id="main"
        tabIndex={-1}
        className="focus:outline-none mx-auto w-full max-w-5xl flex-1 px-4 py-8"
      >
        <AccountGate>{children}</AccountGate>
      </main>
    </div>
  );
}

/** Renders the page only once the caller's Convex account exists. */
function AccountGate({ children }: { children: ReactNode }) {
  const state = useCurrentUser();

  switch (state.status) {
    case "ready":
      return children;
    case "loading":
      return (
        <div
          aria-busy="true"
          aria-label="Loading your account"
          className="flex flex-col gap-3"
        >
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-24 w-full" />
        </div>
      );
    case "error":
      return (
        <StateMessage
          tone="error"
          title="We couldn't set up your account."
          description="This is usually temporary."
          action={
            <Button variant="outline" onClick={state.retry}>
              Try again
            </Button>
          }
        />
      );
    case "signed-out":
      return (
        <StateMessage
          tone="error"
          title="Your session wasn't accepted."
          description="Sign out and sign in again to continue."
        />
      );
  }
}
