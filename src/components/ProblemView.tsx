import type { ReactNode } from 'react';
import { Badge, type BadgeTone } from './ui/Badge';

interface ProblemViewProps {
  /** The state in two words or fewer: `Error`, `Not found`. */
  label: string;
  tone?: BadgeTone;
  title: string;
  children?: ReactNode;
  actions?: ReactNode;
  /** Technical text for whoever has to report the failure. */
  details?: string | null;
}

/**
 * One shape for every failure and dead end: a state label, one sentence saying
 * what happened, one sentence saying what it cost, one row of actions, and the
 * technical text folded away for the person who has to report it.
 *
 * It is prose in the reading column, not a card: the app is a conversation, so
 * a failure reads like a message that could not be delivered rather than a
 * dialog that floated in from somewhere else.
 */
export function ProblemView({
  label,
  tone = 'danger',
  title,
  children,
  actions,
  details,
}: ProblemViewProps) {
  return (
    <div className="problem">
      <Badge tone={tone} className="problem__label">
        {label}
      </Badge>
      <h2 className="problem__title">{title}</h2>
      {children ? <div className="problem__body">{children}</div> : null}
      {actions ? <div className="problem__actions">{actions}</div> : null}
      {details ? (
        <details className="problem__details">
          <summary>What happened</summary>
          <pre>{details}</pre>
        </details>
      ) : null}
    </div>
  );
}
