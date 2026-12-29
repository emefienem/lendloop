import type { Metadata } from "next";
import Link from "next/link";
import { PublicHeader } from "@/components/layout/public-header";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="flex min-h-dvh flex-col">
      <PublicHeader />
      <main
        id="main"
        tabIndex={-1}
        className="focus:outline-none mx-auto w-full max-w-5xl flex-1 px-4 py-16"
      >
        <h1 className="text-2xl font-semibold tracking-tight">
          We couldn&apos;t find that page.
        </h1>
        <p className="mt-2 max-w-prose text-muted-foreground">
          The link may be mistyped, or the page may have moved.
        </p>
        <Button asChild className="mt-6">
          <Link href="/">Back to LendLoop</Link>
        </Button>
      </main>
    </div>
  );
}
