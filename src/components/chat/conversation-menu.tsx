"use client";

import { Ellipsis } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";

export interface ConversationMenuItem {
  readonly key: string;
  readonly label: string;
  readonly onSelect: () => void;
  readonly destructive?: boolean | undefined;
  readonly icon?: ReactNode;
}

interface ConversationMenuProps {
  /** Accessible name for the trigger, e.g. "Actions for Trip planning". */
  readonly label: string;
  readonly items: readonly ConversationMenuItem[];
  readonly disabled?: boolean | undefined;
  /** Trigger styling, so rows and the header each keep their own rhythm. */
  readonly triggerClassName?: string | undefined;
  readonly labelFromContent?: boolean;
  readonly triggerContent?: ReactNode;
  readonly align?: "start" | "end";
}

const MENU_WIDTH_PX = 176;
const ITEM_HEIGHT_PX = 36;
const GAP_PX = 4;

/**
 * Overflow menu for conversation actions.
 *
 * Fixed positioning with measured coordinates: the sidebar list scrolls
 * inside an overflow container, where an absolutely positioned menu would
 * be clipped mid-list. Rendered on demand so the popup never sits in the
 * DOM while closed.
 */
export function ConversationMenu({
  label,
  items,
  disabled,
  triggerClassName,
  labelFromContent = false,
  triggerContent,
  align = "end",
}: ConversationMenuProps) {
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number; width: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  function close(returnFocus: boolean) {
    setOpen(false);
    setPosition(null);
    if (returnFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const trigger = triggerRef.current;
    if (trigger === null) {
      return;
    }
    const rect = trigger.getBoundingClientRect();
    const height = items.length * ITEM_HEIGHT_PX + 8;
    const below = rect.bottom + GAP_PX;
    const viewport = window.visualViewport;
    const viewBottom = (viewport?.offsetTop ?? 0) + (viewport?.height ?? window.innerHeight);
    const viewTop = (viewport?.offsetTop ?? 0) + GAP_PX;
    const width = Math.min(MENU_WIDTH_PX, window.innerWidth - GAP_PX * 2);
    const spaceBelow = viewBottom - below - GAP_PX;
    const spaceAbove = rect.top - GAP_PX - viewTop;
    const above = height > spaceBelow && spaceAbove > spaceBelow;
    const maxHeight = Math.max(0, above ? spaceAbove : spaceBelow);
    setPosition({
      top: above ? rect.top - GAP_PX - Math.min(height, maxHeight) : below,
      left: Math.max(
        GAP_PX,
        Math.min(align === "start" ? rect.left : rect.right - width, window.innerWidth - width - GAP_PX),
      ),
      width,
      maxHeight,
    });
  }, [open, items.length, align]);

  // Focus the first item once the popup exists: it is rendered only after
  // its position is measured, so this cannot live in the effect above.
  useEffect(() => {
    if (position === null) {
      return;
    }
    menuRef.current?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
  }, [position]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target === null) {
        return;
      }
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      close(menuRef.current?.contains(document.activeElement) ?? false);
    }
    // The popup is positioned in viewport coordinates, so it cannot follow
    // the trigger when the page or the list moves: close instead of drift.
    // A resize without a size change moves nothing, so it is ignored.
    const openedWidth = window.innerWidth;
    const openedHeight = window.innerHeight;
    function handleViewportChange(event: Event) {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      close(menuRef.current?.contains(document.activeElement) ?? false);
    }
    function handleResize() {
      if (window.innerWidth !== openedWidth || window.innerHeight !== openedHeight) {
        close(false);
      }
    }
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [open]);

  function handleMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      close(true);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }
    const buttons = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [],
    );
    if (buttons.length === 0) {
      return;
    }
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = buttons[(index + step + buttons.length) % buttons.length];
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "nearest" });
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={() => (open ? close(true) : setOpen(true))}
        title={label}
        aria-label={labelFromContent ? undefined : label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={triggerClassName}
      >
        {triggerContent ?? <Ellipsis size={16} strokeWidth={1.75} aria-hidden="true" />}
      </button>
      {open && position !== null ? (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={handleMenuKeyDown}
          style={position}
          className="fixed z-50 flex flex-col overflow-y-auto rounded-xl border border-divider bg-surface py-1 shadow-lg"
        >
          {items.map((item) => (
            <button
              key={item.key}
              type="button"
              role="menuitem"
              onClick={() => {
                // Focus the trigger first so the browser restores focus
                // there when a dialog opened from this item closes.
                close(true);
                item.onSelect();
              }}
              className={`flex h-9 shrink-0 items-center gap-2 px-3 text-left text-sm transition-colors billy-focus hover:bg-[var(--billy-hover)] focus-visible:bg-[var(--billy-hover)] ${
                item.destructive ? "text-danger" : "text-primary-text"
              }`}
            >
              {item.icon}{item.label}
            </button>
          ))}
        </div>
      ) : null}
    </>
  );
}
