// Redundant Hyperliquid L1 & Arbitrum One Transport Layer
// Automatic failover across Primary REST, Backup REST, and Persistent WebSocket `post` RPC.

export interface EndpointHealth {
  id: string;
  url: string;
  kind: 'HL_INFO' | 'HL_EXCHANGE' | 'HL_WS' | 'ARB_RPC';
  ok: boolean;
  latencyMs: number;
  failures: number;
  lastSuccessAt: number | null;
  lastError?: string;
}

const dedupeUrls = (urls: Array<string | undefined>): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of urls) {
    const clean = (u || '').trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
};

export const HL_INFO_ENDPOINTS = dedupeUrls([
  process.env.HYPERLIQUID_PRIMARY_INFO_URL,
  'https://api.hyperliquid.xyz/info',
  process.env.HYPERLIQUID_BACKUP_INFO_URL,
  'https://api-ui.hyperliquid.xyz/info',
]);

export const HL_EXCHANGE_ENDPOINTS = dedupeUrls([
  process.env.HYPERLIQUID_PRIMARY_EXCHANGE_URL,
  'https://api.hyperliquid.xyz/exchange',
  process.env.HYPERLIQUID_BACKUP_EXCHANGE_URL,
  'https://api-ui.hyperliquid.xyz/exchange',
]);

export const HL_WS_ENDPOINTS = dedupeUrls([
  process.env.HYPERLIQUID_PRIMARY_WS_URL,
  'wss://api.hyperliquid.xyz/ws',
  process.env.HYPERLIQUID_BACKUP_WS_URL,
]);

export const ARB_RPC_ENDPOINTS = dedupeUrls([
  process.env.ARBITRUM_PRIMARY_RPC_URL,
  'https://arb1.arbitrum.io/rpc',
  'https://arbitrum-one-rpc.publicnode.com',
  'https://1rpc.io/arb',
]);

type WsPostSender = (
  requestType: 'info' | 'action',
  payload: Record<string, any>
) => Promise<any>;

let registeredWsPostSender: WsPostSender | null = null;
let failoverCount = 0;
let lastFailoverReason: string | null = null;
let activeRouteLabel = 'REST_PRIMARY';

const healthRegistry = new Map<string, EndpointHealth>();

function recordHealth(
  id: string,
  url: string,
  kind: EndpointHealth['kind'],
  ok: boolean,
  latencyMs: number,
  error?: string
) {
  const prev = healthRegistry.get(id);
  healthRegistry.set(id, {
    id,
    url,
    kind,
    ok,
    latencyMs,
    failures: ok ? 0 : (prev?.failures || 0) + 1,
    lastSuccessAt: ok ? Date.now() : prev?.lastSuccessAt || null,
    lastError: ok ? undefined : error,
  });
}

export function registerWsPostSender(sender: WsPostSender | null) {
  registeredWsPostSender = sender;
}

export function recordWsHealth(url: string, ok: boolean, latencyMs: number, error?: string) {
  recordHealth(`ws:${url}`, url, 'HL_WS', ok, latencyMs, error);
}

async function fetchJsonWithTimeout(url: string, body: any, timeoutMs = 4500): Promise<{ status: number; ok: boolean; data: any }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    const trimmed = text.trim();
    if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
      throw new Error(`Endpoint ${url} devolvió HTML (HTTP ${res.status})`);
    }
    const data = trimmed ? JSON.parse(trimmed) : {};
    return { status: res.status, ok: res.ok, data };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Redundant Hyperliquid /info query:
 * Tries WS `post` (if available & fast) or cycles through HL_INFO_ENDPOINTS with automatic failover.
 */
export async function postHyperliquidInfo(body: Record<string, any>): Promise<any> {
  let lastError: Error | null = null;

  // Prefer REST primary -> WS post -> Backup REST for deterministic info snapshots
  const isLargeQuery = body?.type === 'metaAndAssetCtxs' || body?.type === 'meta';
  const timeoutMs = isLargeQuery ? 9500 : 4500;

  for (let i = 0; i < HL_INFO_ENDPOINTS.length; i++) {
    const url = HL_INFO_ENDPOINTS[i];
    const t0 = Date.now();
    try {
      const { ok, status, data } = await fetchJsonWithTimeout(url, body, timeoutMs);
      const latency = Date.now() - t0;
      if (!ok) {
        throw new Error(`HTTP ${status}: ${JSON.stringify(data)}`);
      }
      recordHealth(`info:${i}:${url}`, url, 'HL_INFO', true, latency);
      if (i > 0) {
        failoverCount++;
        lastFailoverReason = `Failover Info -> ${url}`;
        activeRouteLabel = `INFO_BACKUP_${i}`;
      } else {
        activeRouteLabel = 'INFO_PRIMARY';
      }
      return data;
    } catch (err: any) {
      recordHealth(`info:${i}:${url}`, url, 'HL_INFO', false, Date.now() - t0, err?.message);
      lastError = err;
    }
  }

  // Emergency failover to persistent Hyperliquid WebSocket RPC `method: "post"` (skip for heavy 70KB meta queries)
  if (registeredWsPostSender && !isLargeQuery) {
    const t0 = Date.now();
    try {
      const data = await registeredWsPostSender('info', body);
      failoverCount++;
      lastFailoverReason = 'Info failover vía WebSocket persistente';
      activeRouteLabel = 'WS_POST_INFO';
      recordWsHealth('ws://post-info', true, Date.now() - t0);
      return data;
    } catch (wsErr: any) {
      lastError = wsErr;
    }
  }

  throw lastError || new Error('Todos los endpoints /info de Hyperliquid fallaron.');
}

