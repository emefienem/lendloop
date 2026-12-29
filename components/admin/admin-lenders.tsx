"use client";

import { useMutation, usePaginatedQuery } from "convex/react";
import { api } from "@/convex/_generated/api";
import { ConfirmButton } from "@/components/confirm-button";
import { ErrorBoundary } from "@/components/error-boundary";
import { RequestList } from "@/components/requests/request-list";
import { StateMessage } from "@/components/state-message";
import { TrustedLenderBadge } from "@/components/tools/tool-card";
import { Badge } from "@/components/ui/badge";
import { formatTimestamp } from "@/lib/format";
import { AdminError } from "./admin-shell";

export function AdminLenders() {
  return (
    <ErrorBoundary
      fallback={(_e, reset) => <AdminError reset={reset} what="members" />}
    >
      <Members />
    </ErrorBoundary>
  );
}

function Members() {
  const setTrusted = useMutation(api.admin.setTrusted);
  const { results, status, loadMore } = usePaginatedQuery(
    api.admin.listUsers,
    {},
    { initialNumItems: 25 },
  );

  return (
    <>
      <p className="mb-4 max-w-prose text-sm text-muted-foreground">
        Trusted lenders get a badge on their listings. Roles can only be changed
        by an operator from the Convex CLI.
      </p>
      <RequestList
        status={status}
        results={results}
        loadMore={loadMore}
        empty={<StateMessage title="No members yet." />}
        renderItem={(user) => (
          <article className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <h3 className="font-medium break-words">{user.name}</h3>
              <div className="flex flex-wrap gap-2">
                {user.role === "admin" && <Badge>Administrator</Badge>}
                {user.isTrusted && <TrustedLenderBadge />}
              </div>
            </div>
            <p className="break-all text-muted-foreground">
              {user.email ?? "No email"} ·{" "}
              {user.emailVerified ? "verified" : "not verified"}
            </p>
            <p className="text-muted-foreground">
              {user.liveListings > 50 ? "50+" : user.liveListings} live{" "}
              {user.liveListings === 1 ? "listing" : "listings"} · Joined{" "}
              {formatTimestamp(user.createdAt)}
            </p>
            <div>
              <ConfirmButton
                variant={user.isTrusted ? "outline" : "default"}
                label={
                  user.isTrusted
                    ? "Remove trusted status"
                    : "Mark as trusted lender"
                }
                srLabel={user.name}
                title={
                  user.isTrusted
                    ? "Remove trusted status?"
                    : "Mark as a trusted lender?"
                }
                description={
                  user.isTrusted
                    ? `${user.name}'s listings will no longer show the trusted lender badge.`
                    : `${user.name}'s listings will show a trusted lender badge to members.`
                }
                cancelLabel="Go back"
                confirmLabel={user.isTrusted ? "Remove status" : "Mark trusted"}
                pendingLabel="Saving…"
                successMessage={
                  user.isTrusted
                    ? "Trusted status removed."
                    : "Marked as trusted lender."
                }
                onConfirm={() =>
                  setTrusted({ userId: user._id, trusted: !user.isTrusted })
                }
              />
            </div>
          </article>
        )}
      />
    </>
  );
}
