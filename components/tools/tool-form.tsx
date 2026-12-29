"use client";

import { useState, type FormEvent } from "react";
import {
  lockedFields,
  TOOL_LIMITS,
  validateToolInput,
  type ToolActivity,
  type ToolInput,
} from "@/convex/lib/toolRules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/errors";
import {
  CATEGORY_OPTIONS,
  CONDITION_OPTIONS,
  isToolCategory,
  isToolCondition,
} from "@/lib/tool-labels";

type Draft = {
  name: string;
  category: ToolInput["category"] | "";
  condition: ToolInput["condition"] | "";
  description: string;
};

type FieldErrors = Partial<Record<keyof ToolInput, string>>;
const FIELD_ORDER = ["name", "category", "condition", "description"] as const;

const EMPTY: Draft = { name: "", category: "", condition: "", description: "" };
const IDLE: ToolActivity = {
  hasPendingRequests: false,
  hasOutstandingLoan: false,
};

/**
 * Create/edit form. Uses the same validation and lock rules as the server
 * (convex/lib/toolRules) for immediate feedback; the server checks again.
 */
export function ToolForm({
  initial,
  activity = IDLE,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: ToolInput;
  activity?: ToolActivity;
  submitLabel: string;
  onSubmit: (input: ToolInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial ?? EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const locked = lockedFields(activity);

  function update<K extends keyof Draft>(field: K, value: Draft[K]) {
    setDraft((d) => ({ ...d, [field]: value }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);

    // Check everything, then focus the first problem in page order. The
    // text check doesn't depend on category or condition, so stand-ins are
    // used for it while those are still unset.
    const text = validateToolInput({
      ...draft,
      category: isToolCategory(draft.category) ? draft.category : "other",
      condition: isToolCondition(draft.condition) ? draft.condition : "good",
    });
    const nextErrors: FieldErrors = {
      ...(!text.ok && { [text.field]: text.message }),
      ...(!isToolCategory(draft.category) && {
        category: "Choose a category.",
      }),
      ...(!isToolCondition(draft.condition) && {
        condition: "Choose a condition.",
      }),
    };
    const first = FIELD_ORDER.find((field) => nextErrors[field]);
    if (!text.ok || first !== undefined) {
      setErrors(nextErrors);
      if (first !== undefined) focusField(first);
      return;
    }
    const result = text;

    setSubmitting(true);
    try {
      await onSubmit(result.value);
    } catch (error) {
      setFormError(errorMessage(error));
      setSubmitting(false);
    }
  }

  const describedBy = (field: keyof ToolInput, ...extra: string[]) =>
    [
      errors[field] ? `${field}-error` : null,
      locked[field] ? `${field}-locked` : null,
      ...extra,
    ]
      .filter(Boolean)
      .join(" ") || undefined;

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      noValidate
      className="flex max-w-xl flex-col gap-5"
    >
      {formError && (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </p>
      )}

      <div className="flex flex-col gap-2">
        <Label htmlFor="name">Name</Label>
        <Input
          id="name"
          value={draft.name}
          onChange={(e) => update("name", e.target.value)}
          maxLength={TOOL_LIMITS.name.max}
          required
          disabled={locked.name !== undefined}
          aria-invalid={errors.name ? true : undefined}
          aria-describedby={describedBy("name")}
          autoComplete="off"
        />
        <FieldNote
          id="name-locked"
          text={locked.name && `Locked while ${locked.name}.`}
        />
        <FieldError id="name-error" text={errors.name} />
      </div>

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="category">Category</Label>
          <Select
            value={draft.category}
            onValueChange={(value) =>
              isToolCategory(value) && update("category", value)
            }
            disabled={locked.category !== undefined}
          >
            <SelectTrigger
              id="category"
              className="w-full"
              aria-invalid={errors.category ? true : undefined}
              aria-describedby={describedBy("category")}
            >
              <SelectValue placeholder="Choose a category" />
            </SelectTrigger>
            <SelectContent>
              {CATEGORY_OPTIONS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldNote
            id="category-locked"
            text={locked.category && `Locked while ${locked.category}.`}
          />
          <FieldError id="category-error" text={errors.category} />
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="condition">Condition</Label>
          <Select
            value={draft.condition}
            onValueChange={(value) =>
              isToolCondition(value) && update("condition", value)
            }
            disabled={locked.condition !== undefined}
          >
            <SelectTrigger
              id="condition"
              className="w-full"
              aria-invalid={errors.condition ? true : undefined}
              aria-describedby={describedBy("condition")}
            >
              <SelectValue placeholder="Choose a condition" />
            </SelectTrigger>
            <SelectContent>
              {CONDITION_OPTIONS.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldNote
            id="condition-locked"
            text={locked.condition && `Locked while ${locked.condition}.`}
          />
          <FieldError id="condition-error" text={errors.condition} />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="description">Short description</Label>
        <Textarea
          id="description"
          value={draft.description}
          onChange={(e) => update("description", e.target.value)}
          maxLength={TOOL_LIMITS.description.max}
          rows={5}
          required
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={describedBy("description", "description-count")}
        />
        <p id="description-count" className="text-xs text-muted-foreground">
          {draft.description.length} / {TOOL_LIMITS.description.max} characters
        </p>
        <FieldError id="description-error" text={errors.description} />
      </div>

      <div className="flex gap-3">
        <Button type="submit" disabled={submitting}>
          {submitting ? "Saving…" : submitLabel}
        </Button>
        <Button
          type="button"
          variant="outline"
          onClick={onCancel}
          disabled={submitting}
        >
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Moves keyboard and screen-reader focus to the field that needs fixing. */
function focusField(id: string) {
  document.getElementById(id)?.focus();
}

function FieldError({ id, text }: { id: string; text?: string }) {
  if (!text) return null;
  return (
    <p id={id} className="text-sm text-destructive">
      {text}
    </p>
  );
}

function FieldNote({ id, text }: { id: string; text?: string | false }) {
  if (!text) return null;
  return (
    <p id={id} className="text-xs text-muted-foreground">
      {text}
    </p>
  );
}
