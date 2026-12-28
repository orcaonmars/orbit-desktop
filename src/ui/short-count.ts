/** "45.2k", "200k" or "1.2M": three digits at most, and never a ".0". */
export function shortCount(count: number): string {
  const rounded = Math.round(count);
  if (rounded < 1000) return String(rounded);
  const thousands = rounded < 999_500, value = rounded / (thousands ? 1000 : 1_000_000);
  return String(value < 100 ? Math.round(value * 10) / 10 : Math.round(value)) + (thousands ? 'k' : 'M');
}

/** Roughly what the next request takes: the last count the model gave, or about four characters a token, and what is typed. */
export function nextRequest(used: number | undefined, messages: readonly { text: string; displayOnly?: boolean }[], draft: string): number {
  const rough = (text: string) => Math.ceil(text.length / 3.6);
  return (used ?? messages.reduce((sum, message) => sum + (message.displayOnly ? 0 : rough(message.text)), 0)) + rough(draft);
}
