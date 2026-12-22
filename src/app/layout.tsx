import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "GlassBox",
  description: "A trading strategy that has to publish its calls before it knows the result.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="antialiased">
      <body className="bg-stone-50 font-sans text-slate-900">{children}</body>
    </html>
  );
}
