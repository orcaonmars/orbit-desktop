
export type DocumentFormat = 'pdf' | 'docx';
/** Names for the pictures, in the owner's language. */
export interface DocumentWords { diagram: string; chart: string; formula: string }
export interface DocumentJob { format: DocumentFormat; title: string;
  /** Printed at the top, unless the document starts with its own title. Left out for a reply, which has none. */
  heading?: string;
  markdown: string; words: DocumentWords }
/** How many drawings are printed as their source, and the finished file if the page made it itself. */
export interface DocumentResult { missing: number; data?: string }
