import * as en from './locales/en';
import { chatTitle, message as uiText } from './locale';
import { useRef, useState } from 'react';
import { accentNames, projectColors, uploadAccept, type Attachment, type Project, type ProjectColor, type Thread } from '../shared';
import { AttachmentList, prepareUpload } from './uploads';
import { ErrorNote } from './error-note';
import { Icon } from './visuals';

export const projectNameError = 'Enter a project name to save.';

export const projectHint = "How should Orbit work in this project? For example: \"I’m writing my thesis on coral reefs. Keep answers short and cite sources.\"";

export function ProjectColors({ value, change }: { value: ProjectColor; change: (value: ProjectColor) => void }) {
  return <div className="accent-choices" role="group" aria-label={uiText(en.project_color)}>
    {projectColors.map(color => <button key={color} type="button" data-swatch={color}
      onClick={() => change(color)} aria-pressed={color === value}>
      <i aria-hidden="true"/>{color === 'stone' ? uiText(en.stone) : accentNames[color]}
    </button>)}
  </div>;
}

export function ProjectPage({ project, chats, update, openChat, openFile, deleteProject }: {
  project: Project; chats: Thread[]; update: (value: Project) => void;
  openChat: (id: string) => void; openFile: (file: Attachment) => void; deleteProject: () => void;
}) {
  const [name, setName] = useState(project.name);
  const [color, setColor] = useState(project.color);
  const [instructions, setInstructions] = useState(project.instructions);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const nameField = useRef<HTMLInputElement>(null);

  async function save() {
    if (!name.trim()) {
      setNameError(uiText(projectNameError));
      nameField.current?.focus();
      return;
    }
    setBusy(true); setError('');
    try {
      const result = await window.orbit.saveProject({ id: project.id, name, color, instructions });
      if (!result.ok) setError(result.error); else update(result.value);
    } finally { setBusy(false); }
  }
  async function add(files: File[]) {
    setBusy(true); setError('');
    try {
      for (const file of files) {
        const { bytes, image } = await prepareUpload(file);
        const result = await window.orbit.addProjectFile(project.id, file.name, bytes, image);
        if (!result.ok) { setError(result.error); break; }
        update(result.value);
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : uiText(en.label_orbit_could_not_read_the_project_file));
    } finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await window.orbit.removeProjectFile(project.id, id);
      if (result.ok) update(result.value); else setError(result.error);
    } finally { setBusy(false); }
  }
  return <section className="project-page">
    <div className="page-heading"><div><h1>{project.name}</h1><p>{uiText(en.chats_here_use_this_project_s_instructions_and_files)}</p></div></div>
    <form className="setting-card project-instructions" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>{uiText(en.name)}<input ref={nameField} value={name} aria-required="true" maxLength={100}
        aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? 'project-name-error' : undefined}
        onChange={event => { setName(event.target.value); if (event.target.value.trim()) setNameError(''); }}/></label>
      {nameError && <p id="project-name-error" className="error" role="alert">{nameError}</p>}
      <ProjectColors value={color} change={setColor}/>
      <label>{uiText(en.instructions)}<textarea value={instructions} placeholder={uiText(projectHint)}
        rows={2} maxLength={12000} onChange={event => setInstructions(event.target.value)}/></label>
      <div className="form-actions"><button className="secondary danger-text" type="button" disabled={busy} onClick={deleteProject}>{uiText(en.delete_project)}</button>
        <button className="primary" disabled={busy}>{uiText(en.save)}</button></div>
    </form>
    <section className="setting-card">
      <div className="project-section"><h2>{uiText(en.files)}</h2><button type="button" className="secondary" disabled={busy || project.files.length >= 20}
        onClick={() => input.current?.click()}><Icon name="plus" size={16}/>{uiText(en.add_files)}</button></div>
      <input type="file" ref={input} accept={uploadAccept} hidden multiple onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (files.length) void add(files);
      }}/>
      <AttachmentList rows={project.files.map(file => ({ key: file.id, name: file.name, file }))} remove={id => void remove(id)} open={openFile}/>
      {!project.files.length && !busy && <p className="muted">{uiText(en.no_files_yet_choose_add_files_to_give_this)}</p>}
      {busy && <p className="muted" role="status">{uiText(en.working_with_project_files)}</p>}
      {error && <ErrorNote error={error}/>}
    </section>
    <section className="setting-card">
      <div className="project-section"><h2>{uiText(en.chats)}</h2></div>
      {chats.map(chat => <button type="button" className="sidebar-row" key={chat.id} onClick={() => openChat(chat.id)}>{chatTitle(chat.title)}</button>)}
      {!chats.length && <p className="muted">{uiText(en.no_chats_in_this_project_yet_choose_move_to)}</p>}
    </section>
  </section>;
}
