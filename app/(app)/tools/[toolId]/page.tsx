import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { RequestTool } from "@/components/requests/request-tool";

export const metadata: Metadata = { title: "Request to borrow" };

export default async function RequestToolPage({
  params,
}: PageProps<"/tools/[toolId]">) {
  await auth.protect();
  const { toolId } = await params;
  return <RequestTool toolId={toolId} />;
}
