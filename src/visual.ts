/** The tallest frame a visual gets, and how often it may ask for a new height. After that it scrolls. */
export const visualHeight = 720, visualSizes = 30;
/** Most text one interactive visual may have, in bytes. */
export const visualLimit = 256 * 1024;
/** The only code a visual can ask for. Each is a file inside Pagoda, never an address. */
export const visualLibraries = ['chart.js', 'three', 'katex'] as const;
export type VisualLibrary = typeof visualLibraries[number];
export interface Visual { title: string; html: string; libraries: VisualLibrary[] }

export const isVisualLibrary = (value: unknown): value is VisualLibrary => (visualLibraries as readonly unknown[]).includes(value);
const bytes = (text: string) => new TextEncoder().encode(text).length;

/** The libraries a fence such as "html visual chart.js" asks for, or nothing when it is ordinary code. */
export function visualFence(language: string, meta?: string | null): VisualLibrary[] | undefined {
  const [first, ...rest] = (meta ?? '').trim().toLowerCase().split(/[\s,]+/);
  return /^html$/i.test(language) && first === 'visual' ? [...new Set(rest.filter(isVisualLibrary))] : undefined;
}

/** The page's own title, for a visual that came as a code block. */
export function visualTitle(html: string): string | undefined {
  const title = /<title>([^<]{1,200})<\/title>/i.exec(html)?.[1].replace(/\s+/g, ' ').trim();
  return title ? title.slice(0, 80) : undefined;
}

/** Checks what a model sent to render_visualization. The reason is written for the model, so it can try again. */
export function readVisual(value: unknown): Visual | { problem: string } {
  const args = (value ?? {}) as Record<string, unknown>;
  const extra = Object.keys(args).find(key => !['title', 'html', 'libraries'].includes(key));
  if (extra) return { problem: 'Unknown argument ' + extra.slice(0, 40) + '. Send title, html and optional libraries.' };
  if (typeof args.title !== 'string' || !args.title.trim() || args.title.length > 80) return { problem: 'Send a title of 1 to 80 characters.' };
  if (typeof args.html !== 'string' || !args.html.trim()) return { problem: 'Send the visual as text in html.' };
  const size = bytes(args.html);
  if (size > visualLimit) return { problem: 'The html is ' + Math.ceil(size / 1024) + ' KiB. The limit is 256 KiB, so make the visual smaller.' };
  const libraries = args.libraries ?? [];
  if (!Array.isArray(libraries) || !libraries.every(isVisualLibrary)) return { problem: 'The libraries can only be ' + visualLibraries.join(', ') + '. Write anything else yourself.' };
  return { title: args.title.trim(), html: args.html, libraries: [...new Set(libraries)] };
}
export const visualTooLarge = (html: string) => bytes(html) > visualLimit;
