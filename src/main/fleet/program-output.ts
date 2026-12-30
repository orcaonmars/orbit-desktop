import { programHandoffMarker } from './lead-program-handoff';

const textLimit = 20_000;
export const programText = (text: string) => text.slice(-textLimit);

/** Track complete report lines separately from the visible progress tail. Forget prose, not evidence of another report. */
export class ProgramHandoffOutput {
  #line = '';
  #nonblank = false;
  #last = '';
  #markers = 0;

  append(chunk: string) {
    let from = 0, end: number;
    while ((end = chunk.indexOf('\n', from)) !== -1) {
      this.#part(chunk.slice(from, end));
      if (this.#line.startsWith(programHandoffMarker)) this.#markers = Math.min(2, this.#markers + 1);
      if (this.#nonblank) this.#last = this.#completeLine();
      this.#line = '';
      this.#nonblank = false;
      from = end + 1;
    }
    this.#part(chunk.slice(from));
  }

  #part(part: string) {
    // Keep the real beginning of this line and an overflow sentinel, never a suffix that could look like a report.
    this.#line += part.slice(0, textLimit + 1 - this.#line.length);
    this.#nonblank ||= /\S/u.test(part);
  }

  #completeLine() { return this.#line.length > textLimit ? '' : this.#line.trimEnd(); }

  /** Only the last nonblank line, and only if there was exactly one report marker in the entire turn. */
  result(): string {
    if (this.#markers + Number(this.#line.startsWith(programHandoffMarker)) !== 1) return '';
    return this.#nonblank ? this.#completeLine() : this.#last;
  }
}
