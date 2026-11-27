import { whatsNewItems, whatsNewTitle } from '../whats-new';

export function WhatsNew({ carriedSettings, close }: { carriedSettings: boolean; close: () => void }) {
  return <div className="overlay whats-new-overlay">
    <section className="modal whats-new" role="dialog" aria-modal="true" aria-labelledby="whats-new-title">
      <h2 id="whats-new-title">{whatsNewTitle}</h2>
      {carriedSettings && <p className="whats-new-intro muted">Your chats and settings came with you.</p>}
      <ul className="scroll" tabIndex={0} aria-label="Changes in this version">
        {whatsNewItems.map(([title, body]) => <li key={title}><strong>{title}</strong><p>{body}</p></li>)}
      </ul>
      <button autoFocus type="button" className="primary" onClick={close}>Start chatting</button>
    </section>
  </div>;
}
