import { auth } from "@clerk/nextjs/server";
import { AdminShell } from "@/components/admin/admin-shell";

export default async function AdminLayout({ children }: LayoutProps<"/admin">) {
  await auth.protect();
  return <AdminShell>{children}</AdminShell>;
}
