export function BootScreen() {
  return (
    <main className="boot-screen" aria-busy="true">
      <h1 className="boot-screen__brand">ChatDS</h1>
      <p className="sr-only" role="status" aria-live="polite">
        Loading ChatDS…
      </p>
    </main>
  );
}
