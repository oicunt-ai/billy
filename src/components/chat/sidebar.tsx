import Image from "next/image";
import { History, PanelLeftClose, PanelLeftOpen, Search, Settings2, SquarePen, X } from "lucide-react";
import { useLayoutEffect, useId, useRef, useState, type ReactNode, type Ref } from "react";
import { AppearanceControl } from "@/components/appearance/appearance-control";

type RailExpandTarget = "sidebar" | "search" | "history" | "appearance";

export function useSidebarCollapse() {
  const [collapsed, setCollapsed] = useState(false);
  const collapseButtonRef = useRef<HTMLButtonElement>(null);
  const expandButtonRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const historyNavRef = useRef<HTMLElement>(null);
  const appearanceRef = useRef<HTMLDivElement>(null);
  const mobileSearchRef = useRef<HTMLInputElement>(null);

  function collapse() {
    setCollapsed(true);
    requestAnimationFrame(() => expandButtonRef.current?.focus());
  }

  function expand(target: RailExpandTarget = "sidebar") {
    setCollapsed(false);
    requestAnimationFrame(() => {
      const targets = {
        sidebar: collapseButtonRef.current,
        search: searchInputRef.current,
        history: historyNavRef.current,
        appearance: appearanceRef.current?.querySelector("button"),
      };
      targets[target]?.focus();
    });
  }

  return { collapsed, collapse, expand, collapseButtonRef, expandButtonRef, searchInputRef, historyNavRef, appearanceRef, mobileSearchRef } as const;
}

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNewChat: () => void;
  conversationsSection?: ReactNode;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  authed?: boolean;
  renderAccount?: ((rail: boolean) => ReactNode) | undefined;
  mobileSearchRef?: Ref<HTMLInputElement> | undefined;
  collapsed: boolean;
  onCollapse: () => void;
  collapseButtonRef: Ref<HTMLButtonElement>;
  expandButtonRef: Ref<HTMLButtonElement>;
  searchInputRef: Ref<HTMLInputElement>;
  historyNavRef: Ref<HTMLElement>;
  appearanceRef?: Ref<HTMLDivElement>;
  onExpand: (target: RailExpandTarget) => void;
}

const icon = { size: 16, strokeWidth: 1.75, "aria-hidden": true } as const;
const iconButton = "billy-nav-button inline-flex items-center size-11 shrink-0 justify-center";

function SidebarPanel({
  onNewChat, conversationsSection, searchQuery, onSearchChange, authed, renderAccount,
  onToggle, collapseButtonRef, searchInputRef, historyNavRef, appearanceRef, mobile = false,
}: Pick<SidebarProps, "onNewChat" | "conversationsSection" | "searchQuery" | "onSearchChange" | "authed" | "renderAccount"> &
  Partial<Pick<SidebarProps, "collapseButtonRef" | "searchInputRef" | "historyNavRef" | "appearanceRef">> & {
    onToggle: () => void;
    mobile?: boolean;
  }) {
  const searchId = useId();
  return (
    <div className="flex h-full min-h-0 flex-col gap-3 px-3 py-3">
      <div className="flex items-center gap-2 px-1">
        <Image src="/oi-logo.png" alt="" width={24} height={24} className="rounded-full" />
        <span className="flex-1 text-sm font-semibold tracking-widest">BILLY</span>
        <button type="button" ref={collapseButtonRef}
          onClick={onToggle}
          aria-label={mobile ? "Close sidebar" : "Collapse sidebar"} title={mobile ? "Close sidebar" : "Collapse sidebar"}
          aria-expanded={mobile ? undefined : true} className={iconButton}>
          {mobile ? <X {...icon} /> : <PanelLeftClose {...icon} />}
        </button>
      </div>
      <button type="button" onClick={onNewChat} className="billy-control billy-primary flex min-h-11 items-center gap-2 text-sm font-medium">
        <SquarePen {...icon} /> New chat
      </button>
      <div className="relative">
        <label className="sr-only" htmlFor={searchId}>Search loaded conversation titles</label>
        <Search {...icon} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary-text" />
        <input id={searchId} ref={searchInputRef} type="search"
          placeholder="Search titles" value={searchQuery}
          onChange={(event) => onSearchChange(event.target.value)}
          className="billy-control w-full pl-9! text-sm placeholder:text-secondary-text" />
      </div>
      <nav ref={historyNavRef} aria-label="Conversations" tabIndex={-1}
        className="billy-focus min-h-0 flex-1 overflow-y-auto overscroll-contain px-1 py-1">
        {conversationsSection}
      </nav>
      <footer className="shrink-0 border-t border-divider pt-2">
        {renderAccount ? renderAccount(false) : <>
        <div ref={appearanceRef}><AppearanceControl compact /></div>
        <p className="mt-3 text-xs text-secondary-text">{authed ? "Local developer session" : "Development session"}</p>
        </>}
      </footer>
    </div>
  );
}

