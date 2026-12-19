import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Button } from './ui/Button';

interface ErrorBoundaryProps {
  children: ReactNode;
  level: 'shell' | 'sidebar' | 'transcript' | 'admin';
  resetKey?: string;
  onRetry?: () => void;
}

interface ErrorBoundaryState {
  error: Error | null;
}

const MESSAGES: Record<ErrorBoundaryProps['level'], { title: string; description: string }> = {
  shell: {
    title: 'ChatDS ran into a problem',
    description: 'The interface could not be rendered. Reload the app to recover.',
  },
  sidebar: {
    title: 'The conversation list failed',
    description: 'Your conversations are still safe. Try loading the list again.',
  },
  transcript: {
    title: 'This conversation could not be displayed',
    description: 'The message view ran into a problem. Your stored messages are unchanged.',
  },
  admin: {
    title: 'The admin section failed',
    description: 'Try loading this section again.',
  },
};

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

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children;

    const copy = MESSAGES[this.props.level];
    return (
      <div className={`error-boundary error-boundary--${this.props.level}`} role="alert">
        <AlertTriangle size={20} strokeWidth={1.8} aria-hidden="true" />
        <h2>{copy.title}</h2>
        <p>{copy.description}</p>
        <div className="error-boundary__actions">
          <Button
            variant="primary"
            leadingIcon={<RefreshCw size={16} aria-hidden="true" />}
            onClick={this.retry}
          >
            Try again
          </Button>
          {this.props.level === 'shell' ? (
            <Button onClick={() => window.location.reload()}>Reload app</Button>
          ) : null}
        </div>
      </div>
    );
  }
}
