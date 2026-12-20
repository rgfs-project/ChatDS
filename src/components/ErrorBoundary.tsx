import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import { Button } from './ui/Button';
import { ProblemView } from './ProblemView';

interface ErrorBoundaryProps {
  children: ReactNode;
  level: 'shell' | 'sidebar' | 'transcript' | 'admin';
  resetKey?: string;
  onRetry?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

const COPY: Record<
  Exclude<ErrorBoundaryProps['level'], 'sidebar'>,
  { label: string; title: string; body: string }
> = {
  shell: {
    label: 'Error',
    title: 'ChatDS stopped rendering.',
    body: 'An error in the interface took the page down. Your conversations are Markdown files on this server and were not touched.',
  },
  transcript: {
    label: 'Error',
    title: 'These messages could not be displayed.',
    body: 'The message view hit an error. Your stored messages are unchanged.',
  },
  admin: {
    label: 'Error',
    title: 'This section failed to load.',
    body: 'The panel hit an error while rendering.',
  },
};

/**
 * The disclosure is for whoever reports the failure, not for a catalogue of the
 * server's paths and dependency versions: a stack goes to the console and to a
 * development build, and a shipped build shows the message only.
 */
function technicalDetails(error: Error): string {
  if (import.meta.env.DEV && error.stack) return `${error.message}\n\n${error.stack}`;
  return error.message;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[${this.props.level}]`, error, info.componentStack);
  }

  override componentDidUpdate(previous: ErrorBoundaryProps): void {
    if (previous.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  private retry = () => {
    this.setState({ error: null });
    this.props.onRetry?.();
  };

  private reload = () => window.location.reload();

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const { level } = this.props;
    if (level === 'sidebar') {
      return (
        <div className="problem-inline" role="alert">
          <p>The chat list failed to load.</p>
          <button type="button" className="text-button" onClick={this.retry}>
            Try again
          </button>
        </div>
      );
    }

    const copy = COPY[level];
    const actions = (
      <>
        <Button
          variant="primary"
          leadingIcon={<RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" />}
          onClick={level === 'shell' ? this.reload : this.retry}
        >
          {level === 'shell' ? 'Reload the app' : 'Try again'}
        </Button>
        {level === 'shell' ? (
          <Button onClick={this.retry}>Try again without reloading</Button>
        ) : null}
      </>
    );

    const view = (
      <ProblemView
        label={copy.label}
        title={copy.title}
        actions={actions}
        details={technicalDetails(error)}
      >
        <p>{copy.body}</p>
      </ProblemView>
    );

    if (level === 'shell') {
      return (
        <div className="problem-page">
          <h1 className="sr-only">ChatDS</h1>
          <div className="problem-page__scroll" role="alert">
            {view}
          </div>
        </div>
      );
    }

    return (
      <div className={level === 'admin' ? 'problem-pane problem-pane--inset' : 'problem-pane'}>
        <div className="problem-pane__scroll" role="alert">
          {view}
        </div>
      </div>
    );
  }
}
