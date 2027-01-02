// A goal plan from a local-model draft to a combined branch, on a throwaway Git project in the test profile.
// LM Studio is replaced inside this process. Nothing listens on its port and nothing leaves the machine.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { dialog } = require('electron');

const model = 'gemma-orbit';
const parts = { 'Write the view notes': 'view', 'Write the data notes': 'data' };

function project(profile) {
  const folder = join(profile, 'goal-project');
  for (const name of Object.values(parts)) {
    mkdirSync(join(folder, 'src', name), { recursive: true });
    writeFileSync(join(folder, 'src', name, 'index.txt'), name + ' starts here\n');
  }
  const git = (...args) => execFileSync('git', ['-C', folder, '-c', 'user.name=Pagoda Test', '-c', 'user.email=test@orbit.invalid',
    '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-q', '-m', 'Start');
  return { folder, git };
}

const stream = events => new Response(events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('') + 'data: [DONE]\n\n',
  { headers: { 'content-type': 'text/event-stream' } });
const call = (name, args) => stream([{ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-' + name,
  function: { name, arguments: JSON.stringify(args) } }] } }] }]);

module.exports = async ({ win, run, click, until, profile, showcase = async () => undefined }) => {
  const { folder, git } = project(profile);
  const ownerHead = git('rev-parse', 'HEAD').trim();
  const goalBranches = () => git('branch', '--format=%(refname:short)', '--list', 'orbit/goal-*').trim().split(/\r?\n/).filter(Boolean);
  const requests = { models: 0, drafts: 0, turns: 0 };
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] });
  dialog.showMessageBox = async (...given) => { const { message, buttons } = given.at(-1); assert.equal(message, 'Trust this folder?'); return { response: buttons.indexOf('Trust and continue') }; };
  // The fixture controls the result of the real PC focus check without bypassing it.
  let focused = true;
  win.isFocused = () => focused;
  globalThis.fetch = async (url, init = {}) => {
    const address = String(url);
    assert.ok(address.startsWith('http://127.0.0.1:1234/v1/'), 'Unexpected request to ' + address);
    if (address.endsWith('/models')) {
      requests.models++;
      return Response.json({ data: [{ id: model }] });
    }
    const body = JSON.parse(init.body);
    assert.equal(body.model, model);
    if (body.stream === false) {
      requests.drafts++;
      const asked = body.messages.at(-1).content;
      assert.ok(asked.includes('src/view') && asked.includes('src/data') && !asked.includes('starts here'), 'Folder names only');
      return Response.json({ choices: [{ message: { content: JSON.stringify({ tasks: [
        { name: 'Write the view notes', folder: 'src/view' }, { name: 'Write the data notes', folder: 'src/data' }] }) } }] });
    }
    requests.turns++;
    const text = JSON.stringify(body.messages);
    const name = Object.keys(parts).find(part => text.includes('Your part: ' + part));
    assert.ok(name, 'Each turn names its task');
    const turns = body.messages.filter(message => message.role !== 'system').length;
    return turns === 1 ? call('write_file', { path: 'notes.txt', text: parts[name] + ' notes\n' })
      : call('finish', { summary: 'Wrote the ' + parts[name] + ' notes.' });
  };
  const fill = async (selector, text) => {
    await run(`(() => {
      const node = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(node, ${JSON.stringify(text)});
      node.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  };
  const press = label => run(`(() => {
    const button = [...document.querySelectorAll('button:enabled')].find(b => b.textContent.trim() === ${JSON.stringify(label)});
    if (!button) return false;
    button.click();
    return true;
  })()`);
  const has = label => `[...document.querySelectorAll('button:enabled')].some(b => b.textContent.trim() === ${JSON.stringify(label)})`;

  await until("[...document.querySelectorAll('.sidebar-row')].some(n => n.textContent === 'Task fleet')", 'Fleet navigation');
  await run("[...document.querySelectorAll('.sidebar-row')].find(n => n.textContent === 'Task fleet').click()");
  await until("!!document.querySelector('[data-fleet=plan]')", 'plan tab');
  await click('[data-fleet=plan]');
  await until("!!document.querySelector('#plan-goal')", 'goal');
  await fill('#plan-goal', 'Write short notes for each folder');
  await click('.fleet-plan .fleet-folder-row button');
  await until(has('Draft with a local model'), 'project chosen');
  await press('Draft with a local model');
  await until("document.querySelectorAll('.fleet-plan fieldset').length === 2", 'drafted tasks', 30_000);
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.fleet-plan fieldset input[spellcheck=false]'), i => i.value)"),
    ['src/view', 'src/data']);
  await press('Preview plan');
  await until("document.querySelectorAll('.fleet-plan h3').length === 1", 'two tasks in one parallel step');
  // The drafting model is already chosen, so the next step is the project check.
  assert.equal(await run("document.querySelector('.fleet-plan-local select')?.value"), model);
  await press('Check project');
  await until(has('Start plan'), 'checked project', 30_000);
  await showcase('goal-plan');
  assert.equal(requests.turns, 0, 'Checking the project does not start workers');
  const record = join(profile, 'fleet-manual-record.json');
  assert.equal(await run("document.querySelector('[data-manual-record-opt-in]').checked"), false);
  assert.equal(existsSync(record), false, 'A checked plan has not written a run record');
  await click('[data-manual-record-opt-in]');
  assert.equal(await press('Start plan'), true);

  const end = Date.now() + 90_000;
  let approved = 0;
  const remainingReviews = "document.querySelectorAll('.fleet-approval .primary:enabled').length";
  const progress = "document.querySelector('.fleet-plan > p[role=status]')?.textContent";
  while (!(await run(has('Combine into a goal branch')))) {
    assert.ok(Date.now() < end, 'The plan or its progress did not finish. Approved ' + approved + ' changes.');
    // Wait on the existing PC reviews. Before the second review, the whole wave is still open.
    if (approved < 2 && await run(remainingReviews + ' === ' + (2 - approved) + ' && ' + progress +
      ' === ' + JSON.stringify('Plan · ' + approved + ' of 2 tasks finished'))) {
      const queue = 'details[data-plan-reviews]';
      const queueButtons = "document.querySelectorAll('details[data-plan-reviews] button').length";
      if (approved === 0) {
        assert.equal(await run("document.querySelector('details[data-plan-reviews]').open"), false);
        await click(queue + ' summary');
        assert.equal(await run("document.querySelector('details[data-plan-reviews]').open"), true);
        assert.equal(await run(queueButtons), 2);
        const beforeFocus = requests.turns;
        const target = await run("document.querySelector('.fleet-approval[aria-label=\"Permission for Write the view notes\"]')?.id");
        assert.match(target ?? '', /^fleet-approval-/);
        await click(queue + ' button');
        assert.equal(await run("document.activeElement.id"), target, 'Jumping focuses the first plan task’s review');
        assert.equal(await run(remainingReviews), 2, 'Jumping does not approve either change');
        assert.equal(requests.turns, beforeFocus, 'Jumping does not start a turn');
      } else {
        assert.equal(await run(queueButtons), 1, 'Only the remaining review is in the queue');
      }
      // The card ignores a press without a pointer in its first half second.
      await new Promise(resolve => setTimeout(resolve, 600));
      if (await run("(() => { const yes = document.querySelector('.fleet-approval .primary:enabled'); yes?.click(); return Boolean(yes); })()")) approved++;
    }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  assert.equal(approved, 2, 'Each change waited for approval on this PC');

  // Reporting the PC window as unfocused must prevent candidate creation.
  focused = false;
  assert.equal(await press('Combine into a goal branch'), true);
  await until("document.querySelector('.fleet-combine [role=alert]')?.textContent === 'Combine this plan on the PC.'", 'unfocused combine refused');
  assert.deepEqual(goalBranches(), [], 'A refused Combine creates no goal branch');
  assert.equal(git('rev-parse', 'HEAD').trim(), ownerHead);

  focused = true;
  await until(has('Combine into a goal branch'), 'Combine ready after refusal');
  assert.equal(await press('Combine into a goal branch'), true);
  await until("!!document.querySelector('.fleet-combine-result code')", 'combined branch', 30_000);
  await showcase('goal-combine');
  const branch = await run("document.querySelector('.fleet-combine-result code').textContent");
  assert.match(branch, /^orbit\/goal-[0-9a-f]{8}$/);
  assert.deepEqual(goalBranches(), [branch], 'The focused click creates one candidate branch');
  assert.equal(git('show', branch + ':src/view/notes.txt'), 'view notes\n');
  assert.equal(git('show', branch + ':src/data/notes.txt'), 'data notes\n');
  assert.equal(git('rev-parse', '--abbrev-ref', 'HEAD').trim(), 'main', 'The checkout stays on its branch');
  assert.equal(git('rev-parse', 'HEAD').trim(), ownerHead, 'Combining never advances the owner branch');
  assert.equal(git('status', '--porcelain'), '', 'The working folder is untouched');
  assert.equal(requests.drafts, 1);
  assert.equal(requests.turns, 4);
  const openedRun = await run("window.orbit.fleetSnapshot().then(reply => reply.value.goalRun.id)");
  await click('[data-fleet=plan]');
  await until("!!document.querySelector('[data-manual-fleet-record] summary')", 'manual run record control');
  await click('[data-manual-fleet-record] summary');
  const status = 'document.querySelector("[data-manual-fleet-record] [role=status]")?.textContent';
  await until(status + " === 'The manual plan finished.'", 'actual completed manual run recorded');
  const storedRecord = JSON.parse(readFileSync(record, 'utf8'));
  assert.equal(storedRecord.run, openedRun);
  assert.equal(storedRecord.state, 'complete');
  assert.deepEqual(Object.keys(storedRecord).sort(), ['events', 'run', 'startedAt', 'state', 'total', 'updatedAt', 'version']);
  assert.equal(storedRecord.events.filter(event => event.status === 'done').length, 2);
  assert.equal(JSON.stringify(storedRecord).includes(folder), false);
  assert.equal(await press('Delete saved run record'), true);
  await until(status + " === 'No manual run record is saved on this PC.'", 'manual record deleted');
  assert.equal(existsSync(record), false);
  assert.equal(requests.turns, 4, 'Reading and deleting the manual record do not start workers');
  assert.equal(git('rev-parse', 'HEAD').trim(), ownerHead);
  console.log('Goal plan drafted, approved twice and combined into ' + branch + '.');
  return win.close();
};
