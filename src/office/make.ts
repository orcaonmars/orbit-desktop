import { makeBook } from './book';
import { makeSlides, type Look } from './slides';
import { readSpec, type OfficeKind } from './spec';

/** The file for what a model wrote between its tags. Throws a SpecError when it can't be read. */
export async function makeOffice(kind: OfficeKind, text: string, look: Look): Promise<Uint8Array> {
  const spec = readSpec(kind, text);
  return spec.kind === 'slides' ? makeSlides(spec.slides, look) : makeBook(spec.sheets, look);
}
