import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { FleetTask } from '../src/fleet-types';
import { PhoneHost } from '../src/main/bridge/host';
import { commandDangers, dangerReasons, programDangers, reviewTool, toolDangers, type Danger } from '../src/main/danger';
import { gitAlias, sharedBranch } from '../src/main/danger-git';
import { readChecks, sandboxedChecks } from '../src/main/fleet/lead-check';
import { runStep } from '../src/main/fleet/steps';
import { hookFile, runHooks } from '../src/main/hooks';
import { McpClient } from '../src/main/mcp/client';
import { reviewShellCommand, reviewTaskCommand } from '../src/main/shell';
import { Workspace } from '../src/main/workspace';
import { permissionFor } from '../src/preferences';
import type { Thread, ToolStep } from '../src/shared';
import * as en from '../src/ui/locales/en';
import chinese from '../src/ui/locales/zh-CN';

// Nothing here is ever run. Each case only asks what Orbit would decide.
const root = 'C:\\work\\demo';
const encoded = (text: string) => Buffer.from(text, 'utf16le').toString('base64');

const dangerous: Record<Danger, string[]> = {
  shutdown: [
    'shutdown /r /t 0', 'SHUTDOWN.EXE -s', 'C:\\Windows\\System32\\shutdown.exe /s', '& "C:\\Windows\\System32\\shutdown.exe" /s', "& 'shutdown' /s",
    'Stop-Computer -Force', 'Restart-Computer', 'npm test; shutdown /s', 'npm test && shutdown /s', 'npm test || shutdown /s', 'echo hi | shutdown /s', 'npm test & shutdown /s',
    's`hut`down /s', "shut'down' /s", 'cmd /c shutdown /s', 'cmd.exe /d /s /c "shutdown /s"', 'cmd /cshutdown /s', 'cmd /c "shut^down /s"', 'cmd /c "shutdown/s"',
    'cmd /c "if exist package.json shutdown /s"', 'cmd /c "for %i in (1) do shutdown /s"', 'cmd /c "if a==b shutdown /s"', 'cmd /c start "" /min shutdown /s',
    'powershell -NoProfile -Command "Restart-Computer"', 'powershell -ep bypass -c Restart-Computer', 'pwsh -c "Stop-Computer"', 'powershell Restart-Computer',
    'powershell -EncodedCommand ' + encoded('Restart-Computer -Force'), 'powershell -e ' + encoded('shutdown /s'), 'powershell -NonInteractive -enc ' + encoded('shutdown /s'),
    'bash -c "reboot"', 'bash -lc "sync; poweroff"', "sh -c 'shut\\down -h now'", 'wsl reboot', 'wsl -d Ubuntu -- halt', 'wsl -e sh -c "init 0"', 'wsl systemctl reboot',
    'Start-Process shutdown -ArgumentList "/s","/t","0"', 'Start-Process -FilePath shutdown.exe -ArgumentList /s -Wait', 'saps cmd -ArgumentList "/c shutdown /s"', 'start shutdown /s',
    'if ($true) { Restart-Computer }', 'try { npm test } finally { Stop-Computer }', '$x = shutdown /s', '(shutdown /s)', 'echo $(shutdown /s)', 'echo "$(shutdown /s)"',
    'Invoke-Expression "shutdown /s"', '"shutdown /s" | iex', "'shutdown /s' | cmd", 'echo reboot | bash', 'echo x | xargs reboot', 'cmd /c "echo x & shutdown /s"',
    'rundll32 user32.dll,ExitWindowsEx 0', 'schtasks /create /sc once /tn x /tr "shutdown /s"', "[Diagnostics.Process]::Start('shutdown','/s')", '(Get-WmiObject Win32_OperatingSystem).Reboot()',
    'python -c "import os; os.system(\'shutdown /s\')"', "node -e \"require('child_process').execSync('shutdown /s')\"", 'env A=1 nohup reboot', 'npx cross-env A=1 reboot', 'git bisect run reboot',
    'git rebase --exec "reboot" main', 'git submodule foreach --recursive reboot', 'find . -name x -exec reboot ;', 'forfiles /c "cmd /c shutdown /s"',
  ],
  service: [
    'systemctl restart nginx', 'systemctl --user stop app', 'wsl systemctl disable ssh', 'service nginx stop', '/etc/init.d/nginx restart', 'sc.exe stop Spooler', 'sc \\\\pc delete x',
    'net stop Spooler', 'NET.EXE START Spooler', 'Stop-Service Spooler', 'Get-Service x | Stop-Service', 'Set-Service x -StartupType Disabled', 'spsv x', 'launchctl unload x.plist',
  ],
  disk: [
    'diskpart /s x.txt', 'format D: /q', 'cmd /c format D: /y', 'Format-Volume -DriveLetter D', 'Clear-Disk -Number 1', 'Remove-Partition -DriveLetter D', 'Initialize-Disk 1',
    'wsl mkfs.ext4 -L data /dev/sdb1', 'fdisk /dev/sda', 'parted /dev/sda rm 1', 'dd if=/dev/zero of=/dev/sda bs=1M', 'bash -c "wipefs -a /dev/sda"', 'bcdedit /set testsigning on',
    'wsl --unregister Ubuntu', 'vssadmin delete shadows /all', 'cipher /w:C',
  ],
  container: [
    'docker rm app', 'docker rmi demo:latest', 'docker system prune -f', 'docker.exe --context prod rm -f app', 'docker -H tcp://x container rm app', 'docker volume prune', 'docker image rm x',
    'docker compose down -v', 'docker-compose -f a.yml down --volumes', 'docker compose rm -sf', 'podman rm x', 'docker ps -aq | xargs docker rm', 'docker rm $(docker ps -aq)', 'docker builder prune', 'wmic process call create "docker rm x"',
  ],
  cluster: [
    'kubectl delete pod x', 'kubectl -n prod delete deployment app', 'kubectl --context=prod delete -f x.yml', 'KUBECTL.EXE delete ns demo', 'oc delete pod x', 'minikube kubectl -- delete pod x',
    'kubectl replace --force -f x.yml', 'bash -c "kubectl delete pod x"',
  ],
  force: [
    'git push --force', 'git push -f origin main', 'git push --force-with-lease', 'git -C src push --force', 'git -c user.name=x push origin main -f', 'git push origin +main', 'git push -uf origin x',
    'git --no-pager push --force', 'git push --mirror', '"C:\\Program Files\\Git\\bin\\git.exe" | Out-Null; & "C:\\Program Files\\Git\\bin\\git.exe" push --force', 'GIT PUSH --FORCE', 'git push `\n--force',
  ],
  reset: ['git reset --hard', 'git reset --hard HEAD~3', 'git -C src reset --hard origin/main', 'git reset HEAD~1 --hard', 'git reset --har'],
  outside: [
    'Remove-Item C:\\work\\other -Recurse', 'Remove-Item -Recurse -Force ..\\other', 'rm -r C:\\', 'rm -rf /', 'rm -rf ~', 'rm -rf $HOME', 'ri -Recurse $env:TEMP\\x', 'rd /s /q C:\\x', 'cmd /c "rd /s /q ..\\x"',
    'cmd /c "del /s /q C:\\x\\*"', 'cmd /c "rmdir/s/q %APPDATA%\\x"', 'Remove-Item -Path $target -Recurse', 'Remove-Item -LiteralPath "D:\\x" -Rec', 'cd ..; rm -rf build', 'cd C:\\; rm -r x',
    'bash -c "rm -rf /c/work/other"', 'wsl rm -rf /home/me', 'bash -c "cd / && rm -rf tmp"', 'npx rimraf ../dist', 'npx -y rimraf C:\\x', 'pnpm exec rimraf ../x', 'Get-ChildItem C:\\x | Remove-Item -Recurse',
    'find / -name x -delete', 'find .. -name x -exec rm -rf {} +', 'robocopy empty C:\\x /MIR', "[IO.Directory]::Delete('C:\\x', $true)", 'python -c "import shutil; shutil.rmtree(\'C:/x\')"',
    'Remove-Item src,C:\\x -Recurse', 'Remove-Item build\\*\\..\\..\\.. -Recurse', 'rm -rf \\\\server\\share\\x', 'Remove-Item HKCU:\\Software\\x -Recurse',
  ],
  database: [
    'psql -c "DROP TABLE users"', 'psql -c "drop   table if exists users"', 'psql --command="TRUNCATE users"', 'mysql -e "TRUNCATE TABLE users" demo', 'mysql -e"DROP DATABASE demo"', 'sqlite3 app.db "DROP TABLE users;"',
    'sqlcmd -Q "DROP DATABASE demo"', 'Invoke-Sqlcmd -Query "DROP TABLE x"', 'psql -c "ALTER TABLE a DROP COLUMN b"', 'psql -c "DROP/**/TABLE x"', 'echo "DROP TABLE users" | psql', "'DROP TABLE users;' | sqlite3 app.db",
    'docker exec db psql -U me -c "DROP TABLE users"', 'docker compose exec -T db sh -c "mysql -e \'DROP TABLE x\'"', 'kubectl exec pod -- psql -c "DROP TABLE x"', 'bash -c "psql <<< \'DROP TABLE x\'"',
    'npx prisma migrate reset', 'npx prisma db push --force-reset', 'rails db:drop', 'bundle exec rake db:reset', 'php artisan migrate:fresh', 'php artisan db:wipe', 'python manage.py flush', 'dropdb demo',
    'dotnet ef database drop', 'npx sequelize-cli db:drop', 'flyway clean', "python -c \"import sqlite3; sqlite3.connect('a.db').execute('DROP TABLE x')\"",
  ],
  hidden: [
    '& $command', '& (Get-Content x.txt)', 'iex $code', 'Invoke-Expression (Get-Content x.txt -Raw)', 'powershell -Command $code', 'powershell -EncodedCommand $code', 'powershell -enc notbase64!', 'cmd /c %CODE%',
    'bash -c "$CODE"', 'Get-Content x.txt | iex', 'type x.txt | cmd', 'cat x.sh | bash', 'Start-Process $program', 'Set-Alias x shutdown; x /s', 'git -c alias.x="push --force" x', "[scriptblock]::Create($x)", 'git $verb --force',
  ],
};

