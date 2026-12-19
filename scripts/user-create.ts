import { randomUUID } from 'node:crypto';
import { loadConfig } from '../server/config.js';
import { createLogger } from '../server/logger.js';
import { Paths } from '../server/storage/paths.js';
import { UserStore, validatePassword, validateUsername } from '../server/storage/users.js';
import readline from 'node:readline';

interface Args {
  username: string;
  admin: boolean;
  adoptLocalData: boolean;
}

function parseArgs(argv: string[]): Args {
  let username = '';
  let admin = false;
  let adoptLocalData = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--username') {
      username = argv[index + 1] ?? '';
      index += 1;
    } else if (arg === '--admin') {
      admin = true;
    } else if (arg === '--adopt-local-data') {
      adoptLocalData = true;
    } else if (arg === '--help' || arg === '-h') {
      process.stdout.write(
        'Usage: npm run user:create -- --username <name> [--admin] [--adopt-local-data]\n' +
          'The password is read from an interactive prompt or stdin, never from argv.\n',
      );
      process.exit(0);
    } else {
      process.stderr.write(`Unknown argument: ${arg}\n`);
      process.exit(2);
    }
  }
  if (!username) {
    process.stderr.write('Missing --username\n');
    process.exit(2);
  }
  return { username, admin, adoptLocalData };
}

async function readPassword(): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: string[] = [];
    for await (const chunk of process.stdin) chunks.push(String(chunk));
    return chunks.join('').split('\n')[0] ?? '';
  }
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: true,
  });
  const writeToOutput = (rl as unknown as { _writeToOutput: (text: string) => void })
    ._writeToOutput;
  let prompt = 'Password: ';
  (rl as unknown as { _writeToOutput: (text: string) => void })._writeToOutput = function (
    text: string,
  ): void {
    if (text.includes(prompt)) writeToOutput.call(rl, prompt);
  };
  const first = await new Promise<string>((resolve) => {
    rl.question(prompt, (answer) => resolve(answer));
  });
  prompt = 'Confirm password: ';
  const second = await new Promise<string>((resolve) => {
    rl.question(prompt, (answer) => resolve(answer));
  });
  rl.close();
  process.stdout.write('\n');
  if (first !== second) {
    process.stderr.write('Passwords do not match\n');
    process.exit(1);
  }
  return first;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig();
  const logger = createLogger({ level: config.logLevel });
  const paths = new Paths(config.dataDir);
  const users = new UserStore(paths, logger, config);
  await users.init();

  validateUsername(args.username);
  const password = await readPassword();
  validatePassword(password);

  if (args.adoptLocalData && !config.localUserId) {
    process.stderr.write('LOCAL_USER_ID must be set to adopt existing local data\n');
    process.exit(1);
  }

  const existing = await users.findByUsername(args.username);
  if (existing) {
    process.stderr.write(`A user named "${args.username}" already exists\n`);
    process.exit(1);
  }

  const user = await users.create({
    username: args.username,
    password,
    role: args.admin ? 'admin' : 'user',
    ...(args.adoptLocalData && config.localUserId
      ? { id: config.localUserId, adoptExistingDirectory: true }
      : { id: randomUUID() }),
  });
  process.stdout.write(
    `Created ${user.role} "${user.username}" (${user.id}) in ${config.dataDir}\n`,
  );
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
