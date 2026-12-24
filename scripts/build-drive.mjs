import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

if (process.platform === 'win32') {
  const runtime = join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
  const references = ['UIAutomationClient', 'UIAutomationTypes', 'WindowsBase', 'System.Speech']
    .map(name => '/reference:' + join(runtime, 'WPF', name + '.dll'));
  function compile(output, extra = []) {
    execFileSync(join(runtime, 'csc.exe'), ['/nologo', '/target:exe', '/platform:x64', '/optimize+',
      '/out:' + output, '/reference:System.Drawing.dll', '/reference:System.Windows.Forms.dll',
      '/reference:System.Web.Extensions.dll', ...references, join('src', 'main', 'drive', 'Screen.cs'),
      join('src', 'main', 'drive', 'Hands.cs'), join('src', 'main', 'drive', 'Voice.cs'), join('src', 'main', 'drive', 'Gate.cs'),
      '/resource:' + join('src', 'main', 'drive', 'gate-words.json') + ',gate-words.json', ...extra],
    { windowsHide: true, stdio: 'inherit' });
  }
  const picker = join('src', 'main', 'quick-snip', 'Picker.cs');
  if (process.argv.includes('--test-snip')) {
    mkdirSync('.cache', { recursive: true });
    const fixture = join('.cache', 'snip-picker-test.exe');
    compile(fixture, ['/main:PickerFixture', picker, join('test', 'PickerFixture.cs')]);
    execFileSync(fixture, [], { windowsHide: true, stdio: 'inherit' });
  } else if (process.argv.includes('--test-screen')) {
    mkdirSync('.cache', { recursive: true });
    const fixture = join('.cache', 'drive-screen-test.exe');
    compile(fixture, ['/main:ScreenFixture', join('test', 'drive', 'ScreenFixture.cs'),
      '/resource:' + join('test', 'fixtures', 'drive-gate-names.json') + ',names.json', '/resource:' + join('test', 'fixtures', 'drive-gate-cases.json') + ',cases.json']);
    execFileSync(fixture, [], { windowsHide: true, stdio: 'inherit' });
  } else {
    compile(join('dist', 'main', 'OrbitDrive.exe'));
    compile(join('dist', 'main', 'OrbitSnip.exe'), ['/main:OrbitSnip', picker]);
  }
}
