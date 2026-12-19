import { describe, expect, it } from 'vitest';
import { classifyAddress, resolveEndpoint, validateUrlShape } from '../server/providers/ssrf.js';
import { parseModelList } from '../server/providers/client.js';

const policy = { allowPrivate: true, allowlist: [] as string[] };

function resolverReturning(...addresses: string[]) {
  return async () =>
    addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
}

describe('address classification', () => {
  const cases: Array<[string, string]> = [
    ['127.0.0.1', 'loopback'],
    ['10.0.0.5', 'private'],
    ['172.16.0.1', 'private'],
    ['192.168.1.1', 'private'],
    ['100.64.0.1', 'private'],
    ['169.254.169.254', 'linklocal'],
    ['0.0.0.0', 'blocked'],
    ['224.0.0.1', 'blocked'],
    ['255.255.255.255', 'blocked'],
    ['::1', 'loopback'],
    ['::', 'blocked'],
    ['fd00:ec2::254', 'metadata'],
    ['fe80::1', 'linklocal'],
    ['fc00::1', 'private'],
    ['::ffff:10.0.0.1', 'private'],
    ['::ffff:169.254.169.254', 'linklocal'],
    ['8.8.8.8', 'public'],
    ['2606:4700::1111', 'public'],
    ['not-an-ip', 'blocked'],
  ];

  it.each(cases)('classifies %s as %s', (address, expected) => {
    expect(classifyAddress(address)).toBe(expected);
  });
});

describe('SSRF validation', () => {
  it('rejects non-http schemes, credentials, and fragments', () => {
    expect(() => validateUrlShape('file:///etc/passwd')).toThrow();
    expect(() => validateUrlShape('ftp://example.com')).toThrow();
    expect(() => validateUrlShape('http://user:pass@example.com')).toThrow();
    expect(() => validateUrlShape('http://example.com/#frag')).toThrow();
  });

  it('always blocks link-local, metadata, multicast, and unspecified addresses', async () => {
    for (const url of [
      'http://169.254.169.254/latest/meta-data',
      'http://[::ffff:169.254.169.254]/',
      'http://[fd00:ec2::254]/',
      'http://[fe80::1]/',
      'http://0.0.0.0/',
      'http://224.0.0.1/',
    ]) {
      await expect(resolveEndpoint(url, policy)).rejects.toMatchObject({
        code: 'ENDPOINT_NOT_ALLOWED',
      });
    }
  });

  it('honours ALLOW_PRIVATE_PROVIDER_HOSTS', async () => {
    await expect(
      resolveEndpoint('http://127.0.0.1:8080', { allowPrivate: false, allowlist: [] }),
    ).rejects.toMatchObject({ code: 'ENDPOINT_NOT_ALLOWED' });
    const allowed = await resolveEndpoint('http://127.0.0.1:8080', policy);
    expect(allowed.address).toBe('127.0.0.1');
  });

  it('INV-19: rejects a host whose DNS answer mixes public and private addresses (rebinding)', async () => {
    await expect(
      resolveEndpoint(
        'http://rebind.example:8080',
        { allowPrivate: false, allowlist: [] },
        resolverReturning('93.184.216.34', '127.0.0.1'),
      ),
    ).rejects.toMatchObject({ code: 'ENDPOINT_NOT_ALLOWED' });
  });

  it('returns the checked address for socket pinning', async () => {
    const endpoint = await resolveEndpoint(
      'http://provider.example:11434/v1',
      policy,
      resolverReturning('93.184.216.34'),
    );
    expect(endpoint.address).toBe('93.184.216.34');
    expect(endpoint.family).toBe(4);
    expect(endpoint.url.pathname).toBe('/v1');
  });

  it('enforces the host allowlist (exact and wildcard)', async () => {
    const allowlist = ['api.example.com', '*.trusted.test'];
    await expect(
      resolveEndpoint(
        'http://other.example.com',
        { allowPrivate: true, allowlist },
        resolverReturning('93.184.216.34'),
      ),
    ).rejects.toMatchObject({ code: 'ENDPOINT_NOT_ALLOWED' });
    await expect(
      resolveEndpoint(
        'http://api.example.com',
        { allowPrivate: true, allowlist },
        resolverReturning('93.184.216.34'),
      ),
    ).resolves.toBeTruthy();
    await expect(
      resolveEndpoint(
        'http://a.trusted.test',
        { allowPrivate: true, allowlist },
        resolverReturning('93.184.216.34'),
      ),
    ).resolves.toBeTruthy();
  });

  it('rejects IPv6-mapped loopback when private hosts are disabled', async () => {
    await expect(
      resolveEndpoint('http://[::1]:8080', { allowPrivate: false, allowlist: [] }),
    ).rejects.toMatchObject({ code: 'ENDPOINT_NOT_ALLOWED' });
  });
});

describe('model list parsing', () => {
  it('accepts data, models, and bare arrays and ignores garbage', () => {
    expect(parseModelList({ data: [{ id: 'a' }, { id: 'a' }, { name: 'b' }, 42] })).toEqual([
      { id: 'a', name: null, contextTokens: null },
      { id: 'b', name: 'b', contextTokens: null },
    ]);
    expect(parseModelList({ models: ['x'] })).toEqual([
      { id: 'x', name: null, contextTokens: null },
    ]);
    expect(parseModelList(['y'])).toEqual([{ id: 'y', name: null, contextTokens: null }]);
    expect(() => parseModelList('nope')).toThrow();
  });
});
