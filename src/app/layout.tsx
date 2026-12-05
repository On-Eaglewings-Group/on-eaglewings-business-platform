import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "OEG Office",
  description: "On-Eaglewings Business Platform",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className="h-full">
      <body className="min-h-full bg-workspace-bg">{children}</body>
    </html>
  );
}
