// Starts the built app as it ships, for the journeys only. Pagoda switches off remote control of its window,
// so this entry, which no package contains, keeps the two switches the test driver needs.
const { app, dialog } = require('electron');
const { resolve } = require('node:path');
const root = resolve(__dirname, '../..');
const remove = app.commandLine.removeSwitch.bind(app.commandLine);
app.commandLine.removeSwitch = name => { if (!name.startsWith('remote-debugging')) remove(name); };
app.setAppPath(root);

// A process that dies must fail the journey, even when the window recovers.
const gone = [];
// Native questions are answered with the button named here, or refused. Each one is remembered.
globalThis.journey = { gone, folder: '', answer: '', asked: [] };
app.on('render-process-gone', (_event, _contents, details) => { if (details.reason !== 'clean-exit') gone.push('window: ' + details.reason); });
app.on('child-process-gone', (_event, details) => { if (details.reason !== 'clean-exit' && details.reason !== 'killed') gone.push(details.type + ': ' + details.reason); });
dialog.showOpenDialog = async () => ({ canceled: !globalThis.journey.folder, filePaths: globalThis.journey.folder ? [globalThis.journey.folder] : [] });
dialog.showMessageBox = async (...args) => {
  const { message, buttons = [], cancelId = 0 } = args.at(-1);
  globalThis.journey.asked.push(message);
  const chosen = buttons.indexOf(globalThis.journey.answer);
  return { response: chosen < 0 ? cancelId : chosen, checkboxChecked: false };
};

require(resolve(root, 'dist/main/index.cjs'));
