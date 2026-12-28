import Link from "next/link";
import { Button } from "@/components/ui/button";

// Placeholder until the public landing page is built in Phase 5.
export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col justify-center gap-4 px-4">
      <h1 className="text-3xl font-semibold tracking-tight">LendLoop</h1>
      <p className="text-muted-foreground">
        Borrow what you need. Lend what you don&apos;t.
      </p>
      <div>
        <Button asChild>
          <Link href="/dashboard">Sign in to lend or borrow</Link>
        </Button>
      </div>
    </main>
  );
}
