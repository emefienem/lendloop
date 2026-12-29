import { SignIn } from "@clerk/nextjs";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <main
      id="main"
      tabIndex={-1}
      className="focus:outline-none flex min-h-dvh items-center justify-center px-4 py-12"
    >
      <SignIn />
    </main>
  );
}
