import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { thoughtLabel } from '../lib/thought';

export interface ReasoningProps {
  reasoning: string;
  streaming: boolean;
  hasAnswer: boolean;
  thoughtMs?: number | null;
}

/**
 * Reasoning is always collapsed by default. While reasoning streams and the
 * answer has not started, the summary is the CSS-only "Thinking" shimmer. The
 * first answer token switches it to "Thought for Ns" and collapses the details.
 */
export function Reasoning({ reasoning, streaming, hasAnswer, thoughtMs }: ReasoningProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (hasAnswer) setOpen(false);
  }, [hasAnswer]);

  if (!reasoning) return null;

  const isThinking = streaming && !hasAnswer;
  const label = isThinking
    ? 'Thinking'
    : thoughtMs !== null && thoughtMs !== undefined && hasAnswer
      ? thoughtLabel(thoughtMs)
      : 'Thought';

  return (
    <details
      className="reasoning"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="reasoning__summary">
        <span className={isThinking ? 'thinking-shimmer' : 'reasoning__label'}>{label}</span>
        <ChevronDown
          className="reasoning__chevron"
          size={16}
          strokeWidth={1.8}
          aria-hidden="true"
        />
      </summary>
      <div className="reasoning__body">{reasoning}</div>
    </details>
  );
}
