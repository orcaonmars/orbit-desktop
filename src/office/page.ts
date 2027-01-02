import { asianFont, languageOf } from '../docgen/language';
import { officeFormats, type DocumentJob, type DocumentResult } from '../docgen/types';
import { makeOffice } from './make';
import { toBase64 } from './zip';

// Runs on a page of its own with no network, no Pagoda access and nothing on screen (src/main/document-maker.ts).
const job = JSON.parse(document.getElementById('job')!.textContent!) as DocumentJob;
const make = async (): Promise<DocumentResult> => ({ missing: 0, data: toBase64(await makeOffice(job.format === officeFormats.slides ? 'slides' : 'sheets', job.markdown,
  { title: job.title, font: 'Segoe UI', asianFont: asianFont[languageOf(job.markdown)], chart: job.words.chart })) });
addEventListener('load', () => { window.orbitDocument = make(); });
