/**
 * The single polite live region for generation state. It receives only
 * "Assistant is responding" and the final outcome, never streaming tokens.
 */
export function LiveRegion({ message, messageId }: { message: string | null; messageId: number }) {
  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      <span key={messageId}>{message ?? ''}</span>
    </div>
  );
}
