"use client";

import Image from "next/image";
import { useState } from "react";
import { AppearanceControl } from "@/components/appearance/appearance-control";
import { identityEntryCopy, type IdentityEntryStatus, type IdentityNotice } from "./identity-entry-state";

export function IdentityEntry({ status, notice, reauthorization, onRetry }: {
  status: IdentityEntryStatus;
  notice?: IdentityNotice;
  reauthorization?: boolean;
  onRetry: () => void;
}) {
  const [starting, setStarting] = useState(false);
  const { description, message } = identityEntryCopy(status, notice, reauthorization);
  return (
    <section aria-labelledby="identity-entry-title" className="mx-auto flex w-full max-w-xl flex-1 flex-col items-center justify-center px-5 py-12 text-center sm:px-8">
      <Image src="/oi-logo.png" alt="OICUNT" width={48} height={48} className="rounded-full" priority />
      <p className="mt-5 text-xs font-medium uppercase tracking-[0.18em] text-secondary-text">BILLY · OICUNT AI</p>
      <h1 id="identity-entry-title" className="mt-3 text-2xl font-semibold tracking-tight sm:text-3xl">Welcome to BILLY</h1>
      <p className="mt-3 max-w-md text-sm leading-6 text-secondary-text" role={status === "unavailable" || status === "denied" || status === "logout-unconfirmed" || notice ? "status" : undefined}>
        {notice || status !== "required" ? message : "Your space to think, explore ideas, and get things done."}
      </p>
      {status !== "checking" && status !== "signing-out" && status !== "logout-unconfirmed" ? <div className="mt-7 flex gap-3"><form action="/api/auth/sign-in" method="get" onSubmit={() => setStarting(true)}>
        <button type="submit" disabled={starting} aria-busy={starting} className="billy-control billy-primary mt-7 inline-flex min-h-11 items-center justify-center px-5 text-sm font-medium disabled:opacity-60">
          {starting ? "Connecting…" : "Log in"}
        </button>
      </form><form action="/api/auth/sign-up" method="get"><button className="billy-control mt-7 inline-flex min-h-11 items-center justify-center px-5 text-sm font-medium" type="submit">Sign up</button></form></div> : null}
      {status === "unavailable" || status === "denied" ? <button type="button" onClick={onRetry} className="billy-control mt-7 min-h-11 px-5 text-sm font-medium">{status === "denied" ? "Check access again" : "Try again"}</button> : null}
      {notice === "authorization-unavailable" && status === "required" ? <button type="button" onClick={onRetry} className="mt-3 min-h-10 px-3 text-sm text-secondary-text underline underline-offset-4">Check account status</button> : null}
      {status === "checking" || status === "signing-out" ? <span className="sr-only" role="status">{description}</span> : null}
      {status === "logout-unconfirmed" ? <button type="button" onClick={onRetry} className="billy-control mt-7 min-h-11 px-5">Retry sign-out</button> : null}
      <div className="mt-12"><AppearanceControl compact /></div>
    </section>
  );
}
