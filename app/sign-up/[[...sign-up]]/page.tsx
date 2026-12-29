import { SignUp } from "@clerk/nextjs";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Create account" };

export default function SignUpPage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="focus:outline-none flex min-h-dvh items-center justify-center px-4 py-12"
    >
      <SignUp />
    </main>
  );
}
