import { Menu as MenuIcon, PanelLeft, PanelLeftClose } from 'lucide-react';
import { IconButton } from './ui/Button';

export interface HeaderProps {
  collapsed: boolean;
  isMobile: boolean;
  drawerOpen: boolean;
  title: string;
  onToggleSidebar: () => void;
}

export function Header({ collapsed, isMobile, drawerOpen, title, onToggleSidebar }: HeaderProps) {
  const expanded = isMobile ? drawerOpen : !collapsed;
  const label = isMobile
    ? drawerOpen
      ? 'Close navigation'
      : 'Open navigation'
    : collapsed
      ? 'Expand sidebar'
      : 'Collapse sidebar';

  return (
    <header className="app-header">
      <div className="app-header__left">
        <IconButton
          label={label}
          size="md"
          aria-expanded={expanded}
          aria-controls={isMobile ? 'mobile-navigation' : 'app-sidebar'}
          onClick={onToggleSidebar}
          className="app-header__toggle"
        >
          {isMobile ? (
            <MenuIcon size={19} strokeWidth={1.8} aria-hidden="true" />
          ) : collapsed ? (
            <PanelLeft size={19} strokeWidth={1.8} aria-hidden="true" />
          ) : (
            <PanelLeftClose size={19} strokeWidth={1.8} aria-hidden="true" />
          )}
        </IconButton>
        <a className="app-header__brand" href="#/">
          ChatDS
        </a>
      </div>
      <span className="app-header__title" title={title}>
        {title}
      </span>
      <div className="app-header__right" aria-hidden="true" />
    </header>
  );
}