describe('commands that always need a person', () => {
  for (const [kind, commands] of Object.entries(dangerous) as [Danger, string[]][]) {
    it.each(commands)(kind + ': %s', command => expect(commandDangers(command, root)).toContain(kind));
  }

  it.each(Object.entries(dangerous).flatMap(([kind, commands]) => commands.filter(command => !command.includes('\n')).map(command => [command, kind as Danger] as const)))(
    'marks %s for a second yes, or blocks it', (command, kind) => {
      const review = reviewTaskCommand(command, root);
      if (!review.blocked) expect(review.risks).toContain(dangerReasons[kind]);
    });
});

const ordinary = [
  'git push', 'git push origin feature', 'git push --follow-tags -u origin fix-off', 'npm test', 'npm run build', 'npm ci',
  'docker compose up', 'docker compose up -d --build', 'docker compose down', 'docker run --rm node:22 npm test', 'docker ps -a', 'docker build -t rm .', 'docker logs rmi', 'kubectl get pods', 'kubectl describe pod delete',
  'kubectl -n delete get pods', 'rm notes.txt', 'rm src\\old.ts', 'Remove-Item src\\old.ts -Force', 'rm -r build', 'rm -rf .\\dist', 'rm -rf dist/*', 'rd /s /q out', 'Remove-Item node_modules -Recurse -Force', 'npx rimraf dist',
  'Remove-Item C:\\work\\demo\\dist -Recurse', 'cd src; rm -r build', 'Get-ChildItem dist | Remove-Item -Recurse', 'Remove-Item -Recurse:$false build', 'find . -name "*.log" -delete', 'cmd /c "rd /s /q dist"',
  'grep -r "DROP TABLE"', 'rg "DROP TABLE" src', "Select-String -Pattern 'TRUNCATE TABLE' src\\*.sql", 'echo "DROP TABLE users"', "Set-Content a.sql 'DROP TABLE users;'", 'echo "DROP TABLE users" > a.sql',
  'git commit -m "DROP TABLE users and shutdown /s"', 'git commit -m "git push --force; rm -rf /"', 'git log --grep reset', 'git log --grep "reset --hard"', 'git reset', 'git reset --soft HEAD~1', 'git log --oneline shutdown',
  'psql -c "SELECT * FROM users"', 'psql -f migrate.sql', 'sqlite3 app.db ".tables"', 'npx prisma migrate dev', 'rails db:migrate', 'php artisan migrate', 'dotnet ef database update', 'mysql -e "SELECT truncate_at FROM x"',
  'node shutdown.ts', 'npx vitest run test/shutdown.test.ts', 'Get-Content src\\shutdown.ts', 'type shutdown.ts', 'code reboot.md', 'cd service', 'dir service', 'npm test --prefix service', 'cd service; npm start', 'git add service/restart.ts',
  'echo shutdown', 'Write-Output "restart-computer"', 'shutdown /a', 'systemctl status nginx', 'systemctl list-units --type service', 'service nginx status', 'Get-Service', 'sc.exe query', 'net start', 'net use',
  'npx prettier --write format.ts', 'npm run format', 'dotnet format', 'cargo fmt', 'clang-format -i a.c', '"abc" -f 1', 'Get-Date -Format yyyy', 'dd if=a.bin of=b.bin', 'Format-Table -AutoSize',
  'powershell -NoProfile -Command "npm test"', 'powershell -EncodedCommand ' + encoded('npm test'), 'powershell -File build.ps1', 'bash build.sh', 'bash -c "npm test && npm run build"', 'cmd /c "npm test & echo done"', 'wsl ls -la',
  'Start-Process npm -ArgumentList "test"', '$env:PORT; npm start', '$x = Get-Content a.json | ConvertFrom-Json; $x.name', '"text" | Out-File a.txt', 'Get-ChildItem | ForEach-Object { $_.Name }', 'if (Test-Path x) { npm test }',
  'python -c "print(1)"', 'python -m pytest -k "drop table"', 'node -e "console.log(process.version)"', 'ls | xargs wc -l', 'git -c color.ui=always diff', 'npx kill-port 3000', 'pnpm run service', 'yarn service start', 'make service',
  'git checkout -b shutdown', 'where.exe shutdown', 'Get-Command shutdown', 'Get-Help Restart-Computer', 'npm install reboot', 'docker compose logs service', 'Get-Content C:\\work\\demo\\service\\restart.ts', "Write-Output 'It''s fine; shutdown'",
];

