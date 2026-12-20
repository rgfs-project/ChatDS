import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './support/harness.js';
import { Paths } from '../server/storage/paths.js';
import { atomicWriteFile, cleanupTempFiles, readFileOrNull } from '../server/storage/fsAtomic.js';
import { KeyedLock } from '../server/storage/locks.js';
import { ConversationStore } from '../server/storage/conversations.js';
import { ChatIndex } from '../server/storage/chatIndex.js';
import { createLogger } from '../server/logger.js';
import { parseConversation } from '../server/storage/markdown.js';
import { hashToken } from '../server/storage/sessions.js';
import { SettingsStore } from '../server/storage/settings.js';
import type { Config } from '../server/config.js';

const logger = createLogger({ level: 'error', sink: () => {} });

export async function makeConversationStore(config: Config): Promise<{
  store: ConversationStore;
  index: ChatIndex;
  paths: Paths;
  userId: string;
}> {
  const paths = new Paths(config.dataDir);
  const index = new ChatIndex(paths, logger);
  const store = new ConversationStore(paths, index, logger);
  const userId = '11111111-1111-4111-8111-111111111111';
  await fs.mkdir(paths.chatsDir(userId), { recursive: true });
  return { store, index, paths, userId };
}

describe('paths', () => {
  it('INV-12: rejects request-controlled traversal in every segment', () => {
    const paths = new Paths('/tmp/chatds-data');
    expect(() =>
      paths.conversationFile('../../etc', '00000000-0000-4000-8000-000000000001'),
    ).toThrow();
    expect(() =>
      paths.conversationFile('00000000-0000-4000-8000-000000000001', '../evil.md'),
    ).toThrow();
    expect(() => paths.userDir('_system')).toThrow();
    expect(() => paths.sessionFile('nothex')).toThrow();
    expect(() => paths.auditFile('../../x')).toThrow();
    expect(() => paths.systemFile('../../etc/passwd')).toThrow();
    expect(
      paths
        .conversationFile(
          '00000000-0000-4000-8000-000000000001',
          '00000000-0000-4000-8000-000000000002',
        )
        .startsWith(path.resolve('/tmp/chatds-data')),
    ).toBe(true);
  });

  it('classifies top-level entries and rejects unsafe display filenames', () => {
    expect(Paths.classifyTopLevel('_system')).toBe('system');
    expect(Paths.classifyTopLevel('.gitkeep')).toBe('gitkeep');
    expect(Paths.classifyTopLevel('00000000-0000-4000-8000-000000000001')).toBe('user');
    expect(Paths.classifyTopLevel('notes.txt')).toBe('unknown');
    expect(Paths.isSafeDisplayFilename('photo.png')).toBe(true);
    expect(Paths.isSafeDisplayFilename('../../etc/passwd')).toBe(false);
    expect(Paths.isSafeDisplayFilename('bad\u0000name')).toBe(false);
  });
});

describe('durable writes and locking', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(await fs.realpath(process.cwd()), '.tmp-write-'));
  });

  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 });
  });

  it('writes atomically and never leaves a partial target', async () => {
    const file = path.join(dir, 'state.json');
    await atomicWriteFile(file, 'first');
    await atomicWriteFile(file, 'second');
    expect(await readFileOrNull(file)).toBe('second');
    const entries = await fs.readdir(dir);
    expect(entries.filter((entry) => entry.endsWith('.tmp'))).toHaveLength(0);
  });

  it('cleans only temp files matching the atomic-write pattern', async () => {
    await fs.writeFile(path.join(dir, '.target.abc12345.tmp'), 'stale');
    await fs.writeFile(path.join(dir, 'notes.txt'), 'keep');
    const removed = await cleanupTempFiles(dir, new Date(Date.now() + 1000));
    expect(removed).toBe(1);
    expect(await readFileOrNull(path.join(dir, 'notes.txt'))).toBe('keep');
  });

  it('serializes work per key', async () => {
    const lock = new KeyedLock();
    const order: string[] = [];
    await Promise.all([
      lock.run('a', async () => {
        order.push('a1-start');
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push('a1-end');
      }),
      lock.run('a', async () => {
        order.push('a2-start');
        order.push('a2-end');
      }),
      lock.run('b', async () => order.push('b')),
    ]);
    expect(order.indexOf('a1-end')).toBeLessThan(order.indexOf('a2-start'));
    expect(order).toContain('b');
  });
});

