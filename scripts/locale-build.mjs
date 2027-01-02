import { readFileSync } from 'node:fs';
import ts from '@typescript/typescript6';

// Inline only named English message constants at their own call sites. An unopened
// page therefore costs no English payload. The optional Chinese table is still lazy.
export function inlineEnglishMessages() {
  const source = readFileSync(new URL('../src/ui/locales/en.ts', import.meta.url), 'utf8');
  const catalog = ts.createSourceFile('en.ts', source, ts.ScriptTarget.Latest, true);
  const words = new Map();
  for (const stmt of catalog.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const entry of stmt.declarationList.declarations) {
      if (entry.initializer && ts.isStringLiteral(entry.initializer)) words.set(entry.name.getText(), entry.initializer.text);
    }
  }
  return { name: 'orbit-inline-english', enforce: 'pre', transform(code, file) {
    if (!/\.tsx?$/.test(file) || !code.includes("from './locales/en'")) return;
    const unit = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const edits = [];
    const sourceImport = unit.statements.find(s => ts.isImportDeclaration(s) && s.moduleSpecifier.text === './locales/en' &&
      !s.importClause?.isTypeOnly && s.importClause?.namedBindings && ts.isNamespaceImport(s.importClause.namedBindings));
    if (!sourceImport) return;
    const name = sourceImport.importClause.namedBindings.name.text;
    function visit(node) {
      if (node === sourceImport) return;
      if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === name) {
        const text = words.get(node.name.text);
        if (text === undefined) throw Error('Missing English message: ' + node.name.text);
        edits.push([node.getStart(unit), node.end, JSON.stringify(text)]);
      } else ts.forEachChild(node, visit);
    }
    visit(unit);
    // Unused imports are removed by the regular TypeScript/rollup build.
    for (const [start, end, replacement] of edits.reverse()) code = code.slice(0, start) + replacement + code.slice(end);
    return { code, map: null };
  } };
}

// Follow the actual static dependency graph, not just index.js. Moving strings
// into an eager modulepreload must never count as a startup improvement.
export function checkLocaleStartup() {
  return { name: 'orbit-locale-startup', generateBundle(_options, bundle) {
    const chunks = Object.values(bundle).filter(asset => asset.type === 'chunk');
    const chinese = chunks.find(chunk => Object.keys(chunk.modules).some(id => /[/\\]locales[/\\]zh-CN\.ts$/.test(id)));
    const entry = chunks.find(chunk => chunk.isEntry);
    if (!entry || !chinese) throw Error('The renderer entry and optional Chinese catalog must both exist.');
    const byName = new Map(chunks.map(chunk => [chunk.fileName, chunk]));
    const visited = new Set();
    function visit(name) {
      if (visited.has(name)) return;
      const chunk = byName.get(name);
      if (!chunk) throw Error('Missing renderer dependency: ' + name);
      visited.add(name);
      chunk.imports.forEach(visit);
    }
    visit(entry.fileName);
    if (visited.has(chinese.fileName) || !chunks.some(chunk => chunk.dynamicImports.includes(chinese.fileName)))
      throw Error('The Chinese catalog must be loaded on demand, never in the English startup graph.');
    // Reading aloud is the only startup code that would need Markdown tables, and it loads on first use.
    if ([...visited].some(name => Object.keys(byName.get(name).modules).some(id => /[/\\]remark-gfm[/\\]/.test(id))))
      throw Error('The Markdown table parser must be loaded on demand.');
    const bytes = [...visited].reduce((sum, name) => sum + Buffer.byteLength(byName.get(name).code), 0);
    // Full English startup graph before adding language selection (main 854826e), plus 1 KB for clickable
    // answer links and their address check (#294), plus 0.5 KB for photo citations with an emphasised number (#329)
    // and 0.2 KB for keyless local setup advice (#334).
    if (bytes > 470600) throw Error('English startup grew beyond the pre-localization baseline: ' + bytes);
    console.log('English startup: ' + bytes + ' bytes; Chinese is a separate on-demand chunk.');
  } };
}
