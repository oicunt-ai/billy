import { ChevronUp, CircleUserRound, Info, Keyboard, LogOut, Settings2 } from "lucide-react";
import { ConversationMenu } from "./conversation-menu";
import type { Session } from "./chat-lifecycle";
import type { SettingsSection } from "./settings-dialog";

const icon = { size: 16, strokeWidth: 1.75, "aria-hidden": true } as const;

function initials(name: string | null) {
  if (!name?.trim()) return null;
  return name.trim().split(/\s+/).slice(0, 2).map((part) => Array.from(part)[0] ?? "").join("").toLocaleUpperCase();
}

export function AccountMenu({ session, rail, identity = false, displayName = null, onOpen }: {
  session: Session;
  rail?: boolean;
  identity?: boolean;
  displayName?: string | null;
  onOpen: (section: SettingsSection, signOut?: boolean) => void;
}) {
  const authenticated = session === "authenticated";
  const accountName = identity ? displayName || "OICUNT account" : authenticated ? "Local Developer" : "Account";
  const accountStatus = authenticated ? identity ? "OICUNT account" : "Development account" : session === "signing-out" ? "Signing out…" :
    session === "logout-unconfirmed" ? "Sign-out unconfirmed" : session === "checking" ? "Checking session…" :
      session === "unavailable" ? "Account service unavailable" : session === "denied" ? "BILLY access unavailable" : "Signed out";
  const avatar = initials(identity ? displayName : null);
  const items = [
    { key: "general", label: "Settings", icon: <Settings2 {...icon} />, onSelect: () => onOpen("general") },
    { key: "shortcuts", label: "Keyboard shortcuts", icon: <Keyboard {...icon} />, onSelect: () => onOpen("shortcuts") },
    { key: "about", label: "About BILLY", icon: <Info {...icon} />, onSelect: () => onOpen("about") },
  ];
  return (
    <ConversationMenu
      label="Account menu"
      labelFromContent={!rail}
      align="start"
      triggerClassName={rail
        ? "billy-nav-button inline-flex size-11 items-center justify-center text-secondary-text"
        : "billy-nav-button flex w-full items-center gap-2 px-2 py-2 text-left"}
      triggerContent={
        <>
          <span aria-hidden="true" className="inline-grid size-8 shrink-0 place-items-center rounded-full bg-[var(--billy-hover)] text-secondary-text">
            {avatar ?? <CircleUserRound {...icon} size={19} />}
          </span>
          {!rail ? (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{accountName}</span>
                <span className="block truncate text-xs text-secondary-text">{accountStatus}</span>
              </span>
              <ChevronUp {...icon} className="shrink-0 text-secondary-text" />
            </>
          ) : null}
        </>
      }
      items={authenticated || session === "logout-unconfirmed" ? [...items, {
        key: "signout", label: authenticated ? identity ? "Sign out of BILLY" : "Sign out" : identity ? "Retry BILLY sign-out" : "Retry sign-out",
        destructive: true, icon: <LogOut {...icon} />, onSelect: () => onOpen("account", true),
      }] : items}
    />
  );
}
