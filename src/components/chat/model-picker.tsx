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
import {
  isModelPickerNoteStatus,
  isModelSelectable,
  type ModelPickerStatus,
  type PublicModel,
} from "./model-utils";
import { placePopup, type PopupPlacement } from "./popup-position";

export type { ModelPickerStatus };

interface ModelPickerProps {
  readonly status: ModelPickerStatus;
  readonly models: readonly PublicModel[];
  readonly selectedId: string | null;
  readonly errorMessage?: string | undefined;
  readonly onRetry?: (() => void) | undefined;
  readonly onSelect: (id: string) => void;
  /** Compact header rendering; defaults to the labeled sidebar rendering. */
  readonly variant?: "sidebar" | "compact" | undefined;
}

/** Desktop menu width; the viewport clamps it on narrow screens. */
const MENU_WIDTH_PX = 320;
const MENU_GAP_PX = 6;

function StatusNote({ status, errorMessage, onRetry }: Pick<ModelPickerProps, "status" | "errorMessage" | "onRetry">) {
  if (status === "login-required") {
    return (
      <p className="px-2 text-sm text-muted">
        Sign in below to load models.
      </p>
    );
  }
  if (status === "disabled") {
    return (
      <p className="px-2 text-sm text-muted">
        Model catalog unavailable in this environment.
      </p>
    );
  }
  if (status === "error") {
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-2 px-2">
        <p role="alert" className="text-sm text-danger">{errorMessage ?? "Could not load models."}</p>
        {onRetry ? <button type="button" onClick={onRetry} className="billy-control text-xs">Reload models</button> : null}
      </div>
    );
  }
  return null;
}

function ChevronDown() {
  return (
    <svg
      aria-hidden="true"
      className="size-3.5 shrink-0 text-secondary-text"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 8l4 4 4-4" />
    </svg>
  );
}

function Checkmark() {
  return (
    <svg
      aria-hidden="true"
      className="size-3.5"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M4 10.5l4 4 8-9" />
    </svg>
  );
}

export interface ModelListboxProps {
  readonly models: readonly PublicModel[];
  readonly selectedId: string | null;
  readonly onSelect: (id: string) => void;
  readonly listboxId?: string | undefined;
  readonly menuRef?: Ref<HTMLDivElement> | undefined;
  readonly style?: CSSProperties | undefined;
  readonly onKeyDown?: KeyboardEventHandler<HTMLDivElement> | undefined;
  readonly className?: string | undefined;
}

/**
 * Single-select listbox for the model catalog.
 *
 * Exported separately so keyboard/ARIA markup can be rendered in tests:
 * the popup only mounts while the picker is open.
 */
