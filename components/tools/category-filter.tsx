import Link from "next/link";
import type { ToolCategory } from "@/convex/lib/validators";
import { CATEGORY_OPTIONS } from "@/lib/tool-labels";
import { cn } from "@/lib/utils";

const OPTIONS = [{ value: undefined, label: "All" }, ...CATEGORY_OPTIONS];

/** Category links; the selection lives in the URL so it can be shared. */
export function CategoryFilter({ selected }: { selected?: ToolCategory }) {
  return (
    <nav aria-label="Filter by category" className="mb-6 -mx-1 overflow-x-auto">
      <ul className="flex min-w-max gap-2 px-1">
        {OPTIONS.map(({ value, label }) => {
          const active = value === selected;
          return (
            <li key={label}>
              <Link
                href={value ? `/tools?category=${value}` : "/tools"}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "block rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                )}
              >
                {label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
