import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Consistent empty, error and info panels. */
export function StateMessage({
  title,
  description,
  action,
  tone = "neutral",
  className,
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  tone?: "neutral" | "error";
  className?: string;
}) {
  return (
    <div
      role={tone === "error" ? "alert" : undefined}
      className={cn(
        "flex flex-col items-start gap-2 rounded-lg border border-dashed px-5 py-8 sm:items-center sm:text-center",
        tone === "error" && "border-destructive/40",
        className,
      )}
    >
      <p className={cn("font-medium", tone === "error" && "text-destructive")}>
        {title}
      </p>
      {description && (
        <p className="max-w-prose text-sm text-muted-foreground">
          {description}
        </p>
      )}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}