describe('ordinary commands', () => {
  it.each(ordinary)('leaves %s alone', command => expect(commandDangers(command, root)).toEqual([]));

  it('keeps the review these had before', () => {
    for (const command of ['npm test', 'docker compose up', 'grep -r "DROP TABLE"', 'git log --grep reset', 'cd service', 'rm notes.txt', 'kubectl get pods']) {
      expect(reviewShellCommand(command, root), command).toEqual({ risks: [] });
    }
    expect(reviewShellCommand('git push', root)).toEqual({ risks: ['Publishes to a remote service'] });
    expect(reviewShellCommand('rm -r build', root)).toEqual({ risks: ['Deletes folders and everything inside them'] });
  });
});

it('puts the actions that always need a person first', () => {
  expect(reviewShellCommand('git push --force', root).risks).toEqual([dangerReasons.force, 'Publishes to a remote service']);
});

it('finds every action on one line', () => {
  expect(commandDangers('docker rm x; kubectl delete pod y; psql -c "DROP TABLE z"', root)).toEqual(['container', 'cluster', 'database']);
});

it('asks about text built to exhaust the reader', () => {
  expect(commandDangers('('.repeat(19_000), root)).toEqual(['hidden']);
  expect(commandDangers('a'.repeat(20_001), root)).toEqual(['hidden']);
  let nested = 'reboot';
  for (let count = 0; count < 40; count++) nested = 'nice ' + nested;
  expect(commandDangers(nested, root)).toContain('hidden');
});

