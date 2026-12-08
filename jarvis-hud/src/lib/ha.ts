export type HaState = {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
};

export async function fetchHaStates(): Promise<HaState[]> {
  const res = await fetch('/v1/ha/states', { credentials: 'same-origin' });
  if (!res.ok) {
    throw new Error(`fetchHaStates failed: ${res.status}`);
  }
  const body: unknown = await res.json();
  if (
    typeof body !== 'object' ||
    body === null ||
    !Array.isArray((body as { states?: unknown }).states)
  ) {
    throw new Error('fetchHaStates: invalid response, expected object with "states" array');
  }
  return (body as { states: HaState[] }).states;
}

export async function callHaService(
  entityId: string,
  service: string,
  data?: Record<string, unknown>,
): Promise<void> {
  const res = await fetch('/v1/ha/service', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ entity_id: entityId, service, data }),
  });
  if (!res.ok) {
    throw new Error(`callHaService failed: ${res.status}`);
  }
}
