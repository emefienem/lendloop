"use client";

import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import { ToolForm } from "@/components/tools/tool-form";

export function NewListing() {
  const router = useRouter();
  const create = useMutation(api.tools.create);

  return (
    <ToolForm
      submitLabel="Publish listing"
      onCancel={() => router.push("/listings")}
      onSubmit={async (input) => {
        await create(input);
        toast.success("Listing published.");
        router.push("/listings");
      }}
    />
  );
}
