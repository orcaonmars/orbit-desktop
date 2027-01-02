import * as en from './locales/en';
import { message as uiText } from './locale';
import { maxDraftPhotos, maxDraftUploads, type Persona, type Thread } from '../shared';
import { Icon, Mark, iconName } from './visuals';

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

/** What the empty chat is titled. A plan sign-in says "default", which names no model, so its connection is shown. */
export function modelTitle(model?: string, connection?: { name: string }): string | undefined {
  return model === 'default' ? connection?.name : model || undefined;
}

/** Ideas for someone who has just started. They leave once a few chats show that they are no longer needed.
 * A prompt that ends with a colon leaves the next line for the person's own words. */
const firstIdeas = [
  { title: en.starter_receipts, hint: en.starter_receipts_hint, prompt: en.starter_receipts_prompt, icon: 'image' },
  { title: en.starter_diagram, hint: en.starter_diagram_hint, prompt: en.starter_diagram_prompt, icon: 'canvas' },
  { title: en.starter_pdf, hint: en.starter_pdf_hint, prompt: en.starter_pdf_prompt, icon: 'file' },
  { title: en.starter_task, hint: en.starter_task_hint, prompt: en.starter_task_prompt, icon: 'folder' },
] as const;
/** A prompt that ends with a colon leaves the next line for the person's own words. */
const ideasUntil = 5;

/** Whether someone has sent a message in so few chats that ideas still help. */
export const isNew = (threads: readonly Pick<Thread, 'messages'>[]) =>
  threads.filter(thread => thread.messages.some(message => message.role === 'user')).length < ideasUntil;

export function EmptyChat({ model, persona, projectName, setPrompt, attach, phonePaired, openPhone, ideas }: {
  /** The model that answers here, or the connection's name when the model is left to the provider. */
  model?: string; persona?: Persona; projectName?: string; setPrompt: (text: string) => void; attach?: () => void;
  phonePaired?: boolean; openPhone?: () => void;
  /** Show Pagoda's own starters when no assistant is chosen. */
  ideas?: boolean;
}) {
  const starters = persona ? persona.starters : ideas ? firstIdeas.map(idea =>
    ({ title: uiText(idea.title), hint: uiText(idea.hint), prompt: uiText(idea.prompt).replace(/[:：]$/, '$&\n'), icon: idea.icon })) : [];
  const heading = persona?.name ?? uiText(en.starters_title);
  return <div className="welcome empty-chat">
    <Mark size={32}/>
    <h1>{model ? <bdi>{model}</bdi> : uiText(en.choose_a_model)}</h1>
    {projectName && <p><strong>{projectName}</strong><br/>{uiText(en.chats_here_use_this_project_s_instructions_and_files)}</p>}
    {!projectName && <>
      {attach && <button type="button" className="drop-zone" onClick={attach}>
        <Icon name="image" size={18}/>
        <span><strong>{uiText(en.drop_screenshots_or_files_anywhere)}</strong>
          <span>{uiText(en.up_to_photos_in_batches_or_files, maxDraftPhotos, maxDraftUploads)}</span></span>
      </button>}
      {starters.length > 0 && <section className="empty-list" aria-label={persona ? uiText(en.label_0_prompts, persona.name) : heading}>
        <h2>{heading}</h2>
        {starters.map(card => <button type="button" className="empty-row" key={card.title} onClick={() => setPrompt(card.prompt)}>
          <Icon name={iconName(card.icon)} size={16}/><span>{card.title}</span><small>{card.hint}</small>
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
