import { chartSvg } from './chart-view';
import { inert } from './inert';
import { drawPage } from './page';

// The only script on a chart page, built into dist/chart/index.js.
drawPage('chart', async (source, dark) => {
  const { svg, width } = await chartSvg(source, dark, Math.max(280, Math.min(document.body.clientWidth - 32, 720)));
  return { svg: inert(svg), width };
});
