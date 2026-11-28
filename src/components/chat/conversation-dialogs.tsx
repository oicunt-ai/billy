"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { MAX_CONVERSATION_TITLE_LENGTH } from "./conversation-utils";

/**
 * Native modal dialog: the focus trap, Escape handling, backdrop and
 * focus restoration come from the platform. Kept mounted and driven by
 * `open`, because removing a dialog from the DOM skips those close steps
 * (focus would be dropped on the body).
 */
function Modal({
  open,
  labelledBy,
  onCancel,
  children,
}: {
  readonly open: boolean;
  readonly labelledBy: string;
  readonly onCancel: () => void;
  readonly children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const fallbackRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }
    if (open && !dialog.open) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      fallbackRef.current = openerRef.current?.closest("nav, header") ?? null;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
      if (document.activeElement === document.body) {
        const opener = openerRef.current;
        if (opener?.isConnected) opener.focus();
        if (document.activeElement === document.body) fallbackRef.current?.focus();
      }
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={labelledBy}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) {
          onCancel();
        }
      }}
      className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-2xl border border-divider bg-surface p-5 text-primary-text shadow-xl backdrop:bg-black/50"
    >
      {children}
    </dialog>
  );
}

interface RenameDialogProps {
  readonly open: boolean;
  /** Draft is owned by the caller so a failed save keeps the user's text. */
  readonly value: string;
  readonly saving: boolean;
  readonly error: string | null;
  readonly onChange: (value: string) => void;
  readonly onSave: () => void;
  readonly onCancel: () => void;
}

export function RenameDialog({
  open,
  value,
  saving,
  error,
  onChange,
  onSave,
  onCancel,
}: RenameDialogProps) {
  const headingId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const canSave = !saving && value.trim() !== "";

  useEffect(() => {
    if (open) {
      // Select all so the first keystroke replaces the old title.
      inputRef.current?.select();
    }
  }, [open]);

  return (
    <Modal open={open} labelledBy={headingId} onCancel={onCancel}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (canSave) {
            onSave();
          }
        }}
      >
        <h2 id={headingId} className="text-base font-semibold text-primary-text">
          Rename chat
        </h2>
        <label htmlFor={`${headingId}-title`} className="sr-only">
          Chat title
        </label>
        <input
          id={`${headingId}-title`}
          ref={inputRef}
          type="text"
          value={value}
          maxLength={MAX_CONVERSATION_TITLE_LENGTH}
          onChange={(event) => onChange(event.target.value)}
          autoComplete="off"
          className="billy-control mt-3 w-full text-sm"
        />
        {error !== null ? (
          <p role="alert" className="mt-2 text-xs text-danger">
            {error}
          </p>
        ) : null}
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="billy-control text-sm"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSave}
            className="billy-control billy-primary text-sm"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

interface DeleteDialogProps {
  readonly open: boolean;
  readonly conversationTitle: string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

export function DeleteDialog({
  open,
  conversationTitle,
  pending,
  error,
  onConfirm,
  onCancel,
}: DeleteDialogProps) {
  const headingId = useId();

  return (
    <Modal open={open} labelledBy={headingId} onCancel={onCancel}>
      <h2 id={headingId} className="text-base font-semibold text-primary-text">
        Delete chat
      </h2>
      <p className="mt-2 wrap-anywhere text-sm text-primary-text">
        Delete “{conversationTitle}”? It will no longer appear in your
        conversation history.
      </p>
      {error !== null ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      ) : null}
      <div className="mt-5 flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="billy-control text-sm"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={pending}
          className="billy-control billy-danger text-sm font-semibold"
        >
          {pending ? "Deleting…" : "Delete chat"}
        </button>
      </div>
    </Modal>
  );
}
