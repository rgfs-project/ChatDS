import { loadConfig } from '../server/config.js';
import { createLogger } from '../server/logger.js';
import { ChatIndex } from '../server/storage/chatIndex.js';
import { Paths } from '../server/storage/paths.js';
import { UserStore } from '../server/storage/users.js';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let target: string | null = null;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--user') {
      target = args[index + 1] ?? null;
      index += 1;
    }
  }
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel });
  const paths = new Paths(config.dataDir);
  const users = new UserStore(paths, logger, config);
  await users.init();
  const index = new ChatIndex(paths, logger);

  const all = await users.list();
  const selected = target
    ? all.filter((user) => user.username === target || user.id === target)
    : all;
  if (target && selected.length === 0) {
    process.stderr.write(`No user matches "${target}"\n`);
    process.exit(1);
  }
  let total = 0;
  for (const user of selected) {
    const entries = await index.rebuild(user.id);
    total += entries.length;
    process.stdout.write(`${user.username}: ${entries.length} conversations indexed\n`);
  }
  if (selected.length === 0) process.stdout.write('No users found\n');
  else process.stdout.write(`Rebuilt ${total} conversation index entries\n`);
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
