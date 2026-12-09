import type { Metadata } from "next";

export const metadata: Metadata = { title: "New password · Command Center" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
