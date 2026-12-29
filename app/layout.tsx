import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { ConvexClientProvider } from "@/components/providers/convex-client-provider";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import "./globals.css";

const geist = Geist({ subsets: ["latin"], variable: "--font-sans" });

export const metadata: Metadata = {
  title: {
    default: "LendLoop",
    template: "%s · LendLoop",
  },
  description: "Borrow what you need. Lend what you don't.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={cn("font-sans", geist.variable)}>
      <body className="min-h-dvh antialiased">
        {/* `dynamic` renders per request so Clerk's script tags get the
            CSP nonce set in proxy.ts. */}
        <ClerkProvider dynamic>
          <ConvexClientProvider>{children}</ConvexClientProvider>
          <Toaster position="top-center" />
        </ClerkProvider>
      </body>
    </html>
  );
}
