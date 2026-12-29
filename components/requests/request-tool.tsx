"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import { DEFAULT_TIME_ZONE } from "@/convex/lib/config";
import { addDays, calendarDateIn, rangesOverlap } from "@/convex/lib/dates";
import {
  latestEndDate,
  normalizeRequestMessage,
  REQUEST_LIMITS,
  validateRequestDates,
} from "@/convex/lib/requestRules";
import { ErrorBoundary } from "@/components/error-boundary";
import { PageHeader } from "@/components/page-header";
import { StateMessage } from "@/components/state-message";
import { ToolCard, TrustedLenderBadge } from "@/components/tools/tool-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import { formatDateRange } from "@/lib/format";

export function RequestTool({ toolId }: { toolId: string }) {
  return (
    <ErrorBoundary
      fallback={() => (
        <StateMessage
          tone="error"
          title="This tool isn't available."
          description="It may have been paused or removed by its owner."
          action={
            <Button asChild variant="outline">
              <Link href="/tools">Back to browse</Link>
            </Button>
          }
        />
      )}
    >
      {/* The route segment is untrusted text; Convex validates it as an ID. */}
      <RequestToolView toolId={toolId as Id<"tools">} />
    </ErrorBoundary>
  );
}

function RequestToolView({ toolId }: { toolId: Id<"tools"> }) {
  const data = useQuery(api.tools.getForRequest, { toolId });

  if (data === undefined) {
    return <Skeleton aria-label="Loading tool" className="h-96 w-full" />;
  }
  const { tool, bookedRanges, myPendingRanges } = data;

  return (
    <>
      <PageHeader title="Request to borrow" />
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="flex flex-col gap-4">
          <ToolCard
            tool={tool}
            badges={tool.ownerIsTrusted ? <TrustedLenderBadge /> : undefined}
          />
          <section
            aria-labelledby="booked-heading"
            className="rounded-lg border p-4"
          >
            <h2 id="booked-heading" className="text-sm font-medium">
              Already booked
            </h2>
            {bookedRanges.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">
                No bookings yet.
              </p>
            ) : (
              <ul className="mt-2 flex flex-col gap-1 text-sm">
                {bookedRanges.map((range) => (
                  <li key={range.start}>
                    {formatDateRange(range.start, range.end)}
                  </li>
                ))}
              </ul>
            )}
            {myPendingRanges.length > 0 && (
              <>
                <h2 className="mt-4 text-sm font-medium">
                  Your pending requests
                </h2>
                <ul className="mt-2 flex flex-col gap-1 text-sm">
                  {myPendingRanges.map((range) => (
                    <li key={range.start}>
                      {formatDateRange(range.start, range.end)}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
        {tool.isOwn ? (
          <StateMessage
            title="This is your listing."
            description="You can't borrow your own tool."
            action={
              <Button asChild variant="outline">
                <Link href="/listings">Go to my listings</Link>
              </Button>
            }
          />
        ) : (
          <RequestForm toolId={toolId} bookedRanges={bookedRanges} />
        )}
      </div>
    </>
  );
}

type Field = "startDate" | "endDate" | "message";

function RequestForm({
  toolId,
  bookedRanges,
}: {
  toolId: Id<"tools">;
  bookedRanges: { start: string; end: string }[];
}) {
  const router = useRouter();
  const create = useMutation(api.requests.create);
  // The server decides "today" in APP_TIMEZONE; this mirrors the default so
  // the pickers start in the right place. The server check is authoritative.
  const [today] = useState(() => calendarDateIn(DEFAULT_TIME_ZONE, Date.now()));
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const clash =
    startDate && endDate && endDate > startDate
      ? bookedRanges.find((range) =>
          rangesOverlap({ start: startDate, end: endDate }, range),
        )
      : undefined;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    const dates = validateRequestDates(startDate, endDate, today);
    if (!dates.ok) {
      setErrors({ [dates.field]: dates.message });
      document.getElementById(dates.field)?.focus();
      return;
    }
    const note = normalizeRequestMessage(message);
    if (!note.ok) {
      setErrors({ message: note.message });
      document.getElementById("message")?.focus();
      return;
    }
    setErrors({});
    setSubmitting(true);
    try {
      await create({
        toolId,
        startDate,
        endDate,
        ...(note.message !== undefined && { message: note.message }),
      });
      toast.success("Request sent. The owner has been notified.");
      router.push("/requests");
    } catch (error) {
      setFormError(errorMessage(error));
      setSubmitting(false);
    }
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      noValidate
      className="flex flex-col gap-5"
    >
      {formError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </p>
      )}
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="startDate">First day</Label>
          <Input
            id="startDate"
            type="date"
            value={startDate}
            min={today}
            max={addDays(today, REQUEST_LIMITS.maxDaysAhead)}
            onChange={(e) => setStartDate(e.target.value)}
            required
            aria-invalid={errors.startDate ? true : undefined}
            aria-describedby={errors.startDate ? "startDate-error" : undefined}
          />
          {errors.startDate && (
            <p id="startDate-error" className="text-sm text-destructive">
              {errors.startDate}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="endDate">Last day</Label>
          <Input
            id="endDate"
            type="date"
            value={endDate}
            min={startDate ? addDays(startDate, 1) : addDays(today, 1)}
            max={startDate ? latestEndDate(startDate) : undefined}
            onChange={(e) => setEndDate(e.target.value)}
            required
            aria-invalid={errors.endDate ? true : undefined}
            aria-describedby={errors.endDate ? "endDate-error" : "endDate-hint"}
          />
          {errors.endDate ? (
            <p id="endDate-error" className="text-sm text-destructive">
              {errors.endDate}
            </p>
          ) : (
            <p id="endDate-hint" className="text-xs text-muted-foreground">
              Up to {REQUEST_LIMITS.maxLoanDays} days, both days included.
            </p>
          )}
        </div>
      </div>
      {clash && (
        <p role="status" className="text-sm text-destructive">
          Those dates overlap an existing booking (
          {formatDateRange(clash.start, clash.end)}).
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Label htmlFor="message">Message to the owner (optional)</Label>
        <Textarea
          id="message"
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          maxLength={REQUEST_LIMITS.messageMax}
          rows={4}
          aria-invalid={errors.message ? true : undefined}
          aria-describedby={
            errors.message ? "message-error message-count" : "message-count"
          }
        />
        <p id="message-count" className="text-xs text-muted-foreground">
          {message.length} / {REQUEST_LIMITS.messageMax} characters
        </p>
        {errors.message && (
          <p id="message-error" className="text-sm text-destructive">
            {errors.message}
          </p>
        )}
      </div>
      <div className="flex gap-3">
        <Button type="submit" disabled={submitting || clash !== undefined}>
          {submitting ? "Sending…" : "Send request"}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={() => router.back()}
          disabled={submitting}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}
