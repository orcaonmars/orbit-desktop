import type { Connection, Orbit } from '../shared';

type CheckApi = Pick<Orbit, 'models' | 'probeLocal' | 'testConnection'>;
export type ConnectionCheck = { ok: true; models: string[] } | { ok: false; error: string; models?: string[] };

/**
 * Test what Settings will save. A typed model is always asked directly, as first-run setup does:
 * a server without a model list, or one whose list leaves out an alias it accepts, can still chat.
 */
export async function checkConnection(edit: Connection, key: string, api: CheckApi): Promise<ConnectionCheck> {
  const model = edit.model.trim();
  if (edit.kind === 'ollama') {
    // Settings only offers installed Ollama models, so the installed list must include the choice.
    const local = await api.probeLocal('ollama');
    if (!local.ok) return local;
    if (!local.value.length || (model && !local.value.includes(model))) return { ok: false, error: 'model not found', models: local.value };
    if (!model) return { ok: true, models: local.value };
    const answer = await api.testConnection(edit, key);
    return answer.ok ? { ok: true, models: local.value } : { ok: false, error: answer.error, models: local.value };
  }
  const listed = await api.models(edit, key);
  if (!model) return listed.ok ? { ok: true, models: listed.value } : listed;
  const models = listed.ok ? listed.value : undefined;
  const answer = await api.testConnection(edit, key);
  if (answer.ok) return { ok: true, models: models ?? [] };
  // When the server's own list says the model is missing, that explains the failure best.
  return { ok: false, error: models?.length && !models.includes(model) ? 'model not found' : answer.error, models };
}


export type ConnectionDraft = { edit: Connection; key: string };

/** Keep a result only while the form still shows the connection that was tested. */
export async function checkDraft(draft: ConnectionDraft, current: () => ConnectionDraft, api: CheckApi): Promise<ConnectionCheck | 'changed'> {
  const result = await checkConnection(draft.edit, draft.key, api);
  const now = current();
  return now.edit === draft.edit && now.key === draft.key ? result : 'changed';
}
