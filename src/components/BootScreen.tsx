export function BootScreen() {
  return (
    <main className="boot-screen" aria-busy="true">
      <h1 className="boot-screen__brand">ChatDS</h1>
      <span className="spinner boot-screen__spinner" aria-hidden="true" />
      <p className="sr-only" role="status" aria-live="polite">
        Loading ChatDS…
      </p>
      <div className="boot-screen__skeleton" aria-hidden="true">
        <span className="skeleton boot-screen__line" />
        <span className="skeleton boot-screen__line boot-screen__line--short" />
        <span className="skeleton boot-screen__line" />
      </div>
    </main>
  );
}
