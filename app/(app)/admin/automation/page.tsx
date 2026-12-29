import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import {
  AdminAutomation,
  type AutomationView,
} from "@/components/admin/admin-automation";

export const metadata: Metadata = { title: "Admin · Automation" };

const VIEWS: AutomationView[] = [
  "failed",
  "pending",
  "claimed",
  "errors",
  "resolved",
];

export default async function AdminAutomationPage({
  searchParams,
}: PageProps<"/admin/automation">) {
  await auth.protect();
  const { view } = await searchParams;
  return <AdminAutomation view={VIEWS.find((v) => v === view) ?? "failed"} />;
}