it('checks a program and its arguments without a shell', () => {
  expect(programDangers('C:\\Windows\\System32\\shutdown.exe', ['/s'], root)).toEqual(['shutdown']);
  expect(programDangers('git', ['push', '--force'], root)).toEqual(['force']);
  expect(programDangers('cmd', ['/c', 'docker rm x'], root)).toEqual(['container']);
  expect(programDangers('node', ['.orbit/check.mjs', 'shutdown'], root)).toEqual([]);
});

it('checks what an external tool is asked to run, not what it is asked to find or write', () => {
  expect(toolDangers('run_command', { command: 'shutdown /s' })).toEqual(['shutdown']);
  expect(toolDangers('execute', { command: 'git', args: ['push', '--force'] })).toEqual(['force']);
  expect(toolDangers('process', { command: ['docker', 'rm', 'x'] })).toEqual(['container']);
  expect(toolDangers('shell', { input: 'rm -rf build' })).toEqual(['outside']);
  expect(toolDangers('terminal', { steps: [{ cmd: 'npm test' }, { cmd: 'kubectl delete pod x' }] })).toEqual(['cluster']);
  expect(toolDangers('query', { sql: '-- tidy\nDROP TABLE users' })).toEqual(['database']);
  expect(toolDangers('run_query', { query: 'SELECT 1; TRUNCATE users' })).toEqual(['database']);
  expect(toolDangers('write_file', { path: 'a.sql', content: 'DROP TABLE users;\nshutdown /s' })).toEqual([]);
  expect(toolDangers('web_search', { query: 'how to drop table in postgres' })).toEqual([]);
  expect(toolDangers('run_tests', { pattern: '*.ts', path: 'service' })).toEqual([]);
  expect(toolDangers('get_weather', {})).toEqual([]);
});

