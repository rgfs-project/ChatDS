import { navigateToChat } from '../lib/hashRoute';
import { useNewConversation } from '../state/useNewConversation';
import { Button } from './ui/Button';
import { ProblemView } from './ProblemView';

/**
 * The shell survives an unknown path: the rail stays, the reading column says
 * what the address is and offers the two places a person could have meant.
 */
export function NotFoundView({ path }: { path: string }) {
  const { startNew } = useNewConversation();

  return (
    <div className="problem-pane">
      <h1 className="sr-only" id="main-heading" tabIndex={-1}>
        Page not found
      </h1>
      <div className="problem-pane__scroll">
        <ProblemView
          label="Not found"
          tone="neutral"
          title="There is no page at this address."
          actions={
            <>
              <Button variant="primary" onClick={startNew}>
                Start a new chat
              </Button>
              <Button onClick={navigateToChat}>Back to chats</Button>
            </>
          }
        >
          <p>
            <code className="problem__path">{path}</code> is not part of ChatDS. Pick a conversation
            in the sidebar, or start a new one.
          </p>
        </ProblemView>
      </div>
    </div>
  );
}
