import { useState, useEffect } from 'react';
import { Check, Copy } from 'lucide-react';
import { copyText } from '../lib/copyText';
import { useToast } from '../state/toast';

export function CodeBlock({ code, language }: { code: string; language: string | null }) {
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const onCopy = async () => {
    try {
      await copyText(code);
      setCopied(true);
    } catch {
      toast.notify({ variant: 'error', message: 'Could not copy the code block.' });
    }
  };

  return (
    <div className="code-block">
      <div className="code-block__bar">
        <span className="code-block__language">{language ?? 'Code'}</span>
        <button
          type="button"
          className="code-block__copy"
          onClick={() => void onCopy()}
          aria-label={copied ? 'Code copied' : 'Copy code'}
        >
          {copied ? (
            <Check size={15} strokeWidth={2} aria-hidden="true" />
          ) : (
            <Copy size={15} strokeWidth={1.8} aria-hidden="true" />
          )}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre
        className="code-block__pre"
        tabIndex={0}
        aria-label={language ? `${language} code block` : 'Code block'}
      >
        <code>{code}</code>
      </pre>
    </div>
  );
}
