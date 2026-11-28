"use client";

import { ErrorRecovery } from "./error-recovery";

export default function RouteError({ retry }: { retry: () => void }) {
  return <ErrorRecovery recover={retry} />;
}