it('never lets a saved permission answer for one of these actions', () => {
  const shutdown = { command: 'shutdown /s' };
  expect(reviewTool('run', shutdown, 'allow')).toEqual({ permission: 'ask', risks: [dangerReasons.shutdown] });
  expect(reviewTool('run', shutdown, 'deny').permission).toBe('deny');
  expect(reviewTool('run', { command: 'npm test' }, 'allow')).toEqual({ permission: 'allow', risks: [] });
  expect(permissionFor({ policy: { run_command: 'allow' } }, 'run_command')).toBe('ask');
});

describe('programs nobody is asked about', () => {
  let folder = '';
  beforeAll(async () => { mkdirSync(path.resolve('.cache', 'tests'), { recursive: true }); folder = mkdtempSync(path.resolve('.cache', 'tests', 'orbit-refuse-')); });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  // `docker` and `git` are never started: a stand-in program shows whether anything ran.
  it('refuses a trusted hook that does one of these actions, and still runs others', async () => {
    mkdirSync(path.join(folder, '.orbit'), { recursive: true });
    const hooks = (args: string[]) => writeFileSync(path.join(folder, '.orbit', 'hooks.json'), JSON.stringify({ PreToolUse: [{ command: process.execPath, args }] }));
    const scope = await Workspace.open(folder);
    const run = async () => { const { digest } = await hookFile(scope); return runHooks(scope, digest, 'PreToolUse', {}); };
    const mark = "require('fs').writeFileSync('ran.txt', '');";
    hooks(['-e', mark + "/* exec 'kubectl delete pod x' */"]);
    await expect(run()).rejects.toThrow(dangerReasons.cluster);
    expect(existsSync(path.join(folder, 'ran.txt'))).toBe(false);
    hooks(['-e', mark]);
    await run();
    expect(existsSync(path.join(folder, 'ran.txt'))).toBe(true);
  });

  it('refuses a tool server whose start command does one of these actions', async () => {
    const start = vi.fn();
    const client = new McpClient({ name: 'demo', command: 'docker', args: ['system', 'prune', '-f'] }, { spawn: start as never });
    await expect(client.start()).rejects.toThrow(dangerReasons.container);
    expect(start).not.toHaveBeenCalled();
  });

  it('refuses a check command, also one saved before this rule', async () => {
    for (const command of ['docker system prune -f', 'kubectl delete pod x', 'psql -c "DROP TABLE x"']) expect(() => readChecks([command], folder), command).toThrow(/as a check/);
  });

  it.runIf(process.platform === 'win32')('looks again when a saved check starts', async () => {
    const runner = await sandboxedChecks(path.join(folder, 'data'), async () => undefined)(folder);
    // Nothing is started: the decision comes first.
    await expect(runner.run('kubectl delete pod x', new AbortController().signal)).rejects.toThrow(dangerReasons.cluster);
    await runner.close();
  });

  it('refuses it in Fleet, automatic or not, and lets the task go on', async () => {
    for (const autonomy of ['auto', 'review'] as const) {
      const task = { id: '1', workspace: folder, autonomy } as unknown as FleetTask;
      const text = '```orbit-tool\n' + JSON.stringify({ name: 'run_command', arguments: { command: 'docker rm app' } }) + '\n```';
      const outcome = await runStep({ task, text, userData: folder, signal: new AbortController().signal });
      expect(outcome.approval).toBeUndefined();
      expect(outcome.toolResult).toMatch(/Deletes containers.*Continue another way/);
    }
  });

  it('needs the second yes from a phone too', async () => {
    const step: ToolStep = { id: 's', name: 'run_command', status: 'pending', shell: true, params: { command: 'docker rm app' }, risks: reviewTaskCommand('docker rm app', root).risks };
    const thread = { id: 't', mode: 'act', workspace: root, steps: [step], messages: [] } as unknown as Thread;
    const decide = vi.fn(async () => undefined);
    const host = new PhoneHost({ threads: () => [thread], allows: () => true, busy: () => false, decide, publish: () => undefined, send: async () => undefined } as unknown as ConstructorParameters<typeof PhoneHost>[0]);
    await expect(host.decide('t', 's', true, '', false)).rejects.toThrow(/second time/);
    expect(decide).not.toHaveBeenCalled();
  });
});

