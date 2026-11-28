"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";
import { appearanceKey, appearances, parseAppearance, persistAppearance, type Appearance } from "@/lib/appearance";

const eventName = "billy-appearance-change";
const options = {
  light: { label: "Light", Icon: Sun },
  dark: { label: "Dark", Icon: Moon },
  system: { label: "System", Icon: Monitor },
};

function apply(preference: Appearance) {
  document.documentElement.dataset.appearance = preference;
  window.dispatchEvent(new Event(eventName));
}

function subscribe(notify: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key === appearanceKey || event.key === null) {
      apply(parseAppearance(event.newValue));
    }
  }
  window.addEventListener(eventName, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(eventName, notify);
    window.removeEventListener("storage", onStorage);
  };
}

function getPreference() {
  return parseAppearance(document.documentElement.dataset.appearance);
}

export function AppearanceControl({ compact = false }: { compact?: boolean }) {
  const preference = useSyncExternalStore(subscribe, getPreference, () => "system" as const);
  return (
    <fieldset>
      <legend className="mb-2 font-medium">Appearance</legend>
      <div className="flex flex-wrap gap-2">
        {appearances.map((mode) => {
          const { Icon, label } = options[mode];
          return (
            <button
              key={mode}
              type="button"
              className={compact ? "billy-control billy-icon" : "billy-control inline-flex items-center gap-2"}
              title={compact ? label : undefined}
              aria-pressed={preference === mode}
              onClick={() => {
                persistAppearance(mode, () => window.localStorage);
                apply(mode);
              }}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
              <span className={compact ? "sr-only" : undefined}>{label}</span>
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}
