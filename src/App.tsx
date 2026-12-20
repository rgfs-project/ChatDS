import { useEffect, useRef } from 'react';
import { AuthScreen } from './components/AuthScreen';
import { AppShell } from './components/AppShell';
import { BootScreen } from './components/BootScreen';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './state/auth';
import { ChatProvider } from './state/chat';
import { ConversationsProvider, useConversations } from './state/conversations';
import { ModelsProvider, useModels } from './state/models';
import { ThemeProvider } from './state/theme';
import { ToastProvider } from './state/toast';

function AppRoot() {
  const auth = useAuth();
  const conversations = useConversations();
  const models = useModels();
  const loadConversations = conversations.load;
  const loadModels = models.load;
  const previousStatus = useRef(auth.status);

  // Cold start: session, conversations, and models all race in parallel. The
  // two data requests may 401 before the session resolves; their providers
  // discard that, and the session decides whether the user is signed in.
  useEffect(() => {
    void loadConversations();
    void loadModels();
  }, [loadConversations, loadModels]);

  useEffect(() => {
    const previous = previousStatus.current;
    previousStatus.current = auth.status;
    if (auth.status === 'authenticated' && previous === 'unauthenticated') {
      void loadConversations();
      void loadModels();
    }
  }, [auth.status, auth.sessionEpoch, loadConversations, loadModels]);

  if (auth.status === 'unknown') return <BootScreen />;
  if (auth.status === 'unauthenticated') return <AuthScreen />;

  return (
    <ErrorBoundary level="shell" resetKey={auth.user?.id}>
      <AppShell />
    </ErrorBoundary>
  );
}

export default function App() {
  // The outermost boundary catches a failure in the providers or in AppRoot,
  // where the shell boundary does not exist yet: without it those errors leave
  // a blank window with nothing to press.
  return (
    <ErrorBoundary level="shell">
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <ModelsProvider>
              <ConversationsProvider>
                <ChatProvider>
                  <AppRoot />
                </ChatProvider>
              </ConversationsProvider>
            </ModelsProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
