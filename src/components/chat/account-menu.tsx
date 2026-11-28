import { ChevronUp, CircleUserRound, Info, Keyboard, LogOut, Settings2 } from "lucide-react";
import { ConversationMenu } from "./conversation-menu";
import type { Session } from "./chat-lifecycle";
import type { SettingsSection } from "./settings-dialog";

const icon = { size: 16, strokeWidth: 1.75, "aria-hidden": true } as const;

export function AccountMenu({ session, rail, onOpen }: {
  session: Session;
  rail?: boolean;
  onOpen: (section: SettingsSection, signOut?: boolean) => void;
}) {
  const authenticated = session === "authenticated";
  const accountName = authenticated ? "Local Developer" : "Account";
  const accountStatus = authenticated ? "Development account" : session === "signing-out" ? "Signing out…" :
    session === "logout-unconfirmed" ? "Sign-out unconfirmed" :
      session === "checking" ? "Checking session…" : "Signed out";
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
          <span className="inline-grid size-8 shrink-0 place-items-center rounded-full bg-[var(--billy-hover)] text-secondary-text">
            <CircleUserRound {...icon} size={19} />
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
        key: "signout", label: authenticated ? "Sign out" : "Retry sign-out",
        destructive: true, icon: <LogOut {...icon} />, onSelect: () => onOpen("account", true),
      }] : items}
    />
  );
}
