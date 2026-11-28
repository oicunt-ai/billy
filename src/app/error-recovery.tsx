export function ErrorRecovery({ recover }: { recover: () => void }) {
  return (
    <main className="grid min-h-dvh place-items-center bg-canvas p-5 text-primary-text">
      <section className="billy-surface w-full max-w-md space-y-3 p-6" aria-labelledby="billy-recovery-title">
        <p className="text-sm font-semibold tracking-widest">BILLY</p>
        <h1 id="billy-recovery-title" className="text-xl font-semibold">BILLY couldn’t open this view</h1>
        <p className="text-sm text-secondary-text">Reload the view to continue.</p>
        <button type="button" onClick={recover} className="billy-control billy-primary text-sm">Reload view</button>
      </section>
    </main>
  );
}
