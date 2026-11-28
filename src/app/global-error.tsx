"use client";

import "./globals.css";
import { ErrorRecovery } from "./error-recovery";

export default function GlobalError() {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* eslint-disable-next-line @next/next/no-sync-scripts */}
        <script src="/appearance-init.js" />
      </head>
      <body>
        <ErrorRecovery recover={() => window.location.reload()} />
      </body>
    </html>
  );
}