describe('conversation storage', () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await createHarness();
  });

  afterEach(async () => {
    await harness.close();
  });

  it('INV-11: rebuilds the index from Markdown after deletion', async () => {
    const store = harness.runtime.ctx.conversations;
    const user = await harness.createUser({ username: 'alice' });
    const created = await store.create(user.id, 'Hello');
    const indexFile = harness.runtime.ctx.paths.indexFile(user.id);
    await fs.rm(indexFile, { force: true });
    const listed = await store.list(user.id);
    expect(listed.map((entry) => entry.id)).toEqual([created.id]);
  });

  it('INV-11: hand-edits are reflected only after a rebuild', async () => {
    const store = harness.runtime.ctx.conversations;
    const user = await harness.createUser({ username: 'alice' });
    const created = await store.create(user.id, 'Original');
    const file = harness.runtime.ctx.paths.conversationFile(user.id, created.id);
    const raw = await fs.readFile(file, 'utf8');
    await fs.writeFile(file, raw.replace('title: "Original"', 'title: "Hand edited"'));
    await harness.runtime.ctx.index.rebuild(user.id);
    const listed = await store.list(user.id);
    expect(listed[0]?.title).toBe('Hand edited');
  });

  it('INV-10: a malformed conversation does not break the others', async () => {
    const store = harness.runtime.ctx.conversations;
    const user = await harness.createUser({ username: 'alice' });
    const good = await store.create(user.id, 'Good');
    const brokenId = '22222222-2222-4222-8222-222222222222';
    await fs.writeFile(
      harness.runtime.ctx.paths.conversationFile(user.id, brokenId),
      'not a conversation\n',
    );
    await harness.runtime.ctx.index.rebuild(user.id);
    const listed = await store.list(user.id);
    expect(listed).toHaveLength(2);
    expect(listed.find((entry) => entry.id === brokenId)?.malformed).toBe(true);
    await expect(store.read(user.id, brokenId)).rejects.toMatchObject({
      code: 'CONVERSATION_MALFORMED',
    });
    const loaded = await store.read(user.id, good.id);
    expect(loaded.document.meta.title).toBe('Good');
    const raw = await fs.readFile(
      harness.runtime.ctx.paths.conversationFile(user.id, brokenId),
      'utf8',
    );
    expect(raw).toBe('not a conversation\n');
  });

  it('keeps every concurrent append (lock correctness)', async () => {
    const store = harness.runtime.ctx.conversations;
    const user = await harness.createUser({ username: 'alice' });
    const created = await store.create(user.id, 'Concurrent');
    await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        store.update(user.id, created.id, (document) => {
          document.blocks.push({
            type: 'user',
            id: `33333333-3333-4333-8333-${String(index).padStart(12, '0')}`,
            content: `message ${index}`,
          });
        }),
      ),
    );
    const loaded = await store.read(user.id, created.id);
    expect(loaded.document.blocks).toHaveLength(8);
  });

  it('persists across a restart with the same DATA_DIR', async () => {
    const runtime = harness.runtime;
    const user = await harness.createUser({ username: 'alice' });
    const created = await runtime.ctx.conversations.create(user.id, 'Persisted');
    runtime.ctx.generations.shutdown();
    const { createRuntime } = await import('../server/runtime.js');
    const second = await createRuntime(harness.config, logger);
    const listed = await second.ctx.conversations.list(user.id);
    expect(listed.map((entry) => entry.id)).toEqual([created.id]);
    await second.close();
  });

  it('writes exactly one trailing newline and no CRLF', async () => {
    const store = harness.runtime.ctx.conversations;
    const user = await harness.createUser({ username: 'alice' });
    const created = await store.create(user.id, 'Line endings');
    await store.update(user.id, created.id, (document) => {
      document.blocks.push({
        type: 'user',
        id: '44444444-4444-4444-8444-444444444444',
        content: 'body',
      });
    });
    const raw = await fs.readFile(
      harness.runtime.ctx.paths.conversationFile(user.id, created.id),
      'utf8',
    );
    expect(raw.endsWith('\n')).toBe(true);
    expect(raw.endsWith('\n\n')).toBe(false);
    expect(raw).not.toContain('\r');
    expect(parseConversation(raw).ok).toBe(true);
  });
});

