import {
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  type ToolCategory,
  type ToolCondition,
} from "@/convex/lib/validators";

// Display labels. Typed as complete records, so adding a category or
// condition in convex/lib/validators.ts fails to compile until it has a label.

export const CATEGORY_LABELS: Record<ToolCategory, string> = {
  power_tools: "Power tools",
  garden: "Garden",
  kitchen: "Kitchen",
  camping: "Camping",
  other: "Other",
};

export const CONDITION_LABELS: Record<ToolCondition, string> = {
  new: "New",
  good: "Good",
  fair: "Fair",
  worn: "Worn",
};

export const CATEGORY_OPTIONS = TOOL_CATEGORIES.map((value) => ({
  value,
  label: CATEGORY_LABELS[value],
}));

export const CONDITION_OPTIONS = TOOL_CONDITIONS.map((value) => ({
  value,
  label: CONDITION_LABELS[value],
}));

export function isToolCategory(value: unknown): value is ToolCategory {
  return (TOOL_CATEGORIES as readonly unknown[]).includes(value);
}

export function isToolCondition(value: unknown): value is ToolCondition {
  return (TOOL_CONDITIONS as readonly unknown[]).includes(value);
}
