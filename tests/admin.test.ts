import fs from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createHarness,
  createConversation,
  type Harness,
  type TestClient,
} from './support/harness.js';
import { PNG_1X1 } from './support/uploads.js';

interface Actor {
  client: TestClient;
  id: string;
}

async function actor(harness: Harness, username: string, role: 'user' | 'admin'): Promise<Actor> {
  const user = await harness.createUser({ username, role });
  const client = harness.client();
  const response = await client.login(user.username, user.password);
  expect(response.status).toBe(200);
  return { client, id: user.id };
}

const ADMIN_GET_ROUTES = [
  '/api/admin/users',
  '/api/admin/providers',
  '/api/admin/settings',
  '/api/admin/audit',
];

const ADMIN_MUTATIONS: Array<{
  method: 'post' | 'patch' | 'delete';
  path: string;
  body?: unknown;
}> = [
  {
    method: 'post',
    path: '/api/admin/users',
    body: { username: 'someone', password: 'password-1234', role: 'user' },
  },
  {
    method: 'patch',
    path: '/api/admin/users/00000000-0000-4000-8000-000000000000',
    body: { status: 'disabled' },
  },
  {
    method: 'delete',
    path: '/api/admin/users/00000000-0000-4000-8000-000000000000',
    body: { confirmUsername: 'x' },
  },
  {
    method: 'post',
    path: '/api/admin/providers',
    body: { name: 'x', baseUrl: 'http://127.0.0.1:1' },
  },
  { method: 'patch', path: '/api/admin/providers/mock', body: { name: 'x' } },
  { method: 'delete', path: '/api/admin/providers/mock' },
  { method: 'post', path: '/api/admin/providers/mock/test' },
  { method: 'post', path: '/api/admin/providers/mock/refresh' },
  { method: 'patch', path: '/api/admin/settings', body: { registrationMode: 'open' } },
  { method: 'post', path: '/api/admin/maintenance/index-rebuild', body: {} },
];

