import { Menu, SquarePen } from "lucide-react";
import type { ReactNode, Ref } from "react";

export function ChatHeader({
  title, modelPicker, actions, mobileOpen, menuButtonRef, onOpenMenu, onNewChat,
}: {
  title: string;
  modelPicker: ReactNode;
  actions: ReactNode;
  mobileOpen: boolean;
  menuButtonRef: Ref<HTMLButtonElement>;
  onOpenMenu: () => void;
  onNewChat: () => void;
}) {
  return (
    <header tabIndex={-1} className="billy-focus flex min-h-14 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-divider bg-canvas px-2 py-1 sm:px-4">
      <button ref={menuButtonRef} type="button" aria-label="Open sidebar" aria-haspopup="dialog"
        aria-expanded={mobileOpen} onClick={onOpenMenu} className="billy-nav-button inline-flex items-center size-11 justify-center md:hidden">
        <Menu size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
      <p className="min-w-0 flex-1 truncate text-sm font-semibold" title={title}>{title}</p>
      <div className="order-last min-w-0 basis-full md:order-none md:max-w-[45%] md:basis-auto">
        {modelPicker}
      </div>
      <button type="button" aria-label="New chat" title="New chat" onClick={onNewChat}
        className="billy-nav-button inline-flex items-center size-11 justify-center md:hidden">
        <SquarePen size={18} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {actions}
    </header>
  );
}
