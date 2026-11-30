"use client";

import Image from "next/image";
import { useState } from "react";
import { identityEntryCopy, type IdentityEntryStatus, type IdentityNotice } from "./identity-entry-state";

export function IdentityEntry({ status, notice, reauthorization, onRetry }: {
  status: IdentityEntryStatus;
  notice?: IdentityNotice;
  reauthorization?: boolean;
  onRetry: () => void;
}) {
  const [starting, setStarting] = useState(false);
  const { title, description, message } = identityEntryCopy(status, notice, reauthorization);
  return (
    <section aria-labelledby="identity-entry-title" className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-5 py-12 text-center sm:px-8">
      <Image src="/oi-logo.png" alt="OICUNT" width={48} height={48} className="rounded-full" priority />
      <p className="mt-5 text-xs font-medium uppercase tracking-[0.18em] text-secondary-text">BILLY · OICUNT AI</p>
      <h1 id="identity-entry-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
      <p className="mt-3 max-w-md text-sm leading-6 text-secondary-text" role={status === "unavailable" || status === "denied" || status === "logout-unconfirmed" || notice ? "status" : undefined}>
        {message}
      </p>
      {status === "required" ? <form action="/api/auth/sign-in" method="get" onSubmit={() => setStarting(true)}>
        <button type="submit" disabled={starting} aria-busy={starting} className="billy-control billy-primary mt-7 inline-flex min-h-11 items-center justify-center px-5 text-sm font-medium disabled:opacity-60">
          {starting ? "Connecting to OICUNT Accounts…" : "Continue with OICUNT Accounts"}
        </button>
      </form> : null}
      {status === "unavailable" || status === "denied" ? <button type="button" onClick={onRetry} className="billy-control mt-7 min-h-11 px-5 text-sm font-medium">{status === "denied" ? "Check access again" : "Try again"}</button> : null}
      {notice === "authorization-unavailable" && status === "required" ? <button type="button" onClick={onRetry} className="mt-3 min-h-10 px-3 text-sm text-secondary-text underline underline-offset-4">Check account status</button> : null}
      {status === "checking" || status === "signing-out" ? <span className="sr-only" role="status">{description}</span> : null}
    </section>
  );
}