/**
 * Redundant Hyperliquid /exchange execution:
 * Sends the EXACT same signed payload (same nonce & cloid) across WS `post` and REST backup pool
 * so transient network drops never cause missed or duplicate orders.
 */
export async function postHyperliquidExchange(payload: Record<string, any>): Promise<{
  statusCode: number;
  data: any;
  routeUsed: string;
  latencyMs: number;
}> {
  let lastError: Error | null = null;

  // 1. Try persistent WebSocket `method: "post"` first when connected for lowest latency
  if (registeredWsPostSender) {
    const t0 = Date.now();
    try {
      const wsResp = await registeredWsPostSender('action', payload);
      const latencyMs = Date.now() - t0;
      activeRouteLabel = 'WS_PERSISTENT_EXCHANGE';
      recordWsHealth('ws://post-exchange', true, latencyMs);
      if (wsResp && wsResp.status === 'err') {
        return {
          statusCode: 400,
          data: wsResp,
          routeUsed: 'WS_PERSISTENT_EXCHANGE',
          latencyMs,
        };
      }
      return {
        statusCode: 200,
        data: wsResp,
        routeUsed: 'WS_PERSISTENT_EXCHANGE',
        latencyMs,
      };
    } catch (wsErr: any) {
      recordWsHealth('ws://post-exchange', false, Date.now() - t0, wsErr?.message);
      failoverCount++;
      lastFailoverReason = `WS Exchange fallback -> REST (${wsErr?.message || 'disconnect'})`;
      lastError = wsErr;
    }
  }

  // 2. Failover across Primary + Backup Hyperliquid REST Exchange endpoints
  for (let i = 0; i < HL_EXCHANGE_ENDPOINTS.length; i++) {
    const url = HL_EXCHANGE_ENDPOINTS[i];
    const t0 = Date.now();
    try {
      const { ok, status, data } = await fetchJsonWithTimeout(url, payload, 5000);
      const latencyMs = Date.now() - t0;

      // Exchange business rejection (4xx / status==='err') should NOT retry other nodes; only network/5xx fails over
      if (status >= 500 || status === 429) {
        throw new Error(`HTTP ${status} en ${url}`);
      }

      recordHealth(`exchange:${i}:${url}`, url, 'HL_EXCHANGE', true, latencyMs);
      if (i > 0) {
        failoverCount++;
        lastFailoverReason = `Exchange Failover -> Backup REST ${i}`;
      }
      activeRouteLabel = i === 0 ? 'REST_PRIMARY_EXCHANGE' : `REST_BACKUP_${i}_EXCHANGE`;

      return {
        statusCode: ok && data?.status !== 'err' ? 200 : ok ? 400 : status,
        data,
        routeUsed: activeRouteLabel,
        latencyMs,
      };
    } catch (err: any) {
      recordHealth(`exchange:${i}:${url}`, url, 'HL_EXCHANGE', false, Date.now() - t0, err?.message);
      lastError = err;
    }
  }

  throw lastError || new Error('Fallo total en pool redundante de Hyperliquid Exchange.');
}

/**
 * Redundant Arbitrum One JSON-RPC query across multiple independent nodes.
 */
export async function postArbitrumRpc(rpcBody: Record<string, any>): Promise<any> {
  let lastError: Error | null = null;
  for (let i = 0; i < ARB_RPC_ENDPOINTS.length; i++) {
    const url = ARB_RPC_ENDPOINTS[i];
    const t0 = Date.now();
    try {
      const { ok, status, data } = await fetchJsonWithTimeout(url, rpcBody, 4000);
      const latency = Date.now() - t0;
      if (!ok || data?.error) {
        throw new Error(data?.error?.message || `Arbitrum RPC HTTP ${status}`);
      }
      recordHealth(`arb:${i}:${url}`, url, 'ARB_RPC', true, latency);
      return data;
    } catch (err: any) {
      recordHealth(`arb:${i}:${url}`, url, 'ARB_RPC', false, Date.now() - t0, err?.message);
      lastError = err;
    }
  }
  throw lastError || new Error('Todos los endpoints RPC de Arbitrum One fallaron.');
}

export function getTransportRedundancyTelemetry() {
  return {
    activeRoute: activeRouteLabel,
    failoverCount,
    lastFailoverReason,
    infoEndpointsCount: HL_INFO_ENDPOINTS.length,
    exchangeEndpointsCount: HL_EXCHANGE_ENDPOINTS.length,
    wsEndpointsCount: HL_WS_ENDPOINTS.length,
    arbitrumRpcCount: ARB_RPC_ENDPOINTS.length,
    endpoints: Array.from(healthRegistry.values()),
  };
}
