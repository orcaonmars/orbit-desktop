import * as en from './locales/en';
import { message as uiText, translatedCommandDescription } from './locale';
import { rich } from './text';
import { activeBuiltIns, type SlashCommand } from '../composer';
import { Icon } from './visuals';

export interface ComposerOption { key: string; label: string; detail?: string; note?: string; icon: 'bolt' | 'file' | 'folder' }

export const composerMenuId = 'composer-menu';
export const optionId = (index: number) => 'composer-option-' + index;

export function ComposerMenu({ label, options, selected, empty, problem, choose, hover }: {
  label: string; options: readonly ComposerOption[]; selected: number; empty: string;
  /** Why some entries may be missing, such as a skills folder Pagoda cannot read. The raw text stays in the tooltip. */
  problem?: { message: string; detail?: string };
  choose: (index: number) => void; hover: (index: number) => void;
}) {
  return <div className="composer-menu flyout" id={composerMenuId} role="listbox" tabIndex={0} aria-label={label}>
    <p className="composer-menu-heading" aria-hidden="true">{label}</p>
    {options.length ? options.map((option, index) => <div key={option.key} id={optionId(index)} role="option" aria-selected={index === selected}
      className={'composer-option' + (index === selected ? ' selected' : '')}
      onMouseDown={event => { event.preventDefault(); choose(index); }} onMouseMove={() => { if (index !== selected) hover(index); }}>
      <Icon name={option.icon} size={15}/>
      <span className="composer-option-label">{option.label}</span>
      {option.detail && <span className="composer-option-detail">{option.detail}</span>}
      {option.note && <span className="composer-option-note">{option.note}</span>}
    </div>) : <p className="composer-menu-empty">{empty}</p>}
    {problem && <p className="composer-menu-empty error" role="alert" title={problem.detail && problem.detail !== problem.message ? problem.detail : undefined}>{problem.message}</p>}
    <p className="composer-menu-keys" aria-hidden="true">{rich(en.menu_keys, <kbd>{uiText(en.up)}</kbd>, <kbd>{uiText(en.down)}</kbd>, <kbd>{uiText(en.enter)}</kbd>, <kbd>{uiText(en.esc)}</kbd>)}</p>
  </div>;
}

function commandDescription(command: SlashCommand) {
  return command.source === 'built-in' ? translatedCommandDescription(command.description) : command.description;
}

export function commandNote(command: SlashCommand) {
  if (command.source === 'built-in') return undefined;
  if (command.source === 'workspace') return uiText(command.skill ? en.command_workspace_skill : en.command_workspace);
  return uiText(command.skill ? en.command_personal_skill : en.personal);
}

export function commandOptions(commands: readonly SlashCommand[]): ComposerOption[] {
  return commands.map(command => ({ key: command.source + ':' + (command.skill ? 'skill:' : '') + command.name, label: '/' + command.name,
    detail: commandDescription(command), note: commandNote(command), icon: 'bolt' }));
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
  const lines = [uiText(en.command_help_top), '', uiText(en.command_help_top_commands), ''];
  for (const command of activeBuiltIns(custom)) if (inTask || !command.task) lines.push('/' + command.name + '  ' + commandDescription(command));
  const commands = custom.filter(command => !command.skill);
  const skills = custom.filter(command => command.skill);
  const tag = (command: SlashCommand) => uiText(command.source === 'workspace' ? en.command_workspace_tag : en.command_personal_tag).replace(/^\(/, ' (');
  if (commands.length) {
    lines.push('', uiText(en.command_help_own_commands), '');
    for (const command of commands) lines.push('/' + command.name + '  ' + command.description + tag(command));
  }
  lines.push('', uiText(en.command_help_own_skills), '');
  if (skills.length) for (const skill of skills) lines.push('/' + skill.name + '  ' + skill.description + tag(skill));
  else lines.push(uiText(en.command_help_no_skills));
  lines.push('', uiText(en.command_help_mentions), '',
    inTask ? uiText(en.command_help_task_mentions)
      : uiText(en.command_help_chat_mentions),
    '', uiText(en.command_help_custom), '',
    uiText(en.command_help_custom_path),
    uiText(en.command_help_custom_parameters),
    '', uiText(en.command_help_skills), '',
    uiText(en.command_help_skill_path),
    uiText(en.command_help_skill_details),
    '', uiText(en.command_help_notes), '',
    uiText(en.command_help_notes_path));
  return lines.join('\n');
}
