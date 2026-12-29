"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useCurrentUser } from "@/components/providers/current-user-provider";
import { PageHeader } from "@/components/page-header";
import { StateMessage } from "@/components/state-message";
import { cn } from "@/lib/utils";

const SECTIONS = [
  { href: "/admin", label: "Loans" },
  { href: "/admin/listings", label: "Listings" },
  { href: "/admin/lenders", label: "Lenders" },
  { href: "/admin/automation", label: "Automation" },
  { href: "/admin/activity", label: "Activity" },
] as const;

/**
 * Admin frame. Hiding it from non-admins is a courtesy only: every admin
 * Convex function checks the role itself and refuses everyone else.
 */
export function AdminShell({ children }: { children: ReactNode }) {
  const state = useCurrentUser();
  const pathname = usePathname();

  if (state.status !== "ready") return null; // AccountGate shows these states
  if (state.user.role !== "admin") {
    return (
      <StateMessage
        tone="error"
        title="Administrators only."
        description="Your account doesn't have access to this area."
      />
    );
  }

  return (
    <>
      <PageHeader title="Administration" />
      <nav aria-label="Admin sections" className="mb-6 -mx-1 overflow-x-auto">
        <ul className="flex min-w-max gap-2 px-1">
          {SECTIONS.map(({ href, label }) => {
            const active = pathname === href;
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "block rounded-full border px-3 py-1.5 text-sm whitespace-nowrap focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                    active
                      ? "border-primary bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      {children}
    </>
  );
}

export function AdminError({
  reset,
  what,
}: {
  reset: () => void;
  what: string;
}) {
  return (
    <StateMessage
      tone="error"
      title={`We couldn't load ${what}.`}
      description="If this keeps happening, check that your account is still an administrator."
      action={
        <button
          type="button"
          onClick={reset}
          className="rounded-md border px-3 py-1.5 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          Try again
        </button>
      }
    />
  );
}
