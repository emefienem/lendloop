"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { ErrorBoundary } from "@/components/error-boundary";
import { StateMessage } from "@/components/state-message";
import { ToolForm } from "@/components/tools/tool-form";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

export function EditListing({ toolId }: { toolId: string }) {
  return (
    <ErrorBoundary
      fallback={() => (
        // Malformed IDs, other people's tools and deleted tools all land
        // here; the server returns the same error for each.
        <StateMessage
          tone="error"
          title="Listing not found."
          description="It may have been removed, or it isn't yours to edit."
          action={
            <Button asChild variant="outline">
              <Link href="/listings">Back to my listings</Link>
            </Button>
          }
        />
      )}
    >
      {/* The route segment is untrusted text; Convex validates it as an ID. */}
      <EditForm toolId={toolId as Id<"tools">} />
    </ErrorBoundary>
  );
}

function EditForm({ toolId }: { toolId: Id<"tools"> }) {
  const router = useRouter();
  const tool = useQuery(api.tools.getMine, { toolId });
  const update = useMutation(api.tools.update);

  if (tool === undefined) {
    return <Skeleton aria-label="Loading listing" className="h-96 max-w-xl" />;
  }

  return (
    <ToolForm
      initial={{
        name: tool.name,
        category: tool.category,
        condition: tool.condition,
        description: tool.description,
      }}
      activity={{
        hasPendingRequests: tool.hasPendingRequests,
        hasOutstandingLoan: tool.hasOutstandingLoan,
      }}
      submitLabel="Save changes"
      onCancel={() => router.push("/listings")}
      onSubmit={async (input) => {
        await update({ toolId, ...input });
        toast.success("Listing updated.");
        router.push("/listings");
      }}
    />
  );
}
