import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Base Stocks Research — critical-analysis agent for tokenized stocks",
  description: "Research and critical analysis for tokenized stocks on Base. Read-only data, simulated drafts only, no trading.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
