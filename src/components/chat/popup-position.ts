/**
 * Viewport-clamped placement for fixed-position popups (menus, popovers).
 *
 * Pure math with no DOM access, so the boundary rules stay unit-testable:
 * popups open below their anchor, flip above when there is more room there,
 * and never exceed the visual viewport horizontally.
 */

export interface AnchorRect {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export interface ViewportRect {
  readonly width: number;
  readonly height: number;
}

export interface PlacePopupOptions {
  readonly anchor: AnchorRect;
  readonly viewport: ViewportRect;
  /** Preferred popup width in CSS pixels; clamped to the viewport. */
  readonly width: number;
  /** Measured natural content height, used to decide above/below placement. */
  readonly contentHeight: number;
  /** Distance between the anchor and the popup edge. */
  readonly gap?: number;
  /** Which horizontal edge of the anchor the popup aligns to. */
  readonly align?: "start" | "end";
}

export interface PopupPlacement {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  /** Viewport-constrained height; scrolling happens inside the popup. */
  readonly maxHeight: number;
  readonly placement: "above" | "below";
}

const DEFAULT_GAP_PX = 6;

/** Keep a popup inside the viewport regardless of anchor position or size. */
export function placePopup({
  anchor,
  viewport,
  width,
  contentHeight,
  gap = DEFAULT_GAP_PX,
  align = "start",
}: PlacePopupOptions): PopupPlacement {
  const safeWidth = Math.max(0, Math.min(width, viewport.width - gap * 2));
  const preferredLeft = align === "end" ? anchor.right - safeWidth : anchor.left;
  const maxLeft = Math.max(gap, viewport.width - safeWidth - gap);
  const left = Math.min(Math.max(preferredLeft, gap), maxLeft);

  // Keep the popup off the very top edge even if the anchor is off-screen.
  const belowTop = Math.max(anchor.bottom + gap, gap);
  const spaceBelow = Math.max(0, viewport.height - gap - belowTop);
  const spaceAbove = Math.max(0, anchor.top - gap * 2);
  // Only flip when the content genuinely does not fit below and above is
  // roomier; otherwise stay anchored below (menus near the top of a page).
  const above = contentHeight > spaceBelow && spaceAbove > spaceBelow;
  const maxHeight = Math.min(above ? spaceAbove : spaceBelow, viewport.height - gap * 2);
  const renderedHeight = Math.min(contentHeight, maxHeight);
  // Clamp both edges: an anchor partially (or fully) outside the viewport must
  // never push the popup past the top or bottom edge.
  const preferredTop = above ? anchor.top - gap - renderedHeight : belowTop;
  const top = Math.min(
    Math.max(preferredTop, gap),
    Math.max(gap, viewport.height - gap - renderedHeight),
  );

  return { top, left, width: safeWidth, maxHeight, placement: above ? "above" : "below" };
}
