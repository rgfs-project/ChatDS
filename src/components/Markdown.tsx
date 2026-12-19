import { isValidElement } from 'react';
import type { ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { cx } from '../lib/cn';
import { CodeBlock } from './CodeBlock';

const REMARK_PLUGINS = [remarkGfm];

function stripUnsafeScheme(value: string): string {
  return value.replace(/\s/g, '').toLowerCase();
}

export function safeHref(href: string | undefined | null): string | null {
  if (!href) return null;
  const trimmed = href.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('#')) return trimmed;
  if (/^(javascript|data|vbscript|file|blob):/i.test(stripUnsafeScheme(trimmed))) return null;
  try {
    const base = typeof window === 'undefined' ? 'https://chatds.local/' : window.location.href;
    const url = new URL(trimmed, base);
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') {
      return trimmed;
    }
    return null;
  } catch {
    return null;
  }
}

function isExternalHref(href: string): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return new URL(href, window.location.href).origin !== window.location.origin;
  } catch {
    return true;
  }
}

function collectText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return collectText(node.props.children);
  return '';
}

function languageOf(node: ReactNode): string | null {
  const child = Array.isArray(node) ? node[0] : node;
  if (isValidElement<{ className?: string }>(child)) {
    const match = /language-([\w+#.-]+)/.exec(child.props.className ?? '');
    return match?.[1] ?? null;
  }
  return null;
}

const COMPONENTS: Components = {
  a({ href, children, title, node: _node, ...rest }) {
    const safe = safeHref(href);
    if (!safe) {
      return (
        <span className="markdown-link--blocked" title="This link was removed for safety">
          {children}
        </span>
      );
    }
    const external = isExternalHref(safe);
    return (
      <a
        {...rest}
        href={safe}
        title={title}
        rel="noopener noreferrer"
        target={external ? '_blank' : undefined}
      >
        {children}
      </a>
    );
  },
  img({ src, alt, title, node: _node, ...rest }) {
    const safe = safeHref(typeof src === 'string' ? src : null);
    if (!safe) {
      return <span className="markdown-image--blocked">{alt || 'Image removed'}</span>;
    }
    return (
      <img
        {...rest}
        src={safe}
        alt={alt ?? ''}
        title={title}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
      />
    );
  },
  pre({ children }) {
    return <CodeBlock code={collectText(children)} language={languageOf(children)} />;
  },
  code({ className, children, node: _node, ...rest }) {
    return (
      <code {...rest} className={className}>
        {children}
      </code>
    );
  },
  table({ children }) {
    return (
      <div className="table-scroll" tabIndex={0} role="group" aria-label="Scrollable table">
        <table>{children}</table>
      </div>
    );
  },
};

export interface MarkdownProps {
  content: string;
  className?: string;
}

export function Markdown({ content, className }: MarkdownProps) {
  if (!content) return null;
  return (
    <div className={cx('markdown', className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        skipHtml
        urlTransform={(url) => safeHref(url) ?? ''}
        components={COMPONENTS}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
