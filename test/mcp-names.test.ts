import { describe, expect, it } from 'vitest';
import { isMcpToolName, mcpDescriptionLimit, parseMcpArguments, qualifyMcpTools, usableSchema } from '../src/main/mcp/names';

const tool = (server: string, name: string, description = '') => ({ server, tool: name, description, inputSchema: { type: 'object' } });

describe('qualifyMcpTools', () => {
  it('replaces characters a provider does not accept', () => {
    const [result] = qualifyMcpTools([tool('my notes.app', 'search/all files')]);
    expect(result.name).toBe('mcp__my_notes_app__search_all_files');
    expect(result.server).toBe('my notes.app');
    expect(result.tool).toBe('search/all files');
  });

  it('replaces each UTF-16 unit of non-ASCII text', () => {
    expect(qualifyMcpTools([tool('café', 'ok')])[0].name).toBe('mcp__caf___ok');
  });

  it('cuts long names to 64 characters and keeps them unique after cutting', () => {
    const server = 's'.repeat(80);
    const tools = qualifyMcpTools([tool(server, 'first'), tool(server, 'second'), tool(server, 'third')]);
    const names = tools.map(item => item.name);
    expect(names.every(name => name.length === 64)).toBe(true);
    expect(new Set(names).size).toBe(3);
    expect(names[0]).toBe(('mcp__' + server).slice(0, 64));
    expect(names[1].endsWith('_2')).toBe(true);
    expect(names[2].endsWith('_3')).toBe(true);
  });

  it('separates names that only differ in replaced characters', () => {
    const names = qualifyMcpTools([tool('a', 'b.c'), tool('a', 'b/c'), tool('a', 'b_c')]).map(item => item.name);
    expect(names).toEqual(['mcp__a__b_c', 'mcp__a__b_c_2', 'mcp__a__b_c_3']);
  });

  it('avoids a suffix that another tool already uses as its own name', () => {
    const names = qualifyMcpTools([tool('a', 'b_2'), tool('a', 'b'), tool('a', 'b')]).map(item => item.name);
    expect(names).toEqual(['mcp__a__b_2', 'mcp__a__b', 'mcp__a__b_3']);
  });

  it('shares the places between servers when there are too many tools', () => {
    const many = Array.from({ length: 90 }, (_, index) => tool('big', 'b' + index));
    const names = (list: ReturnType<typeof tool>[]) => qualifyMcpTools(list).map(item => item.server + ':' + item.tool);
    const mixed = names([...many, tool('small', 'one'), tool('small', 'two'), ...many.map(item => ({ ...item, server: 'other' }))]);
    expect(mixed).toHaveLength(60);
    expect(mixed.filter(name => name.startsWith('small:'))).toEqual(['small:one', 'small:two']);
    expect(mixed.filter(name => name.startsWith('big:'))).toEqual(Array.from({ length: 29 }, (_, index) => 'big:b' + index));
    expect(names(many.slice(0, 60))).toEqual(many.slice(0, 60).map(item => 'big:' + item.tool));
  });

  it('keeps a description at the limit and cuts one over it', () => {
    const [exact, longer] = qualifyMcpTools([
      tool('a', 'x', 'd'.repeat(mcpDescriptionLimit)),
      tool('a', 'y', 'd'.repeat(mcpDescriptionLimit + 1)),
    ]);
    expect(exact.description).toHaveLength(mcpDescriptionLimit);
    expect(longer.description).toHaveLength(mcpDescriptionLimit);
  });

  it('keeps the config and returns nothing for no tools', () => {
    expect(qualifyMcpTools([])).toEqual([]);
    const [result] = qualifyMcpTools([{ ...tool('a', 'b'), config: 'project' }]);
    expect(result.config).toBe('project');
  });
});

describe('usableSchema', () => {
  it('only keeps object schemas', () => {
    const empty = { type: 'object', properties: {} };
    expect(usableSchema(undefined)).toEqual(empty);
    expect(usableSchema(null)).toEqual(empty);
    expect(usableSchema([{ type: 'object' }])).toEqual(empty);
    expect(usableSchema({ type: 'string' })).toEqual(empty);
    expect(usableSchema({ properties: {} })).toEqual(empty);
    const schema = { type: 'object', required: ['q'] };
    expect(usableSchema(schema)).toBe(schema);
  });
});

describe('parseMcpArguments and isMcpToolName', () => {
  it('reads only JSON objects', () => {
    expect(parseMcpArguments('')).toEqual({});
    expect(parseMcpArguments('null')).toEqual({});
    expect(parseMcpArguments('42')).toEqual({});
    expect(parseMcpArguments('"text"')).toEqual({});
    expect(parseMcpArguments({ already: 'object' })).toEqual({});
    expect(parseMcpArguments(' {"a":{"b":[1]}} ')).toEqual({ a: { b: [1] } });
  });

  it('recognises the prefix exactly', () => {
    expect(isMcpToolName('mcp__a__b')).toBe(true);
    expect(isMcpToolName('mcp_a')).toBe(false);
    expect(isMcpToolName('MCP__a')).toBe(false);
    expect(isMcpToolName('read_file')).toBe(false);
  });
});
