// Reads one share through share_get_v1 (supabase/migrations/20261130000000_share_links.sql).

export const codePattern = /^[1-9A-HJ-NP-Za-km-z]{8}$/;
const goneStatuses = new Set(['expired', 'deleted', 'removed']);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Resolves to one of:
//   { status: 'ok', document, createdAt, expiresAt }
//   { status: 'expired' | 'deleted' | 'removed' | 'not_found' }
//   { status: 'unavailable' }  Supabase unreachable, erroring or answering oddly.
export async function getShare(code, config, fetchImpl = fetch) {
  if (!codePattern.test(code)) return { status: 'not_found' };
  let body;
  try {
    const response = await fetchImpl(`${config.supabaseURL}/rest/v1/rpc/share_get_v1`, {
      method: 'POST',
      headers: {
        apikey: config.supabasePublishableKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ request: { protocolVersion: 1, code } }),
      // Workers' fetch rejects redirect: 'error'. With 'manual', a redirect is a non-ok response, so it's a 503.
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return { status: 'unavailable' };
    body = await response.json();
  } catch {
    return { status: 'unavailable' };
  }
  if (!isObject(body) || body.protocolVersion !== 1) return { status: 'unavailable' };
  if (body.status === 'not_found' || goneStatuses.has(body.status)) return { status: body.status };
  if (body.status !== 'ok' || !isObject(body.document)) return { status: 'unavailable' };
  return {
    status: 'ok',
    document: body.document,
    createdAt: typeof body.createdAt === 'string' ? body.createdAt : undefined,
    expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : undefined,
  };
}
