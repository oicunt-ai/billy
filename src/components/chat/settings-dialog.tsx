"use client";

import Image from "next/image";
import { Info, Keyboard, Palette, UserRound, X } from "lucide-react";
import { useId, useLayoutEffect, useRef } from "react";
import { AppearanceControl } from "@/components/appearance/appearance-control";
import type { Session } from "./chat-lifecycle";
import type { DailyUsage } from "@/lib/gateway-chat";
import { isMacPlatform, shortcutBindings, shortcutKeys } from "./chat-shortcuts";

export type SettingsSection = "general" | "account" | "shortcuts" | "about";

const sections = [
  { key: "general", label: "General", Icon: Palette },
  { key: "account", label: "Account", Icon: UserRound },
  { key: "shortcuts", label: "Keyboard shortcuts", Icon: Keyboard },
  { key: "about", label: "About", Icon: Info },
] as const;

export function SettingsDialog({ section, session, identity = false, displayName = null, dailyUsage = null, dailyUsageState = "loading", onNavigate, onClose, onSignOut, onSignOutAll }: {
  section: SettingsSection | null;
  session: Session;
  identity?: boolean;
  displayName?: string | null;
  dailyUsage?: DailyUsage | null;
  dailyUsageState?: "loading" | "ready" | "unavailable";
  onNavigate: (section: SettingsSection) => void;
  onClose: () => void;
  onSignOut: () => void;
  onSignOutAll?: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const open = section !== null;

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) {
      element.showModal();
      heading.current?.focus({ preventScroll: true });
    } else if (!open && element.open) {
      element.close();
    }
  }, [open]);

  const isAuthenticated = session === "authenticated";
  const isPending = session === "signing-out";
  const uncertain = session === "logout-unconfirmed";

  return (
    <dialog ref={dialog} aria-labelledby={headingId}
      className="billy-settings-dialog m-auto w-[min(42rem,calc(100%-1.5rem))] max-w-none overflow-hidden rounded-2xl border border-divider bg-surface text-primary-text shadow-xl backdrop:bg-black/45"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (event.clientX < bounds.left || event.clientX > bounds.right ||
            event.clientY < bounds.top || event.clientY > bounds.bottom) onClose();
      }}>
      {section ? (
        <div className="flex min-h-0 flex-col">
          <header className="flex shrink-0 items-center justify-between border-b border-divider px-4 py-2 sm:px-5">
            <h2 id={headingId} ref={heading} tabIndex={-1} className="text-lg font-semibold outline-none">Settings</h2>
            <button type="button" aria-label="Close settings" title="Close settings" onClick={onClose}
              className="billy-nav-button inline-grid size-10 place-items-center text-secondary-text">
              <X size={18} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </header>
          <div className="flex min-h-0 flex-col overflow-y-auto sm:flex-row">
            <nav aria-label="Settings sections" className="grid grid-cols-2 gap-1 border-b border-divider p-2 sm:w-44 sm:shrink-0 sm:content-start sm:grid-cols-1 sm:border-r sm:border-b-0">
              {sections.map(({ key, label, Icon }) => (
                <button key={key} type="button" aria-current={section === key ? "true" : undefined} onClick={() => onNavigate(key)}
                  className="billy-nav-button flex min-h-10 items-center gap-2 px-2 text-left text-sm aria-[current=true]:bg-selected">
                  <Icon className="shrink-0" size={16} strokeWidth={1.75} aria-hidden="true" />{label}
                </button>
              ))}
            </nav>
            <section aria-label={sections.find(({ key }) => key === section)?.label}
              className="min-w-0 flex-1 space-y-4 p-4 sm:p-5">
              {section === "general" ? <AppearanceControl /> : null}
              {section === "account" ? (
                <>
                  <h3 className="font-semibold">{isAuthenticated ? identity ? displayName || "OICUNT account" : "Local Developer" : identity ? "OICUNT account" : "Development session"}</h3>
                  <p className={`text-sm text-secondary-text ${identity ? "hidden" : ""}`} role={uncertain ? "alert" : "status"}>
                    {isAuthenticated ? "Development account" : isPending ? "Signing out…" :
                      uncertain ? "BILLY could not confirm sign-out. Access is paused. Retry sign-out to continue." :
                        session === "checking" ? "Checking session…" : session === "disabled" ? "Development sign-in is unavailable." : "Signed out"}
                  </p>
                  {identity ? <p className="text-sm text-secondary-text" role={uncertain || session === "unavailable" || session === "denied" ? "alert" : "status"}>
                    {isAuthenticated ? "Connected to BILLY with your OICUNT account." : session === "checking" ? "Checking your OICUNT account…" :
                      session === "unavailable" ? "OICUNT Accounts is temporarily unavailable. Your session has not been confirmed." :
                        session === "denied" ? "This OICUNT account does not currently have BILLY access." :
                          session === "signing-out" ? "Signing out…" : uncertain ? "Sign-out could not be confirmed. Access remains paused." : "Signed out"}
                  </p> : null}
                  {identity && isAuthenticated ? <div className="rounded-xl border border-divider p-3 text-sm">
                    <h4 className="font-medium">Daily messages</h4>
                    {dailyUsageState === "ready" && dailyUsage ? <dl className="mt-2 space-y-1">
                      <div className="flex justify-between gap-3"><dt>Used</dt><dd>{dailyUsage.used} of {dailyUsage.limit}</dd></div>
                      <div className="flex justify-between gap-3"><dt>Remaining</dt><dd>{dailyUsage.remaining}</dd></div>
                      <div className="flex justify-between gap-3"><dt>Next reset</dt><dd>{new Date(dailyUsage.resetAt).toISOString().slice(0, 16).replace("T", " ")} UTC</dd></div>
                    </dl> : <p className="mt-2 text-secondary-text" role="status">{dailyUsageState === "unavailable" ? "Usage is temporarily unavailable." : "Loading usage…"}</p>}
                  </div> : null}
                  {!identity && (isAuthenticated || isPending || uncertain) ? (
                    <button type="button" disabled={isPending} onClick={onSignOut} className="billy-control billy-danger text-sm">
                      {uncertain ? "Retry sign-out" : isPending ? "Signing out…" : "Sign out"}
                    </button>
                  ) : null}
                  {identity && isAuthenticated ? <div className="flex flex-wrap gap-2 pt-2">
                    <button type="button" className="billy-control text-sm" onClick={onSignOut}>Sign out of BILLY</button>
                    {onSignOutAll ? <form action="/api/auth/sign-out-all" method="post" onSubmit={onSignOutAll}>
                      <button type="submit" className="billy-control billy-danger text-sm">Sign out of OICUNT Accounts</button>
                    </form> : null}
                  </div> : null}
                  {identity && isAuthenticated ? <p className="text-xs text-secondary-text">Signing out of BILLY keeps your OICUNT Accounts session active. Signing out of OICUNT Accounts ends both sessions.</p> : null}
                  {identity && uncertain ? <button type="button" onClick={onSignOut} className="billy-control billy-danger text-sm">Retry BILLY sign-out</button> : null}
                </>
              ) : null}
              {section === "shortcuts" ? (
                <dl className="space-y-3 text-sm">
                  {[
                    ...shortcutBindings.map(({ label, key }) => ({ label, keys: shortcutKeys(isMacPlatform(), key) })),
                    { label: "Send message from composer", keys: ["Enter"] },
                    { label: "Insert a new line", keys: ["Shift", "Enter"] },
                    { label: "Dismiss a menu or dialog", keys: ["Esc"] },
                  ].map(({ label, keys }) => (
                    <div key={label} className="flex flex-wrap items-center justify-between gap-2 border-b border-divider pb-2">
                      <dt>{label}</dt>
                      <dd className="flex flex-wrap gap-1">
                        {keys.map((key) => <kbd key={key} className="rounded border border-divider px-1.5 py-0.5 font-mono text-xs text-secondary-text">{key}</kbd>)}
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {section === "about" ? (
                <>
                  <div className="flex items-center gap-3">
                    <Image src="/oi-logo.png" alt="OICUNT" width={36} height={36} className="rounded-full" />
                    <div><h3 className="font-semibold">BILLY</h3><p className="text-xs text-secondary-text">{identity ? "OICUNT AI account" : "Development build"}</p></div>
                  </div>
                  <p className="text-sm text-secondary-text">BILLY is an AI assistant powered by OICUNT’s provider-agnostic infrastructure.</p>
                </>
              ) : null}
            </section>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
