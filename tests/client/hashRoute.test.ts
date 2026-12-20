import { describe, expect, it } from 'vitest';
import { parseRoute } from '../../src/lib/hashRoute';

describe('parseRoute', () => {
  it('reads the chat root', () => {
    expect(parseRoute('')).toEqual({ name: 'chat' });
    expect(parseRoute('#/')).toEqual({ name: 'chat' });
  });

  it('keeps a stale settings tab inside settings', () => {
    expect(parseRoute('#/settings/nope')).toEqual({
      name: 'settings',
      group: 'account',
      section: 'profile',
    });
    expect(parseRoute('#/admin/nope')).toEqual({
      name: 'settings',
      group: 'admin',
      section: 'users',
    });
  });

  it('reports a path that names neither chat nor settings', () => {
    expect(parseRoute('#/no-such-page')).toEqual({ name: 'not-found', path: '#/no-such-page' });
    expect(parseRoute('#/a/b')).toEqual({ name: 'not-found', path: '#/a/b' });
  });
});
