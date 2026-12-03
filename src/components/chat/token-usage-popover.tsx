"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEventHandler,
  type Ref,
} from "react";
import { placePopup, type PopupPlacement } from "./popup-position";
import type { ConfirmedTokenUsage } from "./token-usage";

/** Compact panel width; the viewport clamps it on narrow screens. */
const PANEL_WIDTH_PX = 224;
const PANEL_GAP_PX = 6;

export interface TokenUsagePanelProps {
  readonly usage: ConfirmedTokenUsage;
  readonly panelId?: string | undefined;
  readonly panelRef?: Ref<HTMLDivElement> | undefined;
  readonly style?: CSSProperties | undefined;
  readonly onKeyDown?: KeyboardEventHandler<HTMLDivElement> | undefined;
  readonly className?: string | undefined;
}

/**
 * Provider-reported usage details.
 *
 * Fixed-positioned so disclosure never reflows the message header; exported
 * separately from the popover wrapper so its rows can be rendered in tests.
 */
export function TokenUsagePanel({ usage, panelId, panelRef, style, onKeyDown, className }: TokenUsagePanelProps) {
  return (
    <div
      ref={panelRef}
      id={panelId}
      role="dialog"
      aria-label="Provider-reported token usage"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      style={style}
      className={className ?? "fixed z-50 rounded-lg border border-divider bg-surface px-3 py-2 text-xs shadow-lg focus:outline-none"}
    >
      <dl className="grid grid-cols-[auto_1fr] items-baseline gap-x-6 gap-y-1">
        <dt className="text-secondary-text">Input</dt>
        <dd className="text-right tabular-nums text-primary-text">{usage.promptTokens.toLocaleString()}</dd>
        <dt className="text-secondary-text">Output</dt>
        <dd className="text-right tabular-nums text-primary-text">{usage.completionTokens.toLocaleString()}</dd>
        <dt className="text-secondary-text">Total</dt>
        <dd className="text-right font-medium tabular-nums text-primary-text">{usage.totalTokens.toLocaleString()}</dd>
      </dl>
      <p className="mt-2 border-t border-divider pt-1.5 text-[11px] text-secondary-text">
        Provider-reported usage
      </p>
    </div>
  );
}

/**
 * Token count disclosure shown beside the response timestamp.
 *
 * Only confirmed provider usage is rendered upstream; a measured zero is
 * still a real measurement and stays visible.
 */
export function TokenUsagePopover({ usage }: { usage: ConfirmedTokenUsage }) {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<PopupPlacement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  function close(returnFocus: boolean) {
    setOpen(false);
    setPlacement(null);
    if (returnFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }

  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const panel = panelRef.current;
    const trigger = triggerRef.current;
    if (panel === null || trigger === null) {
      return;
    }
    setPlacement(placePopup({
      anchor: trigger.getBoundingClientRect(),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      width: PANEL_WIDTH_PX,
      contentHeight: panel.offsetHeight,
      gap: PANEL_GAP_PX,
    }));
  }, [open]);

  // Move focus into the panel so keyboard and screen-reader users land there.
  useEffect(() => {
    if (placement === null) {
      return;
    }
    panelRef.current?.focus({ preventScroll: true });
  }, [placement]);

  useEffect(() => {
    if (!open) {
      return;
    }
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node | null;
      if (target === null) {
        return;
      }
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      close(panelRef.current?.contains(document.activeElement) ?? false);
    }
    function handleViewportChange(event: Event) {
      if (event.target instanceof Node && panelRef.current?.contains(event.target)) return;
      close(panelRef.current?.contains(document.activeElement) ?? false);
    }
    function handleResize() {
      close(false);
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

  function handlePanelKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if (event.key === "Tab") {
      close(true);
    }
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close(true) : setOpen(true))}
        className="billy-focus rounded-sm text-xs tabular-nums text-secondary-text transition-colors hover:text-primary-text"
      >
        {usage.totalTokens.toLocaleString()} tokens
      </button>
      {open ? (
        <TokenUsagePanel
          panelRef={panelRef}
          panelId={panelId}
          usage={usage}
          onKeyDown={handlePanelKeyDown}
          style={placement === null
            ? { top: 0, left: 0, width: `min(${PANEL_WIDTH_PX}px, calc(100vw - ${PANEL_GAP_PX * 2}px))`, visibility: "hidden" }
            : { top: placement.top, left: placement.left, width: placement.width, maxHeight: placement.maxHeight }}
        />
      ) : null}
    </>
  );
}
