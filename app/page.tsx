import { PublicHeader } from "@/components/layout/public-header";
import { PublicToolList } from "@/components/tools/public-tool-list";

export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col">
      <PublicHeader />
      <main id="main" tabIndex={-1} className="focus:outline-none flex-1">
        <section className="mx-auto max-w-5xl px-4 pt-16 pb-12 sm:pt-24">
          <p className="text-sm font-medium text-muted-foreground">LendLoop</p>
          <h1 className="mt-2 max-w-2xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">
            Borrow what you need. Lend what you don&apos;t.
          </h1>
          <p className="mt-4 max-w-xl text-lg text-muted-foreground">
            LendLoop lets neighbours share the tools sitting in their sheds and
            cupboards. List what you own, request what you need for the days you
            need it, and keep track of every loan until it comes home.
          </p>
        </section>

        <section
          id="tools"
          aria-labelledby="tools-heading"
          className="mx-auto max-w-5xl scroll-mt-20 px-4 pb-20"
        >
          <div className="mb-4 flex items-baseline justify-between gap-4">
            <h2
              id="tools-heading"
              className="text-xl font-semibold tracking-tight"
            >
              Available tools
            </h2>
            <p className="text-sm text-muted-foreground">
              Sign in to see details and request one.
            </p>
          </div>
          <PublicToolList />
        </section>
      </main>
      <footer className="border-t">
        <div className="mx-auto max-w-5xl px-4 py-6 text-sm text-muted-foreground">
          LendLoop · A neighbourhood tool library
        </div>
      </footer>
    </div>
  );
}
