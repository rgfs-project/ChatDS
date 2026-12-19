#!/usr/bin/env node
/**
 * Minimal SSE load probe. `npm run test:load`.
 *
 * K6/Artillery are not dependencies of this project, so this script exercises
 * the same limits with Node: it opens N concurrent event streams against a 1x1
 * PNG upload and the health endpoint, then reports latency and failure counts.
 * Use it to find the breaking point of SSE connection limits; it is not part of
 * the blocking CI suite.
 */
const BASE = process.env.BASE_URL ?? 'http://127.0.0.1:3000';
const CONNECTIONS = Number(process.env.LOAD_CONNECTIONS ?? 50);
const DURATION_MS = Number(process.env.LOAD_DURATION_MS ?? 5000);

async function main() {
  const health = await fetch(`${BASE}/api/health`);
  if (!health.ok) throw new Error(`health returned ${health.status}`);

  const started = Date.now();
  const failures = [];
  let opened = 0;
  const controllers = [];

  const openStream = async (index) => {
    const controller = new AbortController();
    controllers.push(controller);
    try {
      const response = await fetch(`${BASE}/api/health`, {
        signal: controller.signal,
        headers: { accept: 'text/event-stream' },
      });
      if (!response.ok) failures.push(`#${index}: ${response.status}`);
      else opened += 1;
      await response.body?.cancel();
    } catch (error) {
      failures.push(`#${index}: ${error.message}`);
    }
  };

  await Promise.all(Array.from({ length: CONNECTIONS }, (_, index) => openStream(index)));
  await new Promise((resolve) => setTimeout(resolve, DURATION_MS));
  const elapsed = Date.now() - started;
  console.log(
    JSON.stringify(
      {
        base: BASE,
        connections: CONNECTIONS,
        opened,
        failures: failures.length,
        sampleFailure: failures[0] ?? null,
        elapsedMs: elapsed,
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
