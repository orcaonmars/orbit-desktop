import { refractor } from 'refractor/core';

const grammars = {
  arduino: () => import('refractor/arduino'),
  bash: () => import('refractor/bash'),
  basic: () => import('refractor/basic'),
  c: () => import('refractor/c'),
  clike: () => import('refractor/clike'),
  cpp: () => import('refractor/cpp'),
  csharp: () => import('refractor/csharp'),
  css: () => import('refractor/css'),
  diff: () => import('refractor/diff'),
  go: () => import('refractor/go'),
  ini: () => import('refractor/ini'),
  java: () => import('refractor/java'),
  javascript: () => import('refractor/javascript'),
  json: () => import('refractor/json'),
  kotlin: () => import('refractor/kotlin'),
  less: () => import('refractor/less'),
  lua: () => import('refractor/lua'),
  makefile: () => import('refractor/makefile'),
  markdown: () => import('refractor/markdown'),
  markup: () => import('refractor/markup'),
  'markup-templating': () => import('refractor/markup-templating'),
  objectivec: () => import('refractor/objectivec'),
  perl: () => import('refractor/perl'),
  php: () => import('refractor/php'),
  python: () => import('refractor/python'),
  r: () => import('refractor/r'),
  regex: () => import('refractor/regex'),
  ruby: () => import('refractor/ruby'),
  rust: () => import('refractor/rust'),
  sass: () => import('refractor/sass'),
  scss: () => import('refractor/scss'),
  sql: () => import('refractor/sql'),
  swift: () => import('refractor/swift'),
  typescript: () => import('refractor/typescript'),
  vbnet: () => import('refractor/vbnet'),
  yaml: () => import('refractor/yaml'),
};

const aliases: Record<string, keyof typeof grammars> = {
  atom: 'markup', cs: 'csharp', dotnet: 'csharp', html: 'markup', ino: 'arduino',
  js: 'javascript', kt: 'kotlin', kts: 'kotlin', mathml: 'markup', md: 'markdown',
  objc: 'objectivec', py: 'python', rb: 'ruby', rss: 'markup', sh: 'bash', shell: 'bash',
  ssml: 'markup', svg: 'markup', ts: 'typescript', webmanifest: 'json', xml: 'markup', yml: 'yaml',
};

const loading = new Map<string, Promise<void>>();

export async function syntaxFor(language: string) {
  const name = Object.hasOwn(aliases, language) ? aliases[language] : language;
  if (!Object.hasOwn(grammars, name)) return undefined;
  if (!refractor.registered(name)) {
    let pending = loading.get(name);
    if (!pending) {
      pending = grammars[name as keyof typeof grammars]().then(module => { refractor.register(module.default); });
      loading.set(name, pending);
    }
    try {
      await pending;
    } finally {
      loading.delete(name);
    }
  }
  return (source: string) => refractor.highlight(source, name).children;
}
