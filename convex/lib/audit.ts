import type { Infer } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { auditMetadata } from "./validators";

type AuditTarget = Doc<"auditLogs">["targetType"];

/**
 * Records a security-relevant action. Metadata must be small and
 * non-sensitive: IDs, statuses and reasons, never emails, names, free text
 * or secrets.
 */
export async function writeAudit(
  ctx: Pick<MutationCtx, "db">,
  entry: {
    actorId: Id<"users"> | undefined;
    action: string;
    targetType: AuditTarget;
    targetId: string;
    metadata?: Infer<typeof auditMetadata>;
  },
): Promise<void> {
  await ctx.db.insert("auditLogs", { ...entry, createdAt: Date.now() });
}