describe('settings storage', () => {
  let dataDir: string;

  /* A temp directory per case, without booting a runtime: this store is the unit
     under test, so the harness would only add a server to shut down. */
  beforeEach(async () => {
    dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'chatds-settings-'));
  });

  afterEach(async () => {
    await fs.rm(dataDir, { recursive: true, force: true });
  });

  async function writeSettings(body: string): Promise<Paths> {
    const paths = new Paths(dataDir);
    await fs.mkdir(paths.systemDir(), { recursive: true });
    await fs.writeFile(paths.settingsFile(), body);
    return paths;
  }

  it('reads an absent settings file as defaults', async () => {
    const paths = new Paths(dataDir);
    const store = new SettingsStore(paths, logger);
    await store.init();
    expect(await store.get()).toEqual({ version: 1 });
  });

  it('refuses to start on a version this build does not know', async () => {
    const paths = await writeSettings(JSON.stringify({ version: 2, registrationMode: 'open' }));
    const store = new SettingsStore(paths, logger);
    await expect(store.init()).rejects.toThrow(/different version \(2\)/);
    await expect(store.get()).rejects.toThrow(/different version \(2\)/);
  });

  it('never overwrites a file it cannot read', async () => {
    const body = JSON.stringify({ version: 2, registrationMode: 'open', hiddenModels: ['a/b'] });
    const paths = await writeSettings(body);
    const store = new SettingsStore(paths, logger);
    await expect(store.update({ registrationMode: 'closed' })).rejects.toThrow(/different version/);
    expect(await fs.readFile(paths.settingsFile(), 'utf8')).toBe(body);
  });

  it('refuses to start on corrupt JSON and keeps the file', async () => {
    const body = '{ this is not json';
    const paths = await writeSettings(body);
    const store = new SettingsStore(paths, logger);
    await expect(store.init()).rejects.toThrow(/not valid JSON/);
    expect(await fs.readFile(paths.settingsFile(), 'utf8')).toBe(body);
  });

  it('writes a patch on top of a readable file', async () => {
    const paths = await writeSettings(JSON.stringify({ version: 1, registrationMode: 'open' }));
    const store = new SettingsStore(paths, logger);
    await store.init();
    const saved = await store.update({ registrationMode: 'closed', hiddenModels: ['a/b'] });
    expect(saved.registrationMode).toBe('closed');
    expect(saved.hiddenModels).toEqual(['a/b']);
  });
});

