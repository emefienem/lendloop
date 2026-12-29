import type { LoanPhase } from "@/convex/lib/loanRules";
import { Badge } from "@/components/ui/badge";

const LABELS: Record<LoanPhase, string> = {
  upcoming: "Upcoming",
  ongoing: "On loan",
  overdue: "Overdue",
  returned: "Returned",
  cancelled: "Cancelled",
};

const VARIANTS: Record<
  LoanPhase,
  "default" | "secondary" | "outline" | "destructive"
> = {
  upcoming: "outline",
  ongoing: "default",
  overdue: "destructive",
  returned: "secondary",
  cancelled: "secondary",
};

export function LoanPhaseBadge({ phase }: { phase: LoanPhase }) {
  return <Badge variant={VARIANTS[phase]}>{LABELS[phase]}</Badge>;
}
