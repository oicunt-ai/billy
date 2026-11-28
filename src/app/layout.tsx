import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import "./chat.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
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
