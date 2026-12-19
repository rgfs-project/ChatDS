import request from 'supertest';
import type { TestClient } from './harness.js';

export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

export function upload(
  client: TestClient,
  buffer: Buffer,
  filename: string,
  contentType: string,
): request.Test {
  return client.agent
    .post('/api/attachments')
    .set('Host', '127.0.0.1:3000')
    .set('Origin', client.origin)
    .set('x-csrf-token', client.csrf)
    .attach('file', buffer, { filename, contentType });
}

export function pngWithDimensions(width: number, height: number): Buffer {
  const buffer = Buffer.from(PNG_1X1);
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return buffer;
}
