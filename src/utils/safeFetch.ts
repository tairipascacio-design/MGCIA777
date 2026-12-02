/**
 * Safe JSON response reader: prevents `Unexpected token '<', "<!doctype "... is not valid JSON`
 * when a proxy, CDN, or SPA fallback returns an HTML document instead of JSON.
 */
export async function safeReadJson<T = any>(res: Response, endpointLabel = 'API'): Promise<T> {
  const raw = await res.text();
  const trimmed = raw.trim();

  if (!trimmed) {
    if (!res.ok) {
      throw new Error(`${endpointLabel} devolvió HTTP ${res.status} sin cuerpo.`);
    }
    return {} as T;
  }

  if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
    throw new Error(
      `${endpointLabel} devolvió HTML (HTTP ${res.status}) en lugar de JSON. Verifica la ruta o abre la app en una pestaña directa.`
    );
  }

  try {
    return JSON.parse(trimmed) as T;
  } catch (err: any) {
    throw new Error(
      `${endpointLabel} devolvió JSON inválido (HTTP ${res.status}): ${err?.message || trimmed.slice(0, 80)}`
    );
  }
}

export async function safeFetchJson<T = any>(
  url: string,
  init?: RequestInit,
  endpointLabel?: string
): Promise<{ ok: boolean; status: number; data: T }> {
  const res = await fetch(url, init);
  const data = await safeReadJson<T>(res, endpointLabel || url);
  return { ok: res.ok, status: res.status, data };
}