export function ModelListbox({
  models,
  selectedId,
  onSelect,
  listboxId,
  menuRef,
  style,
  onKeyDown,
  className,
}: ModelListboxProps) {
  // Maintenance and other non-selectable entries never reach the menu.
  const selectable = models.filter(isModelSelectable);
  return (
    <div
      ref={menuRef}
      id={listboxId}
      role="listbox"
      aria-label="Model"
      onKeyDown={onKeyDown}
      style={style}
      className={className ?? "fixed z-50 overflow-y-auto overscroll-contain rounded-xl border border-divider bg-surface py-1 shadow-lg"}
    >
      {selectable.map((model) => {
        const isSelected = model.id === selectedId;
        const description = model.description?.trim();
        return (
          <button
            key={model.id}
            type="button"
            role="option"
            aria-selected={isSelected}
            tabIndex={-1}
            data-model-id={model.id}
            onClick={() => onSelect(model.id)}
            className={`flex w-full items-start gap-2 px-3 py-2 text-left transition-colors hover:bg-[var(--billy-hover)] focus-visible:bg-[var(--billy-hover)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--billy-focus)] ${
              isSelected ? "bg-[var(--billy-selected)]" : ""
            }`}
          >
            <span
              aria-hidden="true"
              className="mt-0.5 flex w-4 shrink-0 items-center justify-center text-primary-text"
            >
              {isSelected ? <Checkmark /> : null}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm leading-5 text-primary-text">{model.displayName}</span>
              {description ? (
                <span className="mt-0.5 block whitespace-normal break-words text-xs leading-4 text-secondary-text">
                  {description}
                </span>
              ) : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export function ModelPicker({
  status,
  models,
  selectedId,
  errorMessage,
  onRetry,
  onSelect,
  variant,
}: ModelPickerProps) {
  // Two pickers can be mounted at once (mobile header + desktop composer),
  // so ids must be per-instance instead of shared constants.
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<PopupPlacement | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  function close(returnFocus: boolean) {
    setOpen(false);
    setPlacement(null);
    if (returnFocus) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }

  // Measure the menu before the first paint: it mounts hidden, then snaps to
  // the viewport-safe position returned by placePopup. Placement is cleared
  // by close() so this effect only ever measures while open.
  useLayoutEffect(() => {
    if (!open) {
      return;
    }
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    if (menu === null || trigger === null) {
      return;
    }
    setPlacement(placePopup({
      anchor: trigger.getBoundingClientRect(),
      viewport: { width: window.innerWidth, height: window.innerHeight },
      width: MENU_WIDTH_PX,
      contentHeight: menu.offsetHeight,
      gap: MENU_GAP_PX,
    }));
  }, [open]);

  // Move focus onto the selected option (or the first one) once positioned.
  useEffect(() => {
    if (placement === null) {
      return;
    }
    const menu = menuRef.current;
    const target = menu?.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')
      ?? menu?.querySelector<HTMLButtonElement>('[role="option"]');
    target?.focus({ preventScroll: true });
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
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      close(menuRef.current?.contains(document.activeElement) ?? false);
    }
    // The menu is positioned in viewport coordinates, so it cannot follow
    // the trigger while the page scrolls: close instead of drift.
    function handleViewportChange(event: Event) {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      close(menuRef.current?.contains(document.activeElement) ?? false);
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
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") {
      return;
    }
    const options = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [],
    );
    if (options.length === 0) {
      return;
    }
    event.preventDefault();
    if (event.key === "Home" || event.key === "End") {
      const edge = event.key === "Home" ? 0 : options.length - 1;
      options[edge]?.focus({ preventScroll: true });
      options[edge]?.scrollIntoView({ block: "nearest" });
      return;
    }
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const step = event.key === "ArrowDown" ? 1 : -1;
    const next = options[(index + step + options.length) % options.length];
    next?.focus({ preventScroll: true });
    next?.scrollIntoView({ block: "nearest" });
  }

  if (isModelPickerNoteStatus(status)) {
    return <StatusNote status={status} errorMessage={errorMessage} onRetry={onRetry} />;
  }

  const selectable = models.filter(isModelSelectable);
  const selected = selectable.find((model) => model.id === selectedId);
  const disabled = status === "loading" || selectable.length === 0;
  const triggerLabel = status === "loading"
    ? "Loading…"
    : selectable.length === 0
      ? "No models"
      : selected?.displayName ?? "Select model";
  const triggerClassName = variant === "sidebar"
    ? "billy-focus mt-1 flex w-full items-center justify-between gap-2 rounded-lg px-2 py-2 text-sm text-primary-text transition-colors hover:bg-[var(--billy-hover)] disabled:cursor-not-allowed disabled:opacity-60"
    : "billy-focus inline-flex max-w-full items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium text-primary-text transition-colors hover:bg-[var(--billy-hover)] disabled:cursor-not-allowed disabled:opacity-60";

  const trigger = (
    <button
      ref={triggerRef}
      type="button"
      disabled={disabled}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-controls={open ? listboxId : undefined}
      onClick={() => (open ? close(true) : setOpen(true))}
      className={triggerClassName}
    >
      <span className="sr-only">Model: </span>
      <span className="min-w-0 truncate">{triggerLabel}</span>
      <ChevronDown />
    </button>
  );

  const menu = open ? (
    <ModelListbox
      menuRef={menuRef}
      listboxId={listboxId}
      models={models}
      selectedId={selectedId}
      onSelect={(id) => {
        // Restore focus to the trigger first so selection never strands it.
        close(true);
        onSelect(id);
      }}
      onKeyDown={handleMenuKeyDown}
      style={placement === null
        ? { top: 0, left: 0, width: `min(${MENU_WIDTH_PX}px, calc(100vw - ${MENU_GAP_PX * 2}px))`, visibility: "hidden" }
        : { top: placement.top, left: placement.left, width: placement.width, maxHeight: placement.maxHeight }}
    />
  ) : null;

  if (variant === "sidebar") {
    return (
      <div className="px-2">
        <span className="text-xs font-semibold tracking-wider text-muted uppercase">
          Model
        </span>
        {trigger}
        {status === "ready" && selectable.length === 0 ? (
          <p className="mt-1 text-xs text-muted">
            The catalog returned no selectable models.
          </p>
        ) : null}
        {menu}
      </div>
    );
  }

  return (
    <div className="min-w-0 max-w-full">
      {trigger}
      {menu}
    </div>
  );
}
