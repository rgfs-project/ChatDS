import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createHarness,
  createConversation,
  waitForGeneration,
  type Harness,
  type TestClient,
} from './support/harness.js';
import { PNG_1X1, pngWithDimensions, upload } from './support/uploads.js';

async function signedIn(harness: Harness, username = 'alice'): Promise<TestClient> {
  await harness.createUser({ username });
  const client = harness.client();
  const response = await client.login(username, 'test-password-123');
  expect(response.status).toBe(200);
  return client;
}

describe('attachments', () => {
  let harness: Harness;
  let client: TestClient;

  beforeEach(async () => {
    harness = await createHarness();
    client = await signedIn(harness);
  });

  afterEach(async () => {
    await harness.close();
  });

  it('INV-27: sniffs image bytes and serves them with safe headers', async () => {
    const response = await upload(client, PNG_1X1, 'pixel.png', 'image/png');
    expect(response.status).toBe(201);
    expect(response.body).toMatchObject({
      kind: 'image',
      mediaType: 'image/png',
      size: PNG_1X1.length,
      linked: false,
    });
    const content = await client.get(`/api/attachments/${response.body.id}/content`);
    expect(content.status).toBe(200);
    expect(content.headers['content-type']).toBe('image/png');
    expect(content.headers['x-content-type-options']).toBe('nosniff');
    expect(content.headers['content-security-policy']).toContain('sandbox');
    expect(content.headers['content-disposition']).toContain('inline');
    expect(content.headers['cache-control']).toContain('private');
  });

  it('sniffs text, keeps a safe filename, and serves it as an attachment', async () => {
    const response = await upload(
      client,
      Buffer.from('# Notes\n\nHello world\n', 'utf8'),
      '../../notes.md',
      'text/markdown',
    );
    expect(response.status).toBe(201);
    expect(response.body.kind).toBe('text');
    expect(response.body.mediaType).toBe('text/markdown');
    const meta = await client.get(`/api/attachments/${response.body.id}`);
    expect(meta.body.filename).toBe('notes.md');
    const content = await client.get(`/api/attachments/${response.body.id}/content`);
    expect(content.headers['content-disposition']).toContain('attachment');
    expect(content.headers['content-type']).toBe('text/markdown');
  });

  it('INV-27: rejects SVG, HTML, binary text, and spoofed image types', async () => {
    const svg = await upload(
      client,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
      'x.png',
      'image/png',
    );
    expect(svg.status).toBe(415);
    expect(svg.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    const html = await upload(
      client,
      Buffer.from('<!doctype html><html></html>'),
      'x.txt',
      'text/plain',
    );
    expect(html.status).toBe(415);

    const binary = await upload(
      client,
      Buffer.from([0xff, 0xfe, 0x00, 0x01]),
      'x.txt',
      'text/plain',
    );
    expect(binary.status).toBe(415);

    const mismatch = await upload(client, PNG_1X1, 'x.gif', 'image/gif');
    expect(mismatch.status).toBe(415);

    const htmlHint = await upload(client, Buffer.from('plain text'), 'x.html', 'text/html');
    expect(htmlHint.status).toBe(415);
  });

  it('accepts a real image with a misleading text hint (content wins)', async () => {
    const response = await upload(client, PNG_1X1, 'photo.txt', 'text/plain');
    expect(response.status).toBe(201);
    expect(response.body.kind).toBe('image');
    expect(response.body.mediaType).toBe('image/png');
  });

  it('requires a file in the "file" field', async () => {
    const response = await client.agent
      .post('/api/attachments')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', client.origin)
      .set('x-csrf-token', client.csrf)
      .field('other', 'value');
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION');
  });

  it('rejects oversized uploads mid-stream and leaves no temp file', async () => {
    const small = await createHarness({ env: { MAX_ATTACHMENT_SIZE: '1024' } });
    try {
      const user = await small.createUser({ username: 'bob' });
      const smallClient = small.client();
      await smallClient.login(user.username, user.password);
      const response = await upload(smallClient, Buffer.alloc(4096, 0x41), 'big.txt', 'text/plain');
      expect(response.status).toBe(413);
      const dir = small.runtime.ctx.paths.attachmentsDir(user.id);
      const entries = await fs.readdir(dir).catch(() => []);
      expect(entries.filter((entry) => entry.endsWith('.tmp'))).toHaveLength(0);
    } finally {
      await small.close();
    }
  });

  it('enforces the per-user quota', async () => {
    const quota = await createHarness({ env: { MAX_TOTAL_ATTACHMENT_BYTES_PER_USER: '1500' } });
    try {
      const user = await quota.createUser({ username: 'bob' });
      const quotaClient = quota.client();
      await quotaClient.login(user.username, user.password);
      const first = await upload(quotaClient, Buffer.alloc(1000, 0x41), 'a.txt', 'text/plain');
      expect(first.status).toBe(201);
      const second = await upload(quotaClient, Buffer.alloc(1000, 0x42), 'b.txt', 'text/plain');
      expect(second.status).toBe(413);
      expect(second.body.error.code).toBe('QUOTA_EXCEEDED');
    } finally {
      await quota.close();
    }
  });

  it('rejects a decompression-bomb image', async () => {
    const response = await upload(
      client,
      pngWithDimensions(100_000, 100_000),
      'huge.png',
      'image/png',
    );
    expect(response.status).toBe(413);
  });

  it('INV-15: attachments are owned and cross-user access is 404', async () => {
    const uploaded = await upload(client, PNG_1X1, 'pixel.png', 'image/png');
    const other = await signedIn(harness, 'bob');
    for (const pathname of [
      `/api/attachments/${uploaded.body.id}`,
      `/api/attachments/${uploaded.body.id}/content`,
    ]) {
      expect((await other.get(pathname)).status).toBe(404);
    }
    expect((await other.delete(`/api/attachments/${uploaded.body.id}`)).status).toBe(404);
  });

  it('treats unreadable attachment metadata as missing', async () => {
    const uploaded = await upload(client, PNG_1X1, 'pixel.png', 'image/png');
    const user = await harness.runtime.ctx.users.findByUsername('alice');
    expect(user).not.toBeNull();
    const metaFile = harness.runtime.ctx.paths.attachmentMeta(
      user?.id ?? '',
      uploaded.body.id as string,
    );
    await fs.writeFile(metaFile, '{ not json');
    expect((await client.get(`/api/attachments/${uploaded.body.id}`)).status).toBe(404);
    expect((await client.get(`/api/attachments/${uploaded.body.id}/content`)).status).toBe(404);
  });

  it('deletes only pending attachments', async () => {
    const uploaded = await upload(client, PNG_1X1, 'pixel.png', 'image/png');
    expect((await client.delete(`/api/attachments/${uploaded.body.id}`)).status).toBe(204);
    expect((await client.get(`/api/attachments/${uploaded.body.id}`)).status).toBe(404);
  });

  it('links on send, refuses a second link, and deletes after the conversation', async () => {
    const uploaded = await upload(client, PNG_1X1, 'pixel.png', 'image/png');
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'look at this',
      attachmentIds: [uploaded.body.id],
    });
    expect(start.status).toBe(422);
    expect(start.body.error.code).toBe('MODEL_CAPABILITY_UNSUPPORTED');
    // Nothing was persisted by the rejected request.
    const rejectedConversation = await client.get(`/api/conversations/${conversation.id}`);
    expect(rejectedConversation.body.messages).toHaveLength(0);

    const textUpload = await upload(
      client,
      Buffer.from('attachment body'),
      'notes.txt',
      'text/plain',
    );
    const accepted = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'read this',
      attachmentIds: [textUpload.body.id],
    });
    expect(accepted.status).toBe(202);
    const linked = await client.get(`/api/attachments/${textUpload.body.id}`);
    expect(linked.body.linked).toBe(true);
    expect((await client.delete(`/api/attachments/${textUpload.body.id}`)).status).toBe(409);
    await waitForGeneration(client, accepted.body.generationId);

    const dto = await client.get(`/api/conversations/${conversation.id}`);
    const refs = dto.body.messages[0].attachments;
    expect(refs).toHaveLength(1);
    expect(refs[0].filename).toBe('notes.txt');
    expect(refs[0].missing).toBe(false);

    await client.delete(`/api/conversations/${conversation.id}`);
    const attachmentDir = harness.runtime.ctx.paths.attachmentDir(
      (await harness.runtime.ctx.users.findByUsername('alice'))!.id,
      textUpload.body.id,
    );
    await expect(fs.access(attachmentDir)).rejects.toBeTruthy();
  });

  it('inlines text attachments in the prompt and skips missing ones', async () => {
    const uploaded = await upload(
      client,
      Buffer.from('INLINE ATTACHMENT BODY'),
      'notes.txt',
      'text/plain',
    );
    const conversation = await createConversation(client);
    const start = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'read the attachment',
      attachmentIds: [uploaded.body.id],
    });
    await waitForGeneration(client, start.body.generationId);
    const last = harness.mock.requests
      .filter((entry) => entry.path.includes('/chat/completions'))
      .at(-1);
    const body = JSON.stringify(last?.body);
    expect(body).toContain('notes.txt');
    expect(body).toContain('INLINE ATTACHMENT BODY');

    const user = await harness.runtime.ctx.users.findByUsername('alice');
    await harness.runtime.ctx.conversations.update(user!.id, conversation.id, (document) => {
      document.blocks.push({
        type: 'user',
        id: '55555555-5555-4555-8555-555555555555',
        content: 'missing reference',
        attachments: ['66666666-6666-4666-8666-666666666666'],
      });
    });
    const dto = await client.get(`/api/conversations/${conversation.id}`);
    expect(dto.body.messages.at(-1).attachments[0].missing).toBe(true);
    const missingStart = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'continue',
    });
    expect(missingStart.status).toBe(202);
    expect((await waitForGeneration(client, missingStart.body.generationId)).state).toBe(
      'completed',
    );
  });

  it('rejects more than ten attachments per message', async () => {
    const conversation = await createConversation(client);
    const response = await client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'too many',
      attachmentIds: Array.from(
        { length: 11 },
        (_, index) => `77777777-7777-4777-8777-${String(index).padStart(12, '0')}`,
      ),
    });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe('VALIDATION');
  });

  it('keeps attachment storage out of the display filename', async () => {
    const uploaded = await upload(client, PNG_1X1, '../../etc/passwd', 'image/png');
    expect(uploaded.status).toBe(201);
    const user = (await harness.runtime.ctx.users.findByUsername('alice'))!;
    const dir = harness.runtime.ctx.paths.attachmentDir(user.id, uploaded.body.id);
    expect(path.basename(dir)).toBe(uploaded.body.id);
    const meta = JSON.parse(await fs.readFile(path.join(dir, 'meta.json'), 'utf8')) as {
      filename: string;
    };
    expect(meta.filename).toBe('passwd');
  });
});
