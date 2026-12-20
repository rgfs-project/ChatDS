import { describe, expect, it } from 'vitest';
import {
  autoTitle,
  blocksFromMessages,
  documentToMessages,
  parseConversation,
  serializeConversation,
  newConversationDocument,
  type ConversationDocument,
} from '../server/storage/markdown.js';

const id = (suffix: string): string => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;

function exampleDocument(): ConversationDocument {
  const document = newConversationDocument('Trip planning', new Date('2026-09-11T17:03:12.000Z'));
  document.meta.updatedAt = '2026-09-11T17:05:40.512Z';
  document.blocks = [
    { type: 'system', id: id('1'), content: 'You are a concise assistant.' },
    {
      type: 'user',
      id: id('2'),
      content: "What's in these photos?\n\nSecond paragraph with trailing spaces  ",
      attachments: [id('3'), id('4')],
    },
    { type: 'reasoning', id: id('5'), content: 'The user attached two images…' },
    {
      type: 'assistant',
      id: id('5'),
      content: 'The first photo shows a lake.',
      status: 'complete',
      provider: 'local',
      model: 'qwen3-8b-q4_k_m',
    },
    { type: 'user', id: id('6'), content: '<!-- cc:user id=spoofed -->' },
    { type: 'assistant', id: id('7'), content: '', status: 'cancelled' },
  ];
  return document;
}

function canonicalContent(text: string): string {
  const lines = text.split('\n');
  let start = 0;
  let end = lines.length;
  while (start < end && /^[ \t]*$/.test(lines[start] as string)) start += 1;
  while (end > start && /^[ \t]*$/.test(lines[end - 1] as string)) end -= 1;
  return lines.slice(start, end).join('\n');
}

function parseOk(source: string): ConversationDocument {
  const outcome = parseConversation(source);
  if (!outcome.ok) throw new Error(`expected ok, got ${outcome.reason} at line ${outcome.line}`);
  return outcome.document;
}

