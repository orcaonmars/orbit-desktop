import * as en from './locales/en';
import { message as uiText } from './locale';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './visuals';

const marks = ['find', 'find-current'] as const;

/** The places in the messages under one element where the words stand, each within a single piece of text. Buttons beside a message don't count. */
function placesIn(root: Element, words: string) {
  return [...root.querySelectorAll('.markdown,.user-bubble,.plain-reply')].flatMap(element => wordsIn(element, words));
}
function wordsIn(element: Element, words: string) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT, node => node.parentElement!.closest('button,.visually-hidden') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT), found: Range[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent!.toLowerCase();
    // A letter whose small form is longer would move every place after it.
    if (text.length !== node.textContent!.length) continue;
    for (let at = text.indexOf(words); at >= 0; at = text.indexOf(words, at + words.length)) {
      const range = document.createRange();
      range.setStart(node, at); range.setEnd(node, at + words.length);
      found.push(range);
    }
  }
  return found;
}

/** Finds words in the open chat, newest message first. The words are marked without changing the page. */
export default function FindBar({ messages, reveal, close, focus }: {
  messages: readonly { id: string; text: string }[]; reveal: (id: string) => void; close: () => void; focus: number;
}) {
  const [query, setQuery] = useState('');
  const [chosen, choose] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const words = query.trim().toLowerCase();
  const matches = useMemo(() => words ? messages.filter(message => message.text.toLowerCase().includes(words)).map(message => message.id).reverse() : [], [messages, words]);
  const index = Math.max(0, matches.indexOf(chosen ?? '')), current = matches[index];
  const move = (step: 1 | -1) => { if (matches.length) choose(matches[(index + step + matches.length) % matches.length]); };
  useEffect(() => { input.current?.focus(); input.current?.select(); }, [focus]);
  const show = useRef(reveal);
  show.current = reveal;
  useEffect(() => { if (current) show.current(current); }, [current, words]);
  useEffect(() => {
    const clear = () => { for (const name of marks) CSS.highlights?.delete(name); };
    const log = document.querySelector('.messages');
    if (!words || !log || !CSS.highlights) return clear;
    let frame = 0, moved = false;
    const paint = () => {
      const row = current && log.querySelector('[data-message-id="' + CSS.escape(current) + '"]');
      CSS.highlights.set('find', new Highlight(...placesIn(log, words)));
      const here = row ? placesIn(row, words) : [];
      CSS.highlights.set('find-current', new Highlight(...here));
      // An older message, or one whose formatting is still loading, arrives a moment later.
      if (!row || moved) return;
      moved = true;
      (here[0]?.startContainer.parentElement ?? row).scrollIntoView({ block: 'center', behavior: 'instant' });
    };
    paint();
    const watch = new MutationObserver(() => { cancelAnimationFrame(frame); frame = requestAnimationFrame(paint); });
    watch.observe(log, { childList: true, subtree: true });
    return () => { watch.disconnect(); cancelAnimationFrame(frame); clear(); };
  }, [words, current]);
  return <div className="find-bar" role="search" aria-label={uiText(en.find_in_chat)} onKeyDown={event => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
  }}>
    <Icon name="search" size={16}/>
    <input id="find-words" ref={input} type="search" value={query} placeholder={uiText(en.find_in_chat)} aria-label={uiText(en.find_in_chat)} onChange={event => { setQuery(event.target.value); choose(undefined); }}
      onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); move(event.shiftKey ? -1 : 1); } }}/>
    <span className="find-count" role="status">{!words ? '' : matches.length ? uiText(en.find_count, index + 1, matches.length) : uiText(en.find_nothing)}</span>
    <button type="button" className="icon-plain find-up" aria-label={uiText(en.find_older)} title={uiText(en.find_older)} disabled={matches.length < 2} onClick={() => move(1)}><Icon name="down" size={16}/></button>
    <button type="button" className="icon-plain" aria-label={uiText(en.find_newer)} title={uiText(en.find_newer)} disabled={matches.length < 2} onClick={() => move(-1)}><Icon name="down" size={16}/></button>
    <button type="button" className="icon-plain" aria-label={uiText(en.find_close)} title={uiText(en.find_close)} onClick={close}><Icon name="close" size={16}/></button>
  </div>;
}
