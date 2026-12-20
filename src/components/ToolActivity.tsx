import { BookOpen, Search, TriangleAlert } from 'lucide-react';
import type { ToolActivityDto } from '@shared/api';
import { cx } from '../lib/cn';

/**
 * What a reply looked up before it answered, in the order it happened. It reads
 * like the reasoning row: one muted line per call, so a person can see the answer
 * was grounded in a real article rather than the model's memory.
 */
export function ToolActivity({ tools }: { tools: ToolActivityDto[] }) {
  if (tools.length === 0) return null;
  return (
    <ul className="tool-activity" aria-label="Lookups">
      {tools.map((tool, index) => {
        const Icon =
          tool.status === 'error' ? TriangleAlert : tool.name === 'kiwix_read' ? BookOpen : Search;
        return (
          <li
            className={cx('tool-activity__row', tool.status === 'error' && 'is-error')}
            key={`${tool.name}-${index}`}
          >
            <span className="tool-activity__icon" aria-hidden="true">
              <Icon size={14} strokeWidth={1.8} />
            </span>
            <span className="tool-activity__label">{tool.label}</span>
          </li>
        );
      })}
    </ul>
  );
}
