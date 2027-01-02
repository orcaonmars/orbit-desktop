/** Ollama's names for models that run on its own servers. Nothing sent to one stays on this PC, and Pagoda can't price it. */
export function isCloudModel(kind: unknown, model: string): boolean {
  return kind === 'ollama' && /[:-]cloud$/i.test(model.trim());
}