describe('users and sessions', () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await createHarness();
  });

  afterEach(async () => {
    await harness.close();
  });

  it('enforces case-insensitive username uniqueness under concurrency', async () => {
    const results = await Promise.allSettled([
      harness.runtime.ctx.users.create({ username: 'Alice', password: 'password-1234' }),
      harness.runtime.ctx.users.create({ username: 'alice', password: 'password-1234' }),
      harness.runtime.ctx.users.create({ username: 'ALICE', password: 'password-1234' }),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(2);
    const found = await harness.runtime.ctx.users.findByUsername('aLiCe');
    expect(found?.username.toLowerCase()).toBe('alice');
  });

  it('rebuilds the derived user index when it is deleted', async () => {
    const user = await harness.createUser({ username: 'alice' });
    await fs.rm(harness.runtime.ctx.paths.usersIndexFile(), { force: true });
    await harness.runtime.ctx.users.init();
    expect((await harness.runtime.ctx.users.findByUsername('alice'))?.id).toBe(user.id);
  });

  it('rejects expired sessions and deletes the record', async () => {
    const user = await harness.createUser({ username: 'alice' });
    const sessions = harness.runtime.ctx.sessions;
    const issued = await sessions.create(user.id);
    const file = harness.runtime.ctx.paths.sessionFile(hashToken(issued.token));
    const record = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>;
    record['idleExpiresAt'] = new Date(Date.now() - 1000).toISOString();
    await fs.writeFile(file, JSON.stringify(record));
    expect(await sessions.get(issued.token)).toBeNull();
    expect(await readFileOrNull(file)).toBeNull();
  });

  it('stores only a hash of the session token', async () => {
    const user = await harness.createUser({ username: 'alice' });
    const issued = await harness.runtime.ctx.sessions.create(user.id);
    const raw = await fs.readFile(
      harness.runtime.ctx.paths.sessionFile(hashToken(issued.token)),
      'utf8',
    );
    expect(raw).not.toContain(issued.token);
    expect(raw).toContain(hashToken(issued.token));
  });
});

describe('prompt assembly', () => {
  it('drops the oldest messages whole and keeps system + newest', async () => {
    const harness = await createHarness();
    try {
      const { assemblePrompt } = await import('../server/generations/prompt.js');
      const user = await harness.createUser({ username: 'alice' });
      const messages = [
        {
          id: '00000000-0000-4000-8000-000000000001',
          role: 'system' as const,
          content: 'System prompt',
          reasoning: null,
          status: null,
          provider: null,
          model: null,
          attachments: [],
          tools: [],
        },
        ...Array.from({ length: 6 }, (_, index) => ({
          id: `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
          role: index % 2 === 0 ? ('user' as const) : ('assistant' as const),
          content: `message ${index} ${'word '.repeat(20)}`,
          reasoning: null,
          status: index % 2 === 0 ? null : ('complete' as const),
          provider: null,
          model: null,
          attachments: [],
          tools: [],
        })),
        {
          id: '10000000-0000-4000-8000-000000000999',
          role: 'user' as const,
          content: 'newest message',
          reasoning: null,
          status: null,
          provider: null,
          model: null,
          attachments: [],
          tools: [],
        },
      ];
      const assembled = await assemblePrompt({
        ownerId: user.id,
        messages,
        contextTokens: 120,
        maxOutputTokens: 20,
        vision: false,
        attachments: harness.runtime.ctx.attachments,
        maxInlinedTextBytes: 1024,
        logger,
      });
      expect(assembled.messages[0]).toEqual({ role: 'system', content: 'System prompt' });
      expect(assembled.messages.at(-1)?.role).toBe('user');
      expect(assembled.droppedMessages).toBeGreaterThan(0);
      expect(assembled.estimatedTokens).toBeLessThanOrEqual(assembled.budget);
    } finally {
      await harness.close();
    }
  });

  it('rejects a newest message that cannot fit', async () => {
    const harness = await createHarness();
    try {
      const { assemblePrompt } = await import('../server/generations/prompt.js');
      const user = await harness.createUser({ username: 'alice' });
      await expect(
        assemblePrompt({
          ownerId: user.id,
          messages: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              role: 'user',
              content: 'x '.repeat(1000),
              reasoning: null,
              status: null,
              provider: null,
              model: null,
              attachments: [],
              tools: [],
            },
          ],
          contextTokens: 100,
          maxOutputTokens: 50,
          vision: false,
          attachments: harness.runtime.ctx.attachments,
          maxInlinedTextBytes: 1024,
          logger,
        }),
      ).rejects.toMatchObject({ code: 'CONTEXT_TOO_LARGE' });
    } finally {
      await harness.close();
    }
  });
});
