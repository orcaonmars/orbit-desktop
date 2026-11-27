import { builtInCommands, type SlashCommand } from '../composer';
import { Icon } from './visuals';

export interface ComposerOption { key: string; label: string; detail?: string; note?: string; icon: 'bolt' | 'file' | 'folder' }

export const composerMenuId = 'composer-menu';
export const optionId = (index: number) => 'composer-option-' + index;

export function ComposerMenu({ label, options, selected, empty, choose, hover }: {
  label: string; options: readonly ComposerOption[]; selected: number; empty: string;
  choose: (index: number) => void; hover: (index: number) => void;
}) {
  return <div className="composer-menu flyout" id={composerMenuId} role="listbox" aria-label={label}>
    <p className="composer-menu-heading" aria-hidden="true">{label}</p>
    {options.length ? options.map((option, index) => <div key={option.key} id={optionId(index)} role="option" aria-selected={index === selected}
      className={'composer-option' + (index === selected ? ' selected' : '')}
      onMouseDown={event => { event.preventDefault(); choose(index); }} onMouseMove={() => { if (index !== selected) hover(index); }}>
      <Icon name={option.icon} size={15}/>
      <span className="composer-option-label">{option.label}</span>
      {option.detail && <span className="composer-option-detail">{option.detail}</span>}
      {option.note && <span className="composer-option-note">{option.note}</span>}
    </div>) : <p className="composer-menu-empty">{empty}</p>}
    <p className="composer-menu-keys" aria-hidden="true"><kbd>Up</kbd> <kbd>Down</kbd> to move, <kbd>Enter</kbd> to choose, <kbd>Esc</kbd> to close</p>
  </div>;
}

const sourceNote: Record<SlashCommand['source'], string | undefined> = { 'built-in': undefined, workspace: 'Project', personal: 'Personal' };

export function commandOptions(commands: readonly SlashCommand[]): ComposerOption[] {
  return commands.map(command => ({ key: command.source + ':' + command.name, label: '/' + command.name,
    detail: command.description, note: sourceNote[command.source], icon: 'bolt' }));
}

export function pathOptions(paths: readonly { path: string; kind: string }[]): ComposerOption[] {
  return paths.map(item => {
    const local = item.path.replace(/\\/g, '/');
    const cut = local.lastIndexOf('/');
    return { key: local, label: local.slice(cut + 1) + (item.kind === 'folder' ? '/' : ''),
      detail: cut > 0 ? local.slice(0, cut) : undefined, icon: item.kind === 'folder' ? 'folder' : 'file' };
  });
}

export function helpText(custom: readonly SlashCommand[], inTask: boolean) {
  const lines = ['# What you can type', '', '## Commands', ''];
  for (const command of builtInCommands) if (inTask || !command.task) lines.push('/' + command.name + '  ' + command.description);
  if (custom.length) {
    lines.push('', '## Your commands', '');
    for (const command of custom) lines.push('/' + command.name + '  ' + command.description + (command.source === 'workspace' ? ' (project)' : ' (personal)'));
  }
  lines.push('', '## Mentions', '',
    inTask ? 'Type @ and a file or folder name to attach it from the task folder. Files are sent as text and folders as a list of their contents.'
      : 'In a Plan or Act task, type @ and a file or folder name to attach it from the task folder.',
    '', '## Making your own commands', '',
    'Save a Markdown file in .orbit/commands in a project, or in the commands folder inside Orbit\'s data folder. The file name is the command name.',
    'An optional first line "description: ..." sets the text shown in the menu. Write $ARGUMENTS where the words after the command should go.',
    '', '## Notes for Orbit', '',
    'Orbit reads ORBIT.md (or AGENTS.md) at the top of the task folder before each reply, plus a personal ORBIT.md in Orbit\'s data folder. Use /init to draft one.');
  return lines.join('\n');
}
