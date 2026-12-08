import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Deadlock Lab — Resource-Allocation Graph Simulator",
  authors: [{ name: "Muzammil Mehdi" }, { name: "Murtaza" }, { name: "Muhammad Taha" }],
  description: "Create processes and resources, draw resource-allocation graphs, simulate requests and releases, and run deadlock detection and Banker's safety algorithms.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
