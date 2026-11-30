// Each stream checks liveness serially. Abort drops buffered data immediately.
export function sessionStream(
  client: AbortSignal,
  expires: number,
  recheck: () => Promise<unknown>,
) {
  const cancel = new AbortController();
  const signal = AbortSignal.any([client, cancel.signal]);
  let stopped = false;
  let next: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(next);
    clearTimeout(deadline);
    cancel.abort();
  }
  async function poll() {
    try {
      if (signal.aborted) return stop();
      await recheck();
      if (!stopped) next = setTimeout(poll, 15_000);
    } catch {
      stop();
    }
  }
  const deadline = setTimeout(stop, Math.max(0, expires - Date.now()));
  next = setTimeout(poll, 15_000);
  return { signal, stop, wrap(body: ReadableStream<Uint8Array>) {
    const reader = body.getReader();
    let close: (reason?: unknown) => void;
    return new ReadableStream<Uint8Array>({
      start(controller) {
        close = () => {
          signal.removeEventListener("abort", close);
          stop();
          void reader.cancel().catch(() => undefined);
          controller.error(new Error("Protected stream interrupted"));
        };
        signal.addEventListener("abort", close, { once: true });
        if (signal.aborted) close();
      },
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (signal.aborted) return;
          if (done) {
            signal.removeEventListener("abort", close);
            controller.close();
            stop();
          } else controller.enqueue(value);
        } catch {
          if (!signal.aborted) close();
        }
      },
      cancel() {
        signal.removeEventListener("abort", close);
        stop();
        return reader.cancel().catch(() => undefined);
      },
    }, { highWaterMark: 0 });
  } };
}