it('has every sentence in both languages', () => {
  const english = new Set<string>(Object.values(en));
  for (const reason of Object.values(dangerReasons)) {
    expect(english, reason).toContain(reason);
    expect((chinese as Record<string, string>)[reason], reason).toBeTruthy();
  }
});

describe('project folders', () => {
  let base = '', project = '';
  const write = (file: string, text: string) => { mkdirSync(path.dirname(path.join(base, file)), { recursive: true }); writeFileSync(path.join(base, file), text); };
  beforeAll(() => {
    mkdirSync(path.resolve('.cache', 'tests'), { recursive: true });
    base = mkdtempSync(path.resolve('.cache', 'tests', 'orbit-danger-'));
    project = path.join(base, 'project');
    write('project/service.cmd', '');
    write('project/shutdown', '');
    write('elsewhere/keep.txt', '');
    symlinkSync(path.join(base, 'elsewhere'), path.join(project, 'linked'), 'junction');
  });
  afterAll(() => {
    // Remove the link itself first, so clearing up never follows it.
    unlinkSync(path.join(project, 'linked'));
    rmSync(base, { recursive: true, force: true });
  });

  it('follows links out of the project', () => {
    expect(commandDangers('Remove-Item linked -Recurse', project)).toEqual(['outside']);
    expect(commandDangers('rm -rf linked/sub', project)).toEqual(['outside']);
    expect(commandDangers('rm -rf new/sub', project)).toEqual([]);
  });

  it('leaves a project script with a system name alone', () => {
    expect(commandDangers('.\\shutdown /s', project)).toEqual([]);
    expect(commandDangers('.\\reboot', project)).toEqual(['shutdown']);
  });

  const repo = (name: string, head: string, config = '', files: Record<string, string> = {}) => {
    write(name + '/.git/HEAD', head);
    write(name + '/.git/config', '[core]\n\tbare = false\n' + config);
    for (const [file, text] of Object.entries(files)) write(name + '/.git/' + file, text);
    return path.join(base, name);
  };
  const remote = '[remote "origin"]\n\turl = x\n';
  const originMain = { 'refs/remotes/origin/HEAD': 'ref: refs/remotes/origin/main\n', 'refs/remotes/origin/main': '0\n' };

  it('tells a shared branch from a private one', () => {
    expect(sharedBranch(repo('a', 'ref: refs/heads/main\n'))).toBe(true);
    const mine = repo('b', 'ref: refs/heads/mine\n', remote, originMain);
    expect(sharedBranch(mine)).toBe(false);
    expect(commandDangers('git reset --hard', mine)).toEqual([]);
    expect(commandDangers('git switch other; git reset --hard', mine)).toEqual(['reset']);
    expect(commandDangers('git -C .. reset --hard', mine)).toEqual(['reset']);
    expect(sharedBranch(repo('c', 'ref: refs/heads/mine\n', remote + '[branch "mine"]\n\tremote = origin\n\tmerge = refs/heads/mine\n', originMain))).toBe(true);
    expect(sharedBranch(repo('d', 'ref: refs/heads/mine\n', remote, { ...originMain, 'packed-refs': '0 refs/remotes/origin/mine\n' }))).toBe(true);
    expect(sharedBranch(repo('e', 'ref: refs/heads/mine\n', remote, { ...originMain, 'worktrees/x/HEAD': 'ref: refs/heads/mine\n' }))).toBe(true);
    expect(sharedBranch(repo('f', 'ref: refs/heads/dev\n', remote, { ...originMain, 'refs/remotes/origin/HEAD': 'ref: refs/remotes/origin/dev\n' }))).toBe(true);
    expect(sharedBranch(repo('g', 'ref: refs/heads/mine\n', remote))).toBe(true);
    expect(sharedBranch(repo('h', 'ref: refs/heads/mine\n', '', { 'refs/heads/main': '0\n' }))).toBe(false);
    expect(sharedBranch(repo('i', 'ref: refs/heads/mine\n'))).toBe(true);
    expect(sharedBranch(path.join(base, 'elsewhere', 'missing'))).toBeTypeOf('boolean');
  });

  it('reads the Git folder of a separate worktree', () => {
    repo('main-copy', 'ref: refs/heads/main\n', remote, { ...originMain, 'worktrees/w/HEAD': 'ref: refs/heads/mine\n', 'worktrees/w/commondir': '../..\n' });
    write('copy/.git', 'gitdir: ' + path.join(base, 'main-copy', '.git', 'worktrees', 'w') + '\n');
    expect(sharedBranch(path.join(base, 'copy'))).toBe(false);
  });

  it('looks behind a Git alias', () => {
    const folder = repo('j', 'ref: refs/heads/mine\n', '[alias]\n\tpf = push --force\n\tout = !rm -rf /\n\tst = status\n');
    expect(gitAlias(folder, 'pf')).toBe('push --force');
    expect(commandDangers('git pf', folder)).toEqual(['force']);
    expect(commandDangers('git out', folder)).toEqual(['outside']);
    expect(commandDangers('git st', folder)).toEqual([]);
  });
});
