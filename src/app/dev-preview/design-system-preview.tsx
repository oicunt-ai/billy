import { ArrowUp, Plus, Trash2 } from "lucide-react";
import { AppearanceControl } from "@/components/appearance/appearance-control";

const swatches = [
  ["Canvas", "canvas"], ["Sidebar", "sidebar"], ["Surface", "surface"],
  ["Border", "border"], ["Primary text", "text"], ["Secondary text", "secondary"],
  ["Selected", "selected"], ["Focus", "focus"], ["Destructive", "danger"],
] as const;

export function DesignSystemPreview() {
  return (
    <section className="bg-canvas px-4 py-10 text-primary-text sm:px-8" aria-labelledby="design-system-title">
      <div className="mx-auto grid max-w-5xl gap-8 text-[length:var(--billy-body)]">
        <header className="flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="text-[length:var(--billy-label)] font-semibold tracking-widest">BILLY</p>
            <h1 id="design-system-title" className="mt-2 text-3xl font-semibold tracking-tight">Design system</h1>
          </div>
          <AppearanceControl />
        </header>

        <section className="billy-surface grid gap-5 p-5" aria-labelledby="foundation-title">
          <h2 id="foundation-title" className="text-[length:var(--billy-heading)] font-semibold">Typography and color</h2>
          <p className="text-secondary-text">Geist for conversation, Geist Mono for code.</p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {swatches.map(([label, token]) => (
              <li key={token} className="text-[length:var(--billy-label)]">
                <span className="mb-1 block h-8 rounded-lg border border-divider" style={{ background: `var(--billy-${token})` }} />
                {label}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="billy-control billy-primary">Primary</button>
            <button type="button" className="billy-control">Secondary</button>
            <button type="button" className="billy-control billy-icon" aria-label="Add"><Plus size={16} strokeWidth={1.75} aria-hidden="true" /></button>
            <button type="button" className="billy-control billy-danger inline-flex items-center gap-2"><Trash2 size={16} strokeWidth={1.75} aria-hidden="true" />Delete</button>
            <button type="button" className="billy-control" disabled>Disabled</button>
          </div>
        </section>

        <section className="billy-surface grid overflow-hidden md:grid-cols-[var(--billy-sidebar-width)_minmax(0,1fr)]" aria-label="Chat surfaces">
          <aside className="grid content-start gap-2 bg-sidebar p-4">
            <h2 className="mb-2 font-semibold">Conversations</h2>
            <button type="button" className="billy-control text-left" aria-pressed="true">Weekend notes</button>
            <button type="button" className="billy-control text-left" aria-pressed="false">Reading list</button>
          </aside>
          <div className="mx-auto grid w-full max-w-[var(--billy-chat-width)] min-w-0 gap-4 p-4 sm:p-6">
            <p className="justify-self-end rounded-xl bg-[var(--billy-user)] px-4 py-2">How do I format a date?</p>
            <div className="grid gap-2">
              <p className="font-semibold">BILLY</p>
              <p>Use <code className="rounded bg-[var(--billy-inline-code)] px-1 font-mono">Intl.DateTimeFormat</code> for localized output.</p>
              <pre className="overflow-x-auto rounded-xl bg-[var(--billy-code)] p-4 font-mono text-[length:var(--billy-code-size)] text-[var(--billy-code-text)]"><code>{'new Intl.DateTimeFormat("en").format(date)'}</code></pre>
            </div>
            <div className="billy-surface grid w-full max-w-[var(--billy-composer-width)] gap-2 p-3 [border-radius:var(--billy-composer-radius)]">
              <label htmlFor="preview-composer">Message</label>
              <textarea id="preview-composer" className="billy-control w-full resize-y" rows={2} placeholder="Ask BILLY" />
              <button type="button" className="billy-control billy-primary inline-flex items-center gap-2 justify-self-end"><ArrowUp size={16} strokeWidth={1.75} aria-hidden="true" />Send</button>
            </div>
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-3" aria-label="Status examples">
          <p className="billy-surface p-4 text-secondary-text">Loading conversation…</p>
          <p className="rounded-xl bg-[var(--billy-error-surface)] p-4 text-danger">Could not load messages.</p>
          <p className="billy-surface p-4 text-secondary-text">No conversations yet.</p>
        </section>
      </div>
    </section>
  );
}
