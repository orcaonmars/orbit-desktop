
export type TextFormat = 'pdf' | 'docx';
/** The tag a model writes for a deck or a workbook, with the file it becomes. */
export const officeFormats = { slides: 'pptx', sheets: 'xlsx' } as const;
export type DocumentFormat = TextFormat | 'pptx' | 'xlsx';
/** Names for the pictures, in the owner's language. */
export interface DocumentWords { diagram: string; chart: string; formula: string }
export interface DocumentJob { format: DocumentFormat; title: string;
  /** Printed at the top, unless the document starts with its own title. Left out for a reply, which has none. */
  heading?: string;
  /** Markdown, or for a deck or a workbook the JSON a model wrote. */
  markdown: string; words: DocumentWords }
/** How many drawings are printed as their source, and the finished file if the page made it itself. */
export interface DocumentResult { missing: number; data?: string }
