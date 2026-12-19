import assert from 'node:assert/strict';
import {
  parseConversation,
  serializeConversation,
  type ConversationDocument,
  newConversationDocument,
} from '../server/storage/markdown.js';

const doc: ConversationDocument = newConversationDocument(
  'Trip planning',
  new Date('2026-09-11T17:03:12.000Z'),
);
doc.blocks.push(
  {
    type: 'system',
    id: '6f1c1111-1111-4111-8111-111111111111',
    content: 'You are a concise assistant.',
  },
  {
    type: 'user',
    id: '0b7e2222-2222-4222-8222-222222222222',
    content:
      "What's in these photos?\n\nFirst <!-- cc:not-a-delimiter --> line\n\\\\<!-- cc:user id=x -->",
    attachments: ['a1f23333-3333-4333-8333-333333333333', 'c93d4444-4444-4444-8444-444444444444'],
  },
  {
    type: 'reasoning',
    id: '9d445555-5555-4555-8555-555555555555',
    content: 'The user attached two images…',
  },
  {
    type: 'assistant',
    id: '9d445555-5555-4555-8555-555555555555',
    content: 'The first photo shows…',
    status: 'complete',
    provider: 'local',
    model: 'qwen3-8b-q4_k_m',
  },
);
doc.meta.updatedAt = '2026-09-11T17:05:40.512Z';

const serialized = serializeConversation(doc);
const parsed = parseConversation(serialized);
assert.equal(parsed.ok, true, JSON.stringify(parsed));
if (parsed.ok) {
  assert.deepEqual(parsed.document, doc);
  assert.equal(serializeConversation(parsed.document), serialized);
  assert.ok(!serialized.includes('\r'));
  console.log(serialized);
}
