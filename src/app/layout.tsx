import "./globals.css";
import type { Metadata } from "next";
import Shell from "@/components/shell";

export const metadata: Metadata = {
  title: "CampusFest Growth Center",
  description: "Attendee-growth command centre: funnel analytics, execution manager and a grounded AI Growth Copilot.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="font-sans antialiased"><Shell>{children}</Shell></body>
    </html>
  );
}
