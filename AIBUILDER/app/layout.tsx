import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "AgentFlow — AI Workflow Builder",
  description: "Mini n8n-style AI agent workflow builder assignment"
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}