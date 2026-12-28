/** Image models and what they cost. Shared by the window, which shows the price, and the main process, which checks it. */
import type { Connection } from './shared';

export const pictureShapes = ['square', 'wide', 'tall'] as const;
export type PictureShape = typeof pictureShapes[number];

/** What a picture was asked for with. The words are in the message before it. */
export interface PictureJob { model: string; shape: PictureShape; detail: string }
/** One picture, with the price the owner saw for it. */
export interface PictureRequest extends PictureJob {
  prompt: string;
  connectionId: string;
  nanoUsd: number;
  /** The reply that Try again was chosen on. */
  replaces?: string;
}

export interface PictureModel {
  id: string;
  kind: 'openai' | 'google';
  /** Picture tokens for each detail setting: square, then wide or tall. */
  details: Record<string, readonly [square: number, long: number]>;
  /** Billionths of a USD per token. `text` is for words and thinking the model writes beside the picture. */
  input: number;
  text: number;
  picture: number;
}

const openai = (id: string, low: [number, number], medium: [number, number]): PictureModel =>
  ({ id, kind: 'openai', details: { low, medium, high: [1756, 1372] }, input: 5_000, text: 30_000, picture: 30_000 });
const google = (id: string, input: number, text: number, details: PictureModel['details']): PictureModel =>
  ({ id, kind: 'google', details, input, text, picture: 30_000 });

/** The rates and token counts their makers publish, read on 2026-12-23. */
export const pictureModels: readonly PictureModel[] = [
  openai('gpt-image-2.6-flare', [824, 664], [1449, 1132]),
  openai('gpt-image-2.6-sunburst', [824, 664], [1449, 1132]),
  openai('gpt-image-2.5-flare', [196, 158], [439, 343]),
  openai('gpt-image-2.5-sunburst', [196, 158], [439, 343]),
  google('gemini-nano-banana-3', 1_500, 7_500, { '1K': [1120, 1120], '2K': [1680, 1680] }),
  google('gemini-nano-banana-2.1', 1_500, 7_500, { '1K': [1120, 1120], '2K': [1680, 1680] }),
  google('gemini-3.1-flash-lite-image', 250, 1_500, { '1K': [1120, 1120] }),
];

export const maxPicturePrompt = 8_000;

/** Only the makers' own services with a saved key: a relay may bill differently or not know these models. */
export function offeredPictures(connection: Pick<Connection, 'kind' | 'keyMask'>) {
  return connection.keyMask ? pictureModels.filter(model => model.kind === connection.kind) : [];
}

/** About what one picture costs. Google may also charge a little for thinking, so this is not a quote. */
export function estimatePicture(prompt: string, job: PictureJob): number | undefined {
  const model = pictureModels.find(item => item.id === job.model);
  if (!model || !Object.hasOwn(model.details, job.detail) || !pictureShapes.includes(job.shape)) return;
  // About four Latin letters to a token, and one token for each letter of other scripts.
  let latin = 0, other = 0;
  for (const letter of prompt) if (letter.codePointAt(0)! < 0x250) latin++; else other++;
  const [square, long] = model.details[job.detail];
  return (Math.floor(latin / 4) + other + 1) * model.input + (job.shape === 'square' ? square : long) * model.picture;
}

/** To a tenth of a cent, and never rounded down. */
export const pictureDollars = (nanoUsd: number) => (Math.ceil(nanoUsd / 1_000_000) / 1000).toFixed(3);
