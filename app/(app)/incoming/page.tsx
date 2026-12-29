import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import Link from "next/link";
import { PageHeader } from "@/components/page-header";
import { cn } from "@/lib/utils";
import { IncomingRequests } from "./incoming-requests";

export const metadata: Metadata = { title: "Incoming requests" };

export default async function IncomingRequestsPage({
  searchParams,
}: PageProps<"/incoming">) {
  await auth.protect();
  const { view } = await searchParams;
  const showAll = view === "all";

  return (
    <>
      <PageHeader
        title="Incoming requests"
        description="Requests to borrow your tools."
      />
      <nav aria-label="Request filter" className="mb-6">
        <ul className="flex gap-2">
          {[
            { href: "/incoming", label: "Pending", active: !showAll },
            { href: "/incoming?view=all", label: "All", active: showAll },
          ].map(({ href, label, active }) => (
            <li key={label}>
              <Link
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "block rounded-full border px-3 py-1.5 text-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <IncomingRequests showAll={showAll} />
    </>
  );
}
