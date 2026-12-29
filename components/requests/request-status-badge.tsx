import type { RequestStatus } from "@/convex/lib/validators";
import { Badge } from "@/components/ui/badge";

const LABELS: Record<RequestStatus, string> = {
  pending: "Pending",
  approved: "Approved",
  declined: "Declined",
  cancelled: "Cancelled",
};

const VARIANTS: Record<
  RequestStatus,
  "default" | "secondary" | "outline" | "destructive"
> = {
  pending: "outline",
  approved: "default",
  declined: "destructive",
  cancelled: "secondary",
};

export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  return <Badge variant={VARIANTS[status]}>{LABELS[status]}</Badge>;
}
