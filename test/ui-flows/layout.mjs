// Measures the real, rendered layout where a rule in the stylesheet can lose to a later one without anyone noticing.
import assert from 'node:assert/strict';

const wide = { width: 1440, height: 900, zoom: 1 };

async function fleetHasItsOwnWidth(_client, page, show) {
  const width = () => page.evaluate(() => document.querySelector('.settings > .page-inner').getBoundingClientRect().width);
  await show('fleet tasks', wide);
  assert.equal(await width(), 1120, 'Fleet is as wide as its task rows need');
  await show('settings, general', wide);
  assert.equal(await width(), 1040, 'Settings keeps its narrower page');
}

/** Long lines are hard to follow back to the start of the next one. Code and tables keep the whole column. */
async function repliesKeepAReadableLine(_client, page, show) {
  await show('chat with code and a table', wide);
  const { longest, prose, code } = await page.evaluate(async () => {
    const markdown = document.querySelector('.answer .markdown'), text = document.createElement('p');
    text.textContent = 'The ferry leaves the north pier at ten past eight, and the crossing takes about forty minutes when the wind is low. '.repeat(8);
    markdown.prepend(text);
    await document.fonts.ready;
    const range = document.createRange(), node = text.firstChild, lines = new Map();
    for (let index = 0; index < node.length; index++) {
      range.setStart(node, index); range.setEnd(node, index + 1);
      const top = Math.round(range.getBoundingClientRect().top);
      lines.set(top, (lines.get(top) ?? 0) + 1);
    }
    return { longest: Math.max(...lines.values()), prose: text.getBoundingClientRect().width, code: markdown.querySelector('.code-block').getBoundingClientRect().width };
  });
  assert.ok(longest <= 80 && longest >= 60, 'A line of a reply holds ' + longest + ' characters');
  assert.ok(code > prose, 'Code keeps the whole column: ' + code + ' px next to ' + prose + ' px of prose');
}

export const layoutChecks = [fleetHasItsOwnWidth, repliesKeepAReadableLine];
