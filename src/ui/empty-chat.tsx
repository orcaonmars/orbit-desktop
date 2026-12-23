import * as en from './locales/en';
import { interfaceLanguage, message as uiText } from './locale';
import { useEffect, useState } from 'react';
import { maxDraftPhotos, maxDraftUploads, type Persona } from '../shared';
import { greeting } from './horizon';
import { Icon, iconName } from './visuals';

export type RecentChat = { id: string; title: string; updated: number };

/** "Just now", "12 min ago", "3 h ago", "Yesterday", then the date. */
export function when(updated: number, now: number): string {
  const minutes = Math.max(0, Math.round((now - updated) / 60_000));
  if (minutes < 1) return uiText(en.label_just_now);
  if (minutes < 60) return uiText(en.label_0_min_ago, minutes);
  if (minutes < 24 * 60) return uiText(en.label_0_h_ago, Math.round(minutes / 60));
  if (minutes < 48 * 60) return uiText(en.label_yesterday);
  return new Date(updated).toLocaleDateString(interfaceLanguage(), { month: 'short', day: 'numeric' });
}

export function EmptyTask({ hasWorkspace, openFolder }: { hasWorkspace: boolean; openFolder: () => void }) {
  return <div className="welcome task-welcome">
    {hasWorkspace ? <>
      <h1>{uiText(en.what_should_orbit_do_in_this_folder)}</h1>
      <p>{uiText(en.describe_the_task_below_type_to_include_a_file)}</p>
    </> : <>
      <h1>{uiText(en.open_a_folder_to_start_a_task)}</h1>
      <p>{uiText(en.give_orbit_a_project_folder_so_it_can_help)}</p>
      <button className="primary" onClick={openFolder}><Icon name="folder" size={16}/>{uiText(en.open_folder)}</button>
    </>}
  </div>;
}

export function EmptyChat({ persona, name, projectName, setPrompt, attach, recent = [], openChat, phonePaired, openPhone }: {
  persona?: Persona; name?: string; projectName?: string; setPrompt: (text: string) => void; attach?: () => void;
  recent?: RecentChat[]; openChat?: (id: string) => void; phonePaired?: boolean; openPhone?: () => void;
}) {
  const [date, setDate] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setTimeout(() => setDate(new Date()), 60_000 - Date.now() % 60_000);
    return () => window.clearTimeout(timer);
  }, [date]);
  const starters = persona?.starters ?? [];
  return <div className="welcome empty-chat">
    <h1>{greeting(date, name)}</h1>
    {projectName && <p><strong>{projectName}</strong><br/>{uiText(en.chats_here_use_this_project_s_instructions_and_files)}</p>}
    {!projectName && <>
      {attach && <button type="button" className="drop-zone" onClick={attach}>
        <Icon name="image" size={18}/>
        <span><strong>{uiText(en.drop_screenshots_or_files_anywhere)}</strong>
          <span>{uiText(en.up_to_photos_in_batches_or_files, maxDraftPhotos, maxDraftUploads)}</span></span>
      </button>}
      {starters.length > 0 && <section className="empty-list" aria-label={uiText(en.label_0_prompts, persona?.name)}>
        <h2>{persona?.name}</h2>
        {starters.map(card => <button type="button" className="empty-row" key={card.title} onClick={() => setPrompt(card.prompt)}>
          <Icon name={iconName(card.icon)} size={16}/><span>{card.title}</span><small>{card.hint}</small>
        </button>)}
      </section>}
      {recent.length > 0 && openChat && <section className="empty-list" aria-label={uiText(en.recent_chats)}>
        <h2>{uiText(en.pick_up_where_you_left_off)}</h2>
        {recent.slice(0, 3).map(chat => <button type="button" className="empty-row" key={chat.id} onClick={() => openChat(chat.id)}>
          <Icon name="chat" size={16}/><span>{chat.title || uiText(en.untitled_chat)}</span><small>{when(chat.updated, date.getTime())}</small>
        </button>)}
      </section>}
      {openPhone && <button type="button" className="empty-row phone-link" onClick={openPhone}>
        <Icon name="phone" size={16}/>
        <span>{phonePaired ? uiText(en.your_phone_is_paired) : uiText(en.pair_your_phone)}</span>
        <small>{phonePaired ? uiText(en.chats_you_start_here_continue_there) : uiText(en.scan_a_code_with_orbit_for_android)}</small>
      </button>}
    </>}
  </div>;
}
