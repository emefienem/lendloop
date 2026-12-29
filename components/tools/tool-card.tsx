import { ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import type { ToolCategory, ToolCondition } from "@/convex/lib/validators";
import { Badge } from "@/components/ui/badge";
import { CATEGORY_LABELS, CONDITION_LABELS } from "@/lib/tool-labels";

export type ToolCardData = {
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
};

/**
 * A tool summary. All text is user-generated and rendered as plain text
 * (React escapes it); line breaks are preserved with CSS, not HTML.
 */
export function ToolCard({
  tool,
  badges,
  footer,
}: {
  tool: ToolCardData;
  badges?: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <article className="flex h-full flex-col rounded-lg border p-4">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-medium break-words">{tool.name}</h3>
        <Badge variant="secondary" className="shrink-0">
          {CATEGORY_LABELS[tool.category]}
        </Badge>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Condition: {CONDITION_LABELS[tool.condition]}
      </p>
      <p className="mt-3 line-clamp-4 text-sm break-words whitespace-pre-line">
        {tool.description}
      </p>
      {badges && <div className="mt-3 flex flex-wrap gap-2">{badges}</div>}
      {footer && <div className="mt-auto pt-4">{footer}</div>}
    </article>
  );
}

export function TrustedLenderBadge() {
  return (
    <Badge variant="outline" className="gap-1">
      <ShieldCheck className="size-3.5" aria-hidden="true" />
      Trusted lender
    </Badge>
  );
}
