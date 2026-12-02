import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import "./chat.css";

const geistSans = localFont({
  src: "./fonts/geist-latin.woff2",
  variable: "--font-geist-sans",
  weight: "100 900",
  display: "swap",
});

const geistMono = localFont({
  src: "./fonts/geist-mono-latin.woff2",
  variable: "--font-geist-mono",
  weight: "100 900",
  display: "swap",
});

export const metadata: Metadata = {
  title: "BILLY",
  description: "BILLY — standalone AI chatbot powered by OICUNT.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        {/* The same-origin script blocks parsing so the stored preference is set before paint. */}
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/appearance-init.js" />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
