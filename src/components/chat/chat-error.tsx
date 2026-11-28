import type { ChatErrorInfo } from "./types";

interface ChatErrorProps {
  readonly error: ChatErrorInfo;
  /** Retry is reserved for read-only requests. */
  readonly onRetry?: (() => void) | undefined;
}

export function ChatError({ error, onRetry }: ChatErrorProps) {
  const stopped = error.code === "STOPPED";
  return (
    <div
      role={stopped ? "status" : "alert"}
      className={stopped
        ? "billy-surface px-4 py-3 text-sm text-secondary-text"
        : "rounded-2xl border border-divider bg-[var(--billy-error-surface)] px-4 py-3 text-sm text-danger"}
    >
      <p className="font-semibold">{stopped ? "Generation stopped" : "Something went wrong"}</p>
      <p className="mt-1">{error.message}</p>
      {onRetry !== undefined ? (
        <button
          type="button"
          onClick={onRetry}
          className="billy-control mt-2 text-xs font-semibold"
        >
          Reload messages
        </button>
      ) : null}
    </div>
  );
}
