/**
 * Names and limits for MCP tools offered to the chat agent. Each tool gets a provider-safe name
 * (letters, digits, underscores and dashes, 64 characters at most) that maps back to its server and tool.
 */

export interface McpToolDescriptor {
  server: string;
  config?: string;
  tool: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** Of everything the server says about the tool, before any of it is shortened. */
  digest?: string;
}

export interface QualifiedMcpTool extends McpToolDescriptor {
  /** The name the model sees, for example `mcp__notes__search`. */
  name: string;
}

export const mcpToolLimit = 60;
export const mcpDescriptionLimit = 1000;
const nameLimit = 64;

export function isMcpToolName(name: string): boolean {
  return name.startsWith('mcp__');
}

function clean(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]/g, '_');
}

/** A schema the model can use. Anything other than an object schema becomes an empty object. */
export function usableSchema(schema: unknown): Record<string, unknown> {
  if (schema && typeof schema === 'object' && !Array.isArray(schema) && (schema as { type?: unknown }).type === 'object') {
    return schema as Record<string, unknown>;
  }
  return { type: 'object', properties: {} };
}

/** With more tools than fit, every server gets an equal share, so one with many tools can't push out the others. */
function fairShare(tools: readonly McpToolDescriptor[]): readonly McpToolDescriptor[] {
  if (tools.length <= mcpToolLimit) return tools;
  const count = new Map<string, number>();
  const turn = tools.map(tool => { const number = count.get(tool.server) ?? 0; count.set(tool.server, number + 1); return number; });
  const kept = new Set(tools.map((_, index) => index).sort((a, b) => turn[a] - turn[b] || a - b).slice(0, mcpToolLimit));
  return tools.filter((_, index) => kept.has(index));
}

/** Give every tool a unique, provider-safe name, and keep at most `mcpToolLimit` tools. */
export function qualifyMcpTools(tools: readonly McpToolDescriptor[]): QualifiedMcpTool[] {
  const taken = new Set<string>();
  const result: QualifiedMcpTool[] = [];
  for (const tool of fairShare(tools)) {
    const base = ('mcp__' + clean(tool.server) + '__' + clean(tool.tool)).slice(0, nameLimit);
    let name = base;
    for (let suffix = 2; taken.has(name); suffix++) name = base.slice(0, nameLimit - String(suffix).length - 1) + '_' + suffix;
    taken.add(name);
    result.push({
      name,
      server: tool.server,
      config: tool.config,
      tool: tool.tool,
      description: tool.description.slice(0, mcpDescriptionLimit),
      inputSchema: usableSchema(tool.inputSchema),
      ...(tool.digest ? { digest: tool.digest } : {}),
    });
  }
  return result;
}

/** Parse the arguments the model sent. Anything that is not a JSON object becomes an empty object. */
export function parseMcpArguments(text: unknown): Record<string, unknown> {
  if (typeof text !== 'string') return {};
  try {
    const value = JSON.parse(text) as unknown;
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