function MobileDrawer({ mobileOpen, onCloseMobile, children }: Pick<SidebarProps, "mobileOpen" | "onCloseMobile"> & { children: ReactNode }) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!mobileOpen) {
      dialog.close();
      return;
    }
    const desktop = matchMedia("(min-width: 48rem)");
    if (desktop.matches) {
      onCloseMobile();
      return;
    }
    if (!dialog.open) dialog.showModal();
    function onBreakpoint(event: MediaQueryListEvent) {
      if (event.matches) onCloseMobile();
    }
    desktop.addEventListener("change", onBreakpoint);
    return () => desktop.removeEventListener("change", onBreakpoint);
  }, [mobileOpen, onCloseMobile]);

  return (
    <dialog ref={dialogRef} aria-label="BILLY sidebar"
      onCancel={(event) => { event.preventDefault(); onCloseMobile(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onCloseMobile(); }}
      className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-[min(var(--billy-sidebar-width),90vw)] max-w-none overflow-hidden border-r border-divider bg-sidebar text-primary-text backdrop:bg-black/45">
      {mobileOpen ? children : null}
    </dialog>
  );
}

export function Sidebar({
  mobileOpen, onCloseMobile, onNewChat, conversationsSection, searchQuery, onSearchChange,
  authed, collapsed, onCollapse, collapseButtonRef, expandButtonRef, searchInputRef,
  historyNavRef, appearanceRef, onExpand, renderAccount, mobileSearchRef,
}: SidebarProps) {
  const panel = { onNewChat, conversationsSection, searchQuery, onSearchChange, authed, renderAccount };
  return (
    <>
      <aside aria-label="BILLY sidebar" className="billy-sidebar hidden min-h-0 shrink-0 border-r border-divider bg-sidebar md:block"
        data-collapsed={collapsed}>
        {collapsed ? (
          <div className="flex h-full flex-col items-center gap-1 py-3">
            <button ref={expandButtonRef} type="button" aria-expanded={false} aria-label="Expand sidebar"
              title="Expand sidebar" onClick={() => onExpand("sidebar")} className={iconButton}><PanelLeftOpen {...icon} /></button>
            <button type="button" aria-label="New chat" title="New chat" onClick={onNewChat} className={iconButton}><SquarePen {...icon} /></button>
            <button type="button" aria-label="Search conversation titles" title="Search conversation titles"
              onClick={() => onExpand("search")} className={iconButton}><Search {...icon} /></button>
            <button type="button" aria-label="Conversation history" title="Conversation history"
              onClick={() => onExpand("history")} className={iconButton}><History {...icon} /></button>
            <div className="mt-auto">
              {renderAccount ? renderAccount(true) : (
                <button type="button" aria-label="Appearance" title="Appearance"
                  onClick={() => onExpand("appearance")} className={iconButton}><Settings2 {...icon} /></button>
              )}
            </div>
          </div>
        ) : <SidebarPanel {...panel} onToggle={onCollapse} collapseButtonRef={collapseButtonRef} searchInputRef={searchInputRef} historyNavRef={historyNavRef} appearanceRef={appearanceRef} />}
      </aside>
      <MobileDrawer mobileOpen={mobileOpen} onCloseMobile={onCloseMobile}>
        <SidebarPanel {...panel} onToggle={onCloseMobile} searchInputRef={mobileSearchRef ?? null} mobile />
      </MobileDrawer>
    </>
  );
}
