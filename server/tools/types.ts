import type { ToolActivityDto } from '../../shared/api.js';

export interface ToolRunContext {
  userId: string;
  conversationId: string;
  signal: AbortSignal;
}

export interface ToolOutcome {
  /** What the model reads back, as JSON text. */
  result: string;
  /** What the transcript shows the tool did. */
  label: string;
  status: ToolActivityDto['status'];
}

export interface ChatTool {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  run(args: Record<string, unknown>, context: ToolRunContext): Promise<ToolOutcome>;
}

export function failed(message: string, label: string): ToolOutcome {
  return { result: JSON.stringify({ error: message }), label, status: 'error' };
}

/**
 * The tools offered for one generation.
 *
 * A tool is only reachable by the name it is registered under; anything else the
 * model asks for comes back as an error result rather than an exception, so a
 * confused model cannot fail the reply.
 */
export class Toolbox {
  private readonly byName = new Map<string, ChatTool>();

  constructor(private readonly tools: ChatTool[]) {
    for (const tool of tools) this.byName.set(tool.name, tool);
  }

  get size(): number {
    return this.tools.length;
  }

  specs(): Array<{ name: string; description: string; parameters: Record<string, unknown> }> {
    return this.tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }));
  }

  async run(name: string, rawArguments: string, context: ToolRunContext): Promise<ToolOutcome> {
    const tool = this.byName.get(name);
    if (!tool) {
      return failed(`There is no tool called ${name}.`, `Tried an unknown tool (${name})`);
    }
    const args = parseArguments(rawArguments);
    if (args === null) {
      return failed('The tool arguments were not a JSON object.', `Could not call ${name}`);
    }
    try {
      return await tool.run(args, context);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The tool failed';
      return failed(message, `Could not call ${name}`);
    }
  }
}

function parseArguments(raw: string): Record<string, unknown> | null {
  if (raw.trim().length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function stringArgument(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === 'string' ? value.trim() : '';
}