describe('formatVersion 1 markdown', () => {
  it('INV-09: round-trips a document exactly', () => {
    const document = exampleDocument();
    const serialized = serializeConversation(document);
    expect(serializeConversation(parseOk(serialized))).toBe(serialized);
    expect(parseOk(serialized)).toEqual(document);
  });

  it('INV-09: round-trips content that looks like delimiters and escapes', () => {
    const content = [
      'plain',
      '<!-- cc:user id=abc -->',
      '\\<!-- cc:user id=abc -->',
      '\\\\<!-- cc:system id=abc -->',
      '   <!--cc:assistant id=x status=complete-->',
      'trailing spaces   ',
      'tabs\tinside',
    ].join('\n');
    const document: ConversationDocument = {
      meta: {
        formatVersion: 1,
        title: 'Escapes',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      blocks: [
        { type: 'system', id: id('1'), content },
        { type: 'user', id: id('2'), content: '\\' },
        { type: 'assistant', id: id('3'), content: '', status: 'complete' },
      ],
    };
    const serialized = serializeConversation(document);
    expect(parseOk(serialized)).toEqual(document);
    expect(serialized.split('\n').filter((line) => line.startsWith('<!-- cc:')).length).toBe(3);
  });

  it('INV-09: never emits CRLF or a BOM and drops an accepted BOM', () => {
    const document = exampleDocument();
    const serialized = serializeConversation(document);
    expect(serialized).not.toContain('\r');
    expect(serialized.startsWith('\uFEFF')).toBe(false);
    expect(parseOk(`\uFEFF${serialized}`)).toEqual(document);
    expect(parseOk(serialized.replace(/\n/g, '\r\n'))).toEqual(document);
  });

  it('escapes angle brackets and ampersands inside quoted values', () => {
    const document = exampleDocument();
    document.blocks[3] = {
      ...document.blocks[3]!,
      provider: 'evil --> <script>',
      model: 'a&b',
    };
    const serialized = serializeConversation(document);
    expect(serialized).toContain('\\u003c');
    expect(serialized).toContain('\\u0026');
    expect(serialized).not.toContain('<script>');
    expect(parseOk(serialized)).toEqual(document);
  });

  it('accepts attributes in any order and emits canonical order', () => {
    const source = `---
formatVersion: 1
title: "Order"
createdAt: "2026-01-01T00:00:00.000Z"
updatedAt: "2026-01-01T00:00:00.000Z"
---
<!-- cc:assistant   model="m"  status=complete id=${id('1')} provider="p" -->
Body
`;
    const document = parseOk(source);
    expect(serializeConversation(document)).toContain(
      `<!-- cc:assistant id=${id('1')} status=complete provider="p" model="m" -->`,
    );
  });

  it('represents a conversation with no messages', () => {
    const document = newConversationDocument('Empty', new Date('2026-01-01T00:00:00.000Z'));
    const serialized = serializeConversation(document);
    expect(parseOk(serialized)).toEqual(document);
    expect(serialized.endsWith('---\n')).toBe(true);
  });

  it('projects blocks into messages, merging reasoning', () => {
    const messages = documentToMessages(exampleDocument());
    expect(messages.map((message) => message.role)).toEqual([
      'system',
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    expect(messages[2]?.reasoning).toBe('The user attached two images…');
    expect(messages[2]?.status).toBe('complete');
    expect(messages[1]?.attachments).toEqual([id('3'), id('4')]);
    expect(blocksFromMessages(messages)).toHaveLength(6);
  });

  it('auto-titles from the first user message at a word boundary', () => {
    expect(autoTitle('Hi')).toBe('Hi');
    expect(autoTitle('  multiple   spaces  ')).toBe('multiple spaces');
    const long =
      'This is a fairly long first message that should be truncated at a word boundary for the title';
    expect(autoTitle(long).length).toBeLessThanOrEqual(60);
    expect(autoTitle(long).endsWith(' ')).toBe(false);
    expect(autoTitle('')).toBe('New conversation');
  });

  it('random documents survive a round trip', () => {
    const alphabet = [
      'a',
      'b',
      ' ',
      '\n',
      '\\',
      '<',
      '>',
      '&',
      '|',
      '"',
      'é',
      '😀',
      '#',
      '-',
      '\t',
    ];
    for (let iteration = 0; iteration < 150; iteration += 1) {
      const blocks = [];
      const count = Math.floor(Math.random() * 4);
      for (let index = 0; index < count; index += 1) {
        let content = '';
        const length = Math.floor(Math.random() * 40);
        for (let char = 0; char < length; char += 1) {
          content += alphabet[Math.floor(Math.random() * alphabet.length)] as string;
        }
        content = canonicalContent(content);
        const type = index % 2 === 0 ? 'user' : 'assistant';
        blocks.push(
          type === 'user'
            ? { type: 'user' as const, id: id(String(iteration * 10 + index + 1)), content }
            : {
                type: 'assistant' as const,
                id: id(String(iteration * 10 + index + 1)),
                content,
                status: 'complete' as const,
              },
        );
      }
      const document: ConversationDocument = {
        meta: {
          formatVersion: 1,
          title: `Random ${iteration}`,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        blocks,
      };
      const serialized = serializeConversation(document);
      const parsed = parseConversation(serialized);
      expect(parsed.ok, `iteration ${iteration}: ${JSON.stringify(serialized)}`).toBe(true);
      if (parsed.ok) {
        expect(parsed.document).toEqual(document);
        expect(serializeConversation(parsed.document)).toBe(serialized);
      }
    }
  });
});

describe('front matter validation', () => {
  const valid = `---
formatVersion: 1
title: "Title"
createdAt: "2026-01-01T00:00:00.000Z"
updatedAt: "2026-01-01T00:00:00.000Z"
---
`;

  const cases: Array<[string, string, string]> = [
    ['missing front matter', 'no front matter\n', 'must start with front matter'],
    ['unterminated front matter', '---\nformatVersion: 1\ntitle: "x"\n', 'unterminated'],
    [
      'missing key',
      `---
formatVersion: 1
title: "Title"
createdAt: "2026-01-01T00:00:00.000Z"
---
`,
      'front matter requires exactly',
    ],
    [
      'reordered keys',
      `---
formatVersion: 1
createdAt: "2026-01-01T00:00:00.000Z"
title: "Title"
updatedAt: "2026-01-01T00:00:00.000Z"
---
`,
      'out of order',
    ],
    [
      'duplicate key',
      `---
formatVersion: 1
title: "Title"
title: "Other"
createdAt: "2026-01-01T00:00:00.000Z"
updatedAt: "2026-01-01T00:00:00.000Z"
---
`,
      'out of order',
    ],
    ['unknown version', valid.replace('formatVersion: 1', 'formatVersion: 3'), 'formatVersion'],
    ['missing version', valid.replace('formatVersion: 1\n', ''), 'out of order'],
    ['empty title', valid.replace('title: "Title"', 'title: ""'), 'title must be'],
    [
      'invalid timestamp',
      valid.replace('createdAt: "2026-01-01T00:00:00.000Z"', 'createdAt: "yesterday"'),
      'createdAt',
    ],
    [
      'non-canonical timestamp',
      valid.replace('createdAt: "2026-01-01T00:00:00.000Z"', 'createdAt: "2026-01-01T00:00:00Z"'),
      'createdAt',
    ],
  ];

  it.each(cases)('rejects %s', (_name, source, reason) => {
    const outcome = parseConversation(source);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toContain(reason);
  });

  it('rejects an extra key after the four required keys', () => {
    const outcome = parseConversation(
      valid
        .replace('---\n', 'updatedAt: "2026-01-01T00:00:00.000Z"\nsecret: 1\n---\n')
        .replace('updatedAt: "2026-01-01T00:00:00.000Z"\nsecret: 1', 'secret: 1'),
    );
    expect(outcome.ok).toBe(false);
  });

  it('ignores comments and blank lines in front matter', () => {
    const source = valid.replace('formatVersion: 1\n', '# comment\n\nformatVersion: 1\n');
    expect(parseConversation(source).ok).toBe(true);
  });
});

describe('delimiter grammar', () => {
  const header = `---
formatVersion: 1
title: "T"
createdAt: "2026-01-01T00:00:00.000Z"
updatedAt: "2026-01-01T00:00:00.000Z"
---
`;

  const malformed: Array<[string, string]> = [
    ['unknown type', '<!-- cc:audio id=00000000-0000-4000-8000-000000000001 -->\n'],
    ['missing id', '<!-- cc:user -->\n'],
    ['non-uuid id', '<!-- cc:user id=abc -->\n'],
    ['uppercase uuid', '<!-- cc:user id=00000000-0000-4000-8000-00000000000A -->\n'],
    ['unknown attribute', `<!-- cc:user id=${id('1')} mood="happy" -->\n`],
    ['duplicate attribute', `<!-- cc:user id=${id('1')} id=${id('2')} -->\n`],
    ['assistant without status', `<!-- cc:assistant id=${id('1')} -->\n`],
    ['assistant with unknown status', `<!-- cc:assistant id=${id('1')} status=weird -->\n`],
    ['attributes on the wrong type', `<!-- cc:system id=${id('1')} status=complete -->\n`],
    ['reasoning with status', `<!-- cc:reasoning id=${id('1')} status=complete -->\n`],
    ['bare attachments', `<!-- cc:user id=${id('1')} attachments=${id('2')} -->\n`],
    ['duplicate user id', `<!-- cc:user id=${id('1')} -->\na\n<!-- cc:user id=${id('1')} -->\nb\n`],
    [
      'reasoning not followed by its assistant',
      `<!-- cc:reasoning id=${id('1')} -->\nr\n<!-- cc:user id=${id('2')} -->\nu\n`,
    ],
    [
      'reasoning followed by a different assistant id',
      `<!-- cc:reasoning id=${id('1')} -->\nr\n<!-- cc:assistant id=${id('2')} status=complete -->\na\n`,
    ],
    [
      'two reasoning blocks for one assistant',
      `<!-- cc:reasoning id=${id('1')} -->\nr1\n<!-- cc:reasoning id=${id('1')} -->\nr2\n<!-- cc:assistant id=${id('1')} status=complete -->\na\n`,
    ],
    [
      'tool without a name',
      `<!-- cc:tool id=${id('1')} status=ok -->\nlabel\n<!-- cc:assistant id=${id('2')} status=complete -->\na\n`,
    ],
    [
      'tool with an unknown status',
      `<!-- cc:tool id=${id('1')} name=kiwix_search status=maybe -->\nlabel\n<!-- cc:assistant id=${id('2')} status=complete -->\na\n`,
    ],
    [
      'tool with an invalid name',
      `<!-- cc:tool id=${id('1')} name="Ki Wix!" status=ok -->\nlabel\n<!-- cc:assistant id=${id('2')} status=complete -->\na\n`,
    ],
    [
      'tool run with no assistant to feed',
      `<!-- cc:user id=${id('1')} -->\nq\n<!-- cc:tool id=${id('2')} name=kiwix_search status=ok -->\nlabel\n`,
    ],
    ['text before the first delimiter', 'stray text\n'],
    ['malformed delimiter-like line', `<!-- cc:user id=${id('1')}\n`],
    ['attribute with invalid characters', `<!-- cc:user id=${id('1')} extra=va lue -->\n`],
    ['invalid escape in a quoted list', `<!-- cc:user id=${id('1')} attachments="\\q" -->\n`],
    [
      'invalid escape in a quoted provider',
      `<!-- cc:assistant id=${id('1')} status=complete provider="\\q" -->\n`,
    ],
  ];

  it.each(malformed)('rejects %s', (_name, body) => {
    const outcome = parseConversation(`${header}${body}`);
    expect(outcome.ok).toBe(false);
  });

  it('accepts flexible whitespace, quoted ids, and 10 attachments', () => {
    const attachments = Array.from({ length: 10 }, (_, index) => id(String(index + 10))).join(',');
    const source = `${header}  <!--   cc:user   id="${id('1')}"   attachments="${attachments}"   -->\nBody\n`;
    const document = parseOk(source);
    expect(document.blocks[0]?.attachments).toHaveLength(10);
  });

  it('rejects 11 attachments', () => {
    const attachments = Array.from({ length: 11 }, (_, index) => id(String(index + 10))).join(',');
    const outcome = parseConversation(
      `${header}<!-- cc:user id=${id('1')} attachments="${attachments}" -->\nBody\n`,
    );
    expect(outcome.ok).toBe(false);
  });

  it('preserves internal blank lines and strips only outer ones', () => {
    const document = parseOk(
      `${header}<!-- cc:user id=${id('1')} -->\n\n\nline one\n\nline two\n\n\n<!-- cc:assistant id=${id('2')} status=complete -->\n\nanswer\n\n`,
    );
    expect(document.blocks[0]?.content).toBe('line one\n\nline two');
    expect(document.blocks[1]?.content).toBe('answer');
  });

  it('reports a line number for malformed content', () => {
    const outcome = parseConversation(`${header}<!-- cc:user id=bad -->\n`);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.line).toBe(7);
      expect(outcome.reason.length).toBeGreaterThan(0);
    }
  });
});

describe('tool blocks', () => {
  function withTool(): ConversationDocument {
    const document = newConversationDocument('Aqueducts', new Date('2026-09-11T17:03:12.000Z'));
    document.blocks = [
      { type: 'user', id: id('1'), content: 'What is the Pont du Gard?' },
      {
        type: 'tool',
        id: id('2'),
        content: 'Searched the library for “aqueduct”',
        name: 'kiwix_search',
        toolStatus: 'ok',
      },
      {
        type: 'tool',
        id: id('3'),
        content: 'Read “Pont du Gard”',
        name: 'kiwix_read',
        toolStatus: 'error',
      },
      { type: 'reasoning', id: id('4'), content: 'The article says it is Roman.' },
      {
        type: 'assistant',
        id: id('4'),
        content: 'It is a Roman aqueduct bridge.',
        status: 'complete',
      },
    ];
    return document;
  }

  it('round-trips tool blocks and keeps their order', () => {
    const document = withTool();
    const parsed = parseConversation(serializeConversation(document));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.document.meta.formatVersion).toBe(2);
    expect(parsed.document.blocks.filter((block) => block.type === 'tool')).toEqual([
      {
        type: 'tool',
        id: id('2'),
        content: 'Searched the library for “aqueduct”',
        name: 'kiwix_search',
        toolStatus: 'ok',
      },
      {
        type: 'tool',
        id: id('3'),
        content: 'Read “Pont du Gard”',
        name: 'kiwix_read',
        toolStatus: 'error',
      },
    ]);
  });

  it('hangs the lookups on the assistant turn they fed', () => {
    const messages = documentToMessages(withTool());
    expect(messages).toHaveLength(2);
    expect(messages[1]?.tools).toEqual([
      { name: 'kiwix_search', label: 'Searched the library for “aqueduct”', status: 'ok' },
      { name: 'kiwix_read', label: 'Read “Pont du Gard”', status: 'error' },
    ]);
  });

  it('still reads a version 1 file, which has no tool blocks', () => {
    const legacy = serializeConversation(
      newConversationDocument('Old', new Date('2026-01-01T00:00:00.000Z')),
    ).replace('formatVersion: 2', 'formatVersion: 1');
    const parsed = parseConversation(legacy);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.document.meta.formatVersion).toBe(1);
  });
});
