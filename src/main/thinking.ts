export interface ReplyChunk {
  thinking: string;
  answer: string;
}

const tags = [['<think>', '</think>'], ['<thinking>', '</thinking>']] as const;

export class ThinkingSplitter {
  #phase: 'start' | 'thinking' | 'answer' = 'start';
  #pending = '';
  #closing = '';

  push(content = '', reasoning = ''): ReplyChunk {
    if (this.#phase === 'answer') return { thinking: reasoning, answer: content };
    this.#pending += content;
    if (this.#phase === 'start') {
      const match = tags.find(([open]) => this.#pending.startsWith(open));
      if (!match) {
        if (tags.some(([open]) => open.startsWith(this.#pending))) return { thinking: reasoning, answer: '' };
        this.#phase = 'answer';
        return { thinking: reasoning, answer: this.#take() };
      }
      this.#phase = 'thinking';
      this.#closing = match[1];
      this.#pending = this.#pending.slice(match[0].length);
    }

    const end = this.#pending.indexOf(this.#closing);
    if (end >= 0) {
      const value = this.#take();
      this.#phase = 'answer';
      return { thinking: reasoning + value.slice(0, end), answer: value.slice(end + this.#closing.length) };
    }
    let retain = Math.min(this.#pending.length, this.#closing.length - 1);
    while (retain > 0 && !this.#closing.startsWith(this.#pending.slice(-retain))) retain--;
    const emit = this.#pending.length - retain;
    const thinking = reasoning + this.#pending.slice(0, emit);
    this.#pending = this.#pending.slice(emit);
    return { thinking, answer: '' };
  }

  finish(): ReplyChunk {
    const value = this.#take();
    return this.#phase === 'thinking' ? { thinking: value, answer: '' } : { thinking: '', answer: value };
  }

  #take() {
    const value = this.#pending;
    this.#pending = '';
    return value;
  }
}
