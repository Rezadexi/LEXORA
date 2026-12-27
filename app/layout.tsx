import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "LEXORA",
  description: "A personal English learning workspace.",
  applicationName: "LEXORA",
  manifest: "/LEXORA/manifest.json",
};

export const viewport: Viewport = {
  themeColor: "#090a10",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="fa" dir="rtl">
      <body>{children}</body>
    </html>
  );
}
