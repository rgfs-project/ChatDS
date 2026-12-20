import type { Config } from '../config.js';
import type { Logger } from '../logger.js';
import type { SettingsStore } from '../storage/settings.js';
import type { UrlPolicy } from '../providers/ssrf.js';
import { KiwixClient, kiwixTools } from './kiwix.js';
import { Toolbox } from './types.js';

export interface ToolboxDeps {
  config: Config;
  logger: Logger;
  settings: SettingsStore;
}

/**
 * A kiwix-serve on the LAN is reached the same way a provider on the LAN is: the
 * URL is set by an admin, and private addresses only pass when the deployment
 * says they may, so the offline library inherits the provider host policy.
 */
export function toolPolicy(config: Config): UrlPolicy {
  return {
    allowPrivate: config.allowPrivateProviderHosts,
    allowlist: config.providerHostAllowlist,
  };
}

/**
 * The tools one generation may use. Built per generation from stored settings,
 * so turning the library off in the admin page stops the very next reply without
 * a restart.
 */
export async function buildToolbox(deps: ToolboxDeps): Promise<Toolbox | null> {
  const kiwix = await deps.settings.kiwix();
  if (!kiwix.baseUrl) return null;
  const client = new KiwixClient(
    { baseUrl: kiwix.baseUrl, books: kiwix.books },
    toolPolicy(deps.config),
    deps.logger,
  );
  const tools = kiwixTools(client);
  return tools.length > 0 ? new Toolbox(tools) : null;
}

export function kiwixClientFor(deps: ToolboxDeps, baseUrl: string, books: string[]): KiwixClient {
  return new KiwixClient({ baseUrl, books }, toolPolicy(deps.config), deps.logger);
}
