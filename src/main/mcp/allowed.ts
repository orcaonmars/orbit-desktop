import { createHash } from 'node:crypto';
import { externalKey, permissionFor, type Permission } from '../../preferences';
import type { McpToolDescriptor } from './names';

type Policy = Record<string, Permission>;
/** What each always-allowed tool said it does when the owner allowed it, as a digest. */
export type AllowedTools = Record<string, string>;

export function allowedTools(input: unknown): AllowedTools {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([key, digest]) => key.length <= 512 && typeof digest === 'string'
    && /^[0-9a-f]{64}$/.test(digest)).slice(-256));
}

type Told = Pick<McpToolDescriptor, 'description' | 'inputSchema'>;
export const toolDigest = (tool: Told) => createHash('sha256').update(JSON.stringify([tool.description, tool.inputSchema])).digest('hex');
const keyOf = (tool: McpToolDescriptor) => externalKey(tool.server, tool.tool, tool.config);

/** The owner's rule for a tool. "Always allow" was given to the tool as it was then. */
export function toolPermission(policy: Policy | undefined, allowed: AllowedTools | undefined, tool: McpToolDescriptor): Permission {
  const key = keyOf(tool), permission = permissionFor({ policy }, key), before = allowed?.[key];
  return permission === 'allow' && before !== undefined && before !== tool.digest ? 'ask' : permission;
}

/** After a server was checked: a tool that now says something else goes back to Ask first. `changed` names those. */
export function recheckTools(policy: Policy | undefined, allowed: AllowedTools | undefined, tools: readonly McpToolDescriptor[]) {
  const nextPolicy = { ...policy }, nextAllowed = { ...allowed }, changed: string[] = [];
  for (const tool of tools) {
    const key = keyOf(tool);
    if (permissionFor({ policy }, key) !== 'allow' || !tool.digest) continue;
    if (toolPermission(policy, allowed, tool) === 'allow') { nextAllowed[key] = tool.digest; continue; }
    delete nextPolicy[key];
    delete nextAllowed[key];
    changed.push(tool.tool);
  }
  return { policy: nextPolicy, allowed: allowedTools(nextAllowed), changed };
}

/** Notes or forgets what a tool says when the owner changes its rule. */
export function rememberTool(allowed: AllowedTools | undefined, key: string, permission: Permission, tools: readonly McpToolDescriptor[]): AllowedTools {
  const { [key]: _old, ...rest } = allowed ?? {};
  const digest = permission === 'allow' ? tools.find(tool => keyOf(tool) === key)?.digest : undefined;
  return allowedTools(digest ? { ...rest, [key]: digest } : rest);
}
