import { zipSync } from 'fflate';

/** exceljs writes the parts of a font in another order than the file format has them. */
const parts = ['b', 'i', 'strike', 'u', 'vertAlign', 'sz', 'color', 'name', 'family', 'charset', 'scheme'];
const ordered = (xml: string) => xml.replace(/<font>(.*?)<\/font>/g, (_, inside: string) => '<font>' + (inside.match(/<[^>]+>/g) ?? [])
  .sort((a, b) => parts.indexOf(/\w+/.exec(a)![0]) - parts.indexOf(/\w+/.exec(b)![0])).join('') + '</font>');

/** Stands in for the file writer inside exceljs, which needs streams that only Node has. The finished file lands on the target. */
export class ZipWriter {
  private readonly files: Record<string, Uint8Array> = {};
  private target?: { data?: Uint8Array };
  private readonly listeners: (() => void)[] = [];
  pipe(target: { data?: Uint8Array }): void { this.target = target; }
  append(data: string | Uint8Array, { name }: { name: string }): void {
    this.files[name] = typeof data === 'string' ? new TextEncoder().encode(name === 'xl/styles.xml' ? ordered(data) : data) : data;
  }
  on(event: string, listener: () => void): this { if (event === 'finish') this.listeners.push(listener); return this; }
  finalize(): void {
    this.target!.data = zipSync(this.files);
    for (const listener of this.listeners) listener();
  }
}
