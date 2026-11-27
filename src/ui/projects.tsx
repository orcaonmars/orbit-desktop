import { useRef, useState } from 'react';
import { accentNames, projectColors, uploadAccept, type Attachment, type Project, type ProjectColor, type Thread } from '../shared';
import { AttachmentList, prepareUpload } from './uploads';
import { Icon } from './visuals';

export const projectHint = "How should Orbit work in this project? For example: \"I'm writing my thesis on coral reefs. Keep answers short and cite sources.\"";

export function ProjectColors({ value, change }: { value: ProjectColor; change: (value: ProjectColor) => void }) {
  return <div className="accent-choices" role="group" aria-label="Project color">
    {projectColors.map(color => <button key={color} type="button" data-swatch={color}
      onClick={() => change(color)} aria-pressed={color === value}>
      <i aria-hidden="true"/>{color === 'stone' ? 'Stone' : accentNames[color]}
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
  const input = useRef<HTMLInputElement>(null);

  async function save() {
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
      setError(failure instanceof Error ? failure.message : 'Orbit could not read the project file.');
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
    <div className="page-heading"><div><h1>{project.name}</h1><p>Chats here use this project's instructions and files.</p></div></div>
    <form className="setting-card project-instructions" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>Name<input value={name} maxLength={100} onChange={event => setName(event.target.value)}/></label>
      <ProjectColors value={color} change={setColor}/>
      <label>Instructions<textarea value={instructions} placeholder={projectHint}
        rows={2} maxLength={12000} onChange={event => setInstructions(event.target.value)}/></label>
      <div className="form-actions"><button className="secondary danger-text" type="button" disabled={busy} onClick={deleteProject}>Delete project</button>
        <button className="primary" disabled={busy || !name.trim()}>Save</button></div>
    </form>
    <section className="setting-card">
      <div className="project-section"><h2>Files</h2><button type="button" className="secondary" disabled={busy || project.files.length >= 20}
        onClick={() => input.current?.click()}><Icon name="plus" size={16}/> Add files</button></div>
      <input type="file" ref={input} accept={uploadAccept} hidden multiple onChange={event => {
        const files = Array.from(event.currentTarget.files ?? []);
        event.currentTarget.value = '';
        if (files.length) void add(files);
      }}/>
      <AttachmentList rows={project.files.map(file => ({ key: file.id, name: file.name, file }))} remove={id => void remove(id)} open={openFile}/>
      {busy && <p className="muted" role="status">Working with project files</p>}
      {error && <p className="error" role="status">{error}</p>}
    </section>
    <section className="setting-card">
      <div className="project-section"><h2>Chats</h2></div>
      {chats.map(chat => <button type="button" className="sidebar-row" key={chat.id} onClick={() => openChat(chat.id)}>{chat.title}</button>)}
      {!chats.length && <p className="muted">No chats in this project.</p>}
    </section>
  </section>;
}
