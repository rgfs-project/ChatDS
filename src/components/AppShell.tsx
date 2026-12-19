import { useEffect, useRef, useState } from 'react';
import { useChat } from '../state/chat';
import { useConversations } from '../state/conversations';
import { useMediaQuery } from '../lib/useMediaQuery';
import { cx } from '../lib/cn';
import { navigateToChat, useHashRoute } from '../lib/hashRoute';
import type { SettingsRoute } from '../lib/hashRoute';
import { SettingsDialog } from './settings/SettingsDialog';
import { settingsTitle } from './settings/sections';
import { ChatView } from './ChatView';
import { Header } from './Header';
import { LiveRegion } from './LiveRegion';
import { Sidebar, SidebarContent } from './Sidebar';
import { Drawer } from './ui/Drawer';

const SIDEBAR_STORAGE_KEY = 'chatds.sidebar';
const OPEN_CONVERSATION_KEY = 'chatds.openConversation';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'collapsed';
  } catch {
    return false;
  }
}

export function AppShell() {
  const chat = useChat();
  const conversations = useConversations();
  const route = useHashRoute();
  const isMobile = useMediaQuery('(max-width: 767.98px)');
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const restoredConversation = useRef(false);
  const hadConversation = useRef(false);
  const previousRoute = useRef(route.name);
  const settingsRoute = useRef<SettingsRoute | null>(route.name === 'settings' ? route : null);

  if (route.name === 'settings') settingsRoute.current = route;
  const settingsOpen = route.name === 'settings';
  const routeKey = settingsOpen ? `settings:${route.group}:${route.section}` : 'chat';
  const summary = chat.conversationId ? conversations.get(chat.conversationId) : null;
  const title =
    route.name === 'settings'
      ? settingsTitle(route)
      : (summary?.title ?? chat.conversation?.title ?? 'ChatDS');

  useEffect(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? 'collapsed' : 'expanded');
    } catch {
      // Preference is best-effort.
    }
  }, [collapsed]);

  useEffect(() => {
    if (!isMobile) setDrawerOpen(false);
  }, [isMobile]);

  useEffect(() => {
    setDrawerOpen(false);
  }, [routeKey]);

  useEffect(() => {
    const cameFromSettings = previousRoute.current === 'settings';
    previousRoute.current = route.name;
    if (route.name !== 'chat') return;
    const frame = window.requestAnimationFrame(() => {
      const heading = document.getElementById('main-heading');
      if (!cameFromSettings) {
        heading?.focus();
        return;
      }
      const active = document.activeElement;
      if (!active || active === document.body) heading?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [routeKey, route.name]);

  useEffect(() => {
    document.title = title === 'ChatDS' ? 'ChatDS' : `${title} · ChatDS`;
  }, [title]);

  /* Remember the open conversation so a reload returns to it (and can resume
     observing its active generation) instead of dropping to the welcome view. */
  useEffect(() => {
    try {
      if (chat.conversationId) {
        hadConversation.current = true;
        window.localStorage.setItem(OPEN_CONVERSATION_KEY, chat.conversationId);
      } else if (hadConversation.current) {
        window.localStorage.removeItem(OPEN_CONVERSATION_KEY);
      }
    } catch {
      // Best-effort: the app still works without storage.
    }
  }, [chat.conversationId]);

  useEffect(() => {
    if (restoredConversation.current) return;
    if (chat.conversationId) {
      restoredConversation.current = true;
      return;
    }
    if (conversations.status !== 'success' || conversations.items.length === 0) return;
    restoredConversation.current = true;
    let stored: string | null = null;
    try {
      stored = window.localStorage.getItem(OPEN_CONVERSATION_KEY);
    } catch {
      stored = null;
    }
    if (stored && conversations.get(stored)) chat.openConversation(stored);
  }, [chat, conversations]);

  const toggleSidebar = () => {
    if (isMobile) {
      setDrawerOpen((value) => !value);
      return;
    }
    setCollapsed((value) => {
      const next = !value;
      if (!next) {
        window.requestAnimationFrame(() => {
          const sidebar = document.getElementById('app-sidebar');
          sidebar?.querySelector<HTMLElement>('.sidebar__new')?.focus();
        });
      }
      return next;
    });
  };

  return (
    <div className={cx('app-shell', collapsed && !isMobile && 'app-shell--collapsed')}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <Header
        collapsed={collapsed}
        isMobile={isMobile}
        drawerOpen={drawerOpen}
        title={title}
        onToggleSidebar={toggleSidebar}
      />
      <div className="app-body">
        {!isMobile ? <Sidebar collapsed={collapsed} onToggleSidebar={toggleSidebar} /> : null}
        <main id="main" className="app-main" tabIndex={-1}>
          <ChatView />
        </main>
      </div>

      <Drawer
        open={isMobile && drawerOpen}
        onClose={() => setDrawerOpen(false)}
        label="Navigation"
        id="mobile-navigation"
      >
        <SidebarContent collapsed={false} onNavigate={() => setDrawerOpen(false)} />
      </Drawer>

      {settingsRoute.current ? (
        <SettingsDialog
          route={settingsRoute.current}
          open={settingsOpen}
          onClose={navigateToChat}
        />
      ) : null}

      <LiveRegion message={chat.announcement} messageId={chat.announcementId} />
    </div>
  );
}
