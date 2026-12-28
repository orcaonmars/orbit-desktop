import mermaid from 'mermaid';
import { inert } from './inert';
import { diagramOptions } from './options';
import { drawPage, TooLarge } from './page';

// The only script on a Mermaid page, built into dist/diagram/index.js.
drawPage('diagram', async (source, dark) => {
  mermaid.initialize(diagramOptions(dark));
  const { svg, width } = await mermaid.render('diagram', source).catch((error: unknown) => {
    throw error instanceof Error && 'code' in error && error.code === 'LIMIT' ? new TooLarge() : error;
  });
  return { svg: inert(svg), width };
});