describe('admin authorization', () => {
  let harness: Harness;
  let admin: Actor;

  beforeEach(async () => {
    harness = await createHarness();
    admin = await actor(harness, 'root', 'admin');
  });

  afterEach(async () => {
    await harness.close();
  });

  it('INV-24: enumerates every admin route and rejects non-admins', async () => {
    const user = await actor(harness, 'mallory', 'user');
    const anonymous = harness.client();
    for (const route of ADMIN_GET_ROUTES) {
      const unauth = await anonymous.get(route);
      expect(unauth.status, `${route} anonymous`).toBe(401);
      const forbidden = await user.client.get(route);
      expect(forbidden.status, `${route} non-admin`).toBe(403);
      expect(forbidden.body.error.code).toBe('FORBIDDEN');
      const allowed = await admin.client.get(route);
      expect(allowed.status, `${route} admin`).toBe(200);
    }
    for (const mutation of ADMIN_MUTATIONS) {
      const client = user.client;
      const response = await client[mutation.method](mutation.path, mutation.body);
      expect(response.status, `${mutation.method} ${mutation.path}`).toBe(403);
    }
  });

  it('INV-24: a disabled admin is rejected on the next request', async () => {
    const second = await actor(harness, 'second', 'admin');
    const disable = await admin.client.patch(`/api/admin/users/${second.id}`, {
      status: 'disabled',
    });
    expect(disable.status).toBe(200);
    expect((await second.client.get('/api/admin/users')).status).toBe(401);
  });

  it('INV-26: protects the last active admin from demote, disable, and delete', async () => {
    const demote = await admin.client.patch(`/api/admin/users/${admin.id}`, { role: 'user' });
    expect(demote.status).toBe(409);
    expect(demote.body.error.code).toBe('LAST_ADMIN');
    const disable = await admin.client.patch(`/api/admin/users/${admin.id}`, {
      status: 'disabled',
    });
    expect(disable.status).toBe(409);
    const remove = await admin.client.delete(`/api/admin/users/${admin.id}`, {
      confirmUsername: 'root',
    });
    expect(remove.status).toBe(409);
  });

  it('creates users, revokes their sessions on password reset, and deletes them', async () => {
    const created = await admin.client.post('/api/admin/users', {
      username: 'newuser',
      password: 'initial-password-1',
      role: 'user',
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ username: 'newuser', role: 'user', status: 'active' });
    expect(JSON.stringify(created.body)).not.toContain('passwordHash');

    const victim = harness.client();
    await victim.login('newuser', 'initial-password-1');
    expect((await victim.get('/api/conversations')).status).toBe(200);

    const reset = await admin.client.patch(`/api/admin/users/${created.body.id}`, {
      password: 'changed-password-1',
    });
    expect(reset.status).toBe(200);
    expect((await victim.get('/api/conversations')).status).toBe(401);

    const confirmation = await admin.client.delete(`/api/admin/users/${created.body.id}`, {
      confirmUsername: 'wrong',
    });
    expect(confirmation.status).toBe(400);
    const removed = await admin.client.delete(`/api/admin/users/${created.body.id}`, {
      confirmUsername: 'newuser',
    });
    expect(removed.status).toBe(204);
    expect(await harness.runtime.ctx.users.get(created.body.id)).toBeNull();
    await expect(
      fs.access(harness.runtime.ctx.paths.userDir(created.body.id)),
    ).rejects.toBeTruthy();
  });

  it('INV-25: provider secrets are write-only and never returned', async () => {
    const sentinel = 'sk-sentinel-secret-value';
    const created = await admin.client.post('/api/admin/providers', {
      name: 'Second provider',
      baseUrl: harness.mock.url,
      apiKey: sentinel,
      capabilities: { vision: true, reasoning: true },
    });
    expect(created.status).toBe(201);
    expect(created.body.hasApiKey).toBe(true);
    expect(JSON.stringify(created.body)).not.toContain(sentinel);

    const patched = await admin.client.patch(`/api/admin/providers/${created.body.id}`, {
      apiKey: `${sentinel}-2`,
    });
    expect(patched.status).toBe(200);
    const listed = await admin.client.get('/api/admin/providers');
    expect(JSON.stringify(listed.body)).not.toContain(sentinel);
    expect(
      listed.body.providers.some((provider: { id: string }) => provider.id === created.body.id),
    ).toBe(true);

    const cleared = await admin.client.patch(`/api/admin/providers/${created.body.id}`, {
      clearApiKey: true,
    });
    expect(cleared.body.hasApiKey).toBe(false);

    const test = await admin.client.post(`/api/admin/providers/${created.body.id}/test`);
    expect(test.status).toBe(200);
    expect(test.body.ok).toBe(true);

    const removed = await admin.client.delete(`/api/admin/providers/${created.body.id}`);
    expect(removed.status).toBe(204);
  });

  it('INV-19: provider create and edit re-run SSRF validation', async () => {
    for (const baseUrl of [
      'http://169.254.169.254/latest',
      'file:///etc/passwd',
      'http://user:pass@example.com',
      'http://[fd00:ec2::254]/',
    ]) {
      const response = await admin.client.post('/api/admin/providers', {
        name: 'bad',
        baseUrl,
      });
      expect(response.status, baseUrl).toBe(400);
      expect(response.body.error.code, baseUrl).toBe('ENDPOINT_NOT_ALLOWED');
    }
    const existing = await admin.client.post('/api/admin/providers', {
      name: 'local duplicate',
      baseUrl: harness.mock.url,
    });
    expect(existing.status).toBe(201);
    const edit = await admin.client.patch(`/api/admin/providers/${existing.body.id}`, {
      baseUrl: 'http://169.254.169.254/',
    });
    expect(edit.status).toBe(400);
    expect(edit.body.error.code).toBe('ENDPOINT_NOT_ALLOWED');
  });

  it('hides models from non-admins and validates the default model', async () => {
    const hidden = await admin.client.patch('/api/admin/settings', {
      hiddenModels: ['mock/mock-model', 'mock/mock-reasoner'],
    });
    expect(hidden.status).toBe(200);

    const user = await actor(harness, 'limited', 'user');
    const models = await user.client.get('/api/models');
    const mockModels = models.body.providers.find(
      (provider: { id: string }) => provider.id === 'mock',
    );
    expect(mockModels.models).toHaveLength(0);
    const conversation = await createConversation(user.client);
    const rejected = await user.client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'hidden?',
    });
    expect(rejected.status).toBe(400);
    expect(rejected.body.error.code).toBe('MODEL_NOT_FOUND');

    const adminConversation = await createConversation(admin.client);
    const allowed = await admin.client.post('/api/generations', {
      conversationId: adminConversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'admin can use it',
    });
    expect(allowed.status).toBe(202);

    const invalidDefault = await admin.client.patch('/api/admin/settings', {
      defaultProviderId: 'mock',
      defaultModelId: 'not-a-model',
    });
    expect(invalidDefault.status).toBe(400);
    expect(invalidDefault.body.error.code).toBe('MODEL_NOT_FOUND');

    const validDefault = await admin.client.patch('/api/admin/settings', {
      defaultProviderId: 'mock',
      defaultModelId: 'mock-model',
    });
    expect(validDefault.status).toBe(200);
    expect(validDefault.body.defaultModelId).toBe('mock-model');
  });

  it('registrationMode setting overrides the environment', async () => {
    expect((await admin.client.get('/api/admin/settings')).body.registrationMode).toBe('closed');
    await admin.client.patch('/api/admin/settings', { registrationMode: 'open' });
    const session = await harness.client().session();
    expect(session.body.registrationMode).toBe('open');
  });

  it('writes audit entries without secrets and never logs message content', async () => {
    const sentinel = 'sk-audit-sentinel';
    await admin.client.post('/api/admin/providers', {
      name: 'audited',
      baseUrl: harness.mock.url,
      apiKey: sentinel,
    });
    await admin.client.post('/api/admin/users', {
      username: 'audited-user',
      password: 'password-1234',
      role: 'user',
    });
    const audit = await admin.client.get('/api/admin/audit');
    expect(audit.status).toBe(200);
    const serialized = JSON.stringify(audit.body);
    expect(serialized).toContain('provider.create');
    expect(serialized).toContain('user.create');
    expect(serialized).not.toContain(sentinel);
    expect(serialized).not.toContain('password-1234');
  });

  it('rebuilds conversation indexes on demand', async () => {
    const user = await actor(harness, 'indexed', 'user');
    const conversation = await createConversation(user.client);
    await fs.rm(harness.runtime.ctx.paths.indexFile(user.id), { recursive: true, force: true });
    const response = await admin.client.post('/api/admin/maintenance/index-rebuild', {
      userId: user.id,
    });
    expect(response.status).toBe(200);
    expect(response.body.rebuilt).toBe(1);
    const all = await admin.client.post('/api/admin/maintenance/index-rebuild', {});
    expect(all.status).toBe(200);
    expect(all.body.rebuilt).toBeGreaterThanOrEqual(1);
    expect(conversation.id).toBeTruthy();
  });

  it('rejects role escalation in user-facing routes and schema violations', async () => {
    const user = await actor(harness, 'escapist', 'user');
    const response = await user.client.patch('/api/admin/users/' + user.id, { role: 'admin' });
    expect(response.status).toBe(403);
    const unknownField = await admin.client.post('/api/admin/users', {
      username: 'x',
      password: 'password-1234',
      role: 'user',
      passwordHash: 'injected',
    });
    expect(unknownField.status).toBe(400);
    expect(unknownField.body.error.code).toBe('VALIDATION');
  });

  it('cancels an active generation when the owner is disabled', async () => {
    const user = await harness.createUser({ username: 'busy' });
    const userClient = harness.client();
    await userClient.login(user.username, user.password);
    harness.mock.setOptions({ content: 'slow '.repeat(200), chunkDelayMs: 40 });
    const conversation = await createConversation(userClient);
    const start = await userClient.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'keep going',
    });
    expect(start.status).toBe(202);
    const disable = await admin.client.patch(`/api/admin/users/${user.id}`, { status: 'disabled' });
    expect(disable.status).toBe(200);
    // The session is revoked (401), and the generation is gone for anyone observing it.
    await expect(
      harness.runtime.ctx.generations.snapshot(user.id, start.body.generationId),
    ).rejects.toMatchObject({ code: 'GENERATION_NOT_FOUND' });
    const markdown = await fs.readFile(
      harness.runtime.ctx.paths.conversationFile(user.id, conversation.id),
      'utf8',
    );
    expect(markdown).toContain('status=cancelled');
  });

  it('rejects images for a model without vision before persisting', async () => {
    const user = await actor(harness, 'visionless', 'user');
    const conversation = await createConversation(user.client);
    const uploaded = await user.client.agent
      .post('/api/attachments')
      .set('Host', '127.0.0.1:3000')
      .set('Origin', user.client.origin)
      .set('x-csrf-token', user.client.csrf)
      .attach('file', PNG_1X1, { filename: 'x.png', contentType: 'image/png' });
    const response = await user.client.post('/api/generations', {
      conversationId: conversation.id,
      providerId: 'mock',
      modelId: 'mock-model',
      content: 'image',
      attachmentIds: [uploaded.body.id],
    });
    expect(response.status).toBe(422);
    expect(response.body.error.code).toBe('MODEL_CAPABILITY_UNSUPPORTED');
    const dto = await user.client.get(`/api/conversations/${conversation.id}`);
    expect(dto.body.messages).toHaveLength(0);
  });
});
