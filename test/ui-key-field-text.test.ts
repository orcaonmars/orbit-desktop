import { readFileSync } from 'node:fs';
import ts from '@typescript/typescript6';
import { expect, it } from 'vitest';

// Text placed straight into JSX skips the Chinese catalog. Setup and Settings, where a provider
// key is entered, must route every visible word through uiText. Class names and IDs are not text.
function literalText(path: string, source = readFileSync(path, 'utf8')) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: string[] = [];
  const words = (node: ts.Node) => (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && /[A-Za-z]{2,}/.test(node.text);
  const collect = (node: ts.Node, where: string) => {
    if (ts.isParenthesizedExpression(node)) return collect(node.expression, where);
    if (words(node)) return hits.push(where + ' ' + node.getText());
    if (ts.isTemplateExpression(node) && /[A-Za-z]{2,}/.test(node.head.text + node.templateSpans.map(span => span.literal.text).join(''))) hits.push(where + ' ' + node.getText());
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.PlusToken, ts.SyntaxKind.AmpersandAmpersandToken].includes(node.operatorToken.kind)) {
      if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) collect(node.left, where);
      collect(node.right, where);
    }
    if (ts.isConditionalExpression(node)) { collect(node.whenTrue, where); collect(node.whenFalse, where); }
  };
  const visit = (node: ts.Node): void => {
    const line = () => path + ':' + (file.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    if (ts.isJsxExpression(node) && node.expression && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) collect(node.expression, line());
    if (ts.isJsxAttribute(node) && ['placeholder', 'title', 'aria-label', 'alt'].includes(node.name.getText()) && node.initializer) {
      if (ts.isStringLiteral(node.initializer)) collect(node.initializer, line());
      else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) collect(node.initializer.expression, line());
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return hits;
}

it('keeps setup and Settings free of English text that skips translation', () => {
  expect(literalText('src/ui/onboarding.tsx')).toEqual([]);
  expect(literalText('src/ui/settings.tsx')).toEqual([]);
});

it('finds direct text in children and attributes, so the guard cannot pass by missing it', () => {
  const sample = `const a = <label>{label}{custom && '(optional)'}<input className="wide" placeholder={mask ? 'Saved ' + mask : uiText(en.enter)}/></label>;
const b = <p title="Plain words" aria-label={uiText(en.ok)}>{uiText(en.ok)}</p>;`;
  expect(literalText('sample.tsx', sample)).toEqual([
    "sample.tsx:1 '(optional)'", "sample.tsx:1 'Saved '", 'sample.tsx:2 "Plain words"',
  ]);
});
