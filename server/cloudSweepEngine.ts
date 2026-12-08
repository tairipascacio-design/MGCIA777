import WebSocket, { WebSocketServer } from 'ws';
import type { Server as HttpServer } from 'http';
import type { Response as ExpressResponse } from 'express';
import { encode } from '@msgpack/msgpack';
import { keccak256, parseSignature, concatBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  ARES_RISK_CONFIG,
  type Candle,
  type VolatilityRegimeResult,
  type BtcLeaderSweepTrigger,
  type GlobalMarketCandidate,
  type GlobalCandidateEvalResult,
  buildDeterministicCloid,
  clampSignalTtlMs,
  computePositionSizing,
  detectVolatilityRegime,
  evaluateBtcLeaderToHighBetaTrigger,
  evaluateDirectionalOracle,
  evaluateGlobalFiveEngineCandidate,
  evaluateLiquidityAndSpreadGuard,
  roundAdaptivePrice,
} from '../src/config/aresRiskConfig.ts';
import {
  HL_WS_ENDPOINTS,
  getTransportRedundancyTelemetry,
  postHyperliquidExchange,
  postHyperliquidInfo,
  recordWsHealth,
  registerWsPostSender,
} from './hyperliquidTransport.ts';
import {
  ENGINE_STARTED_AT,
  loadPersistedMemory,
  savePersistedMemory,
} from './tacticalMemory.ts';

interface BookSnapshot {
  bestBid: number;
  bestAsk: number;
  bidDepthUsd: number;
  askDepthUsd: number;
  bids: Array<{ price: number; amount: number; total: number }>;
  asks: Array<{ price: number; amount: number; total: number }>;
  imbalance: number;
  updatedAt: number;
}

interface CloudArmedSession {
  armed: boolean;
  userAddress: string | null;
  agentAddress: string | null;
  // Kept strictly in volatile server RAM, never persisted to disk or exposed in HTTP responses
  agentPrivateKey: `0x${string}` | null;
  ttlMs: number;
  makerPostOnly: boolean;
  targetCoins: string[];
  armedAt: number | null;
}

interface CloudExecutionEvent {
  id: string;
  timestamp: number;
  symbol: string;
  side: 'LONG' | 'SHORT';
  cloid: string;
  mode: 'POST_ONLY_MAKER' | 'IOC_REDUCE_ONLY';
  price: number;
  marginUsdc: number;
  leverage: number;
  routeUsed: string;
  status: 'RESTING_MAKER' | 'FILLED' | 'REJECTED' | 'EXPIRED_TTL';
  message: string;
}

function floatToWire(x: number): string {
  const rounded = x.toFixed(8);
  let trimmed = rounded;
  if (trimmed.includes('.')) trimmed = trimmed.replace(/\.?0+$/, '');
  if (trimmed === '-0' || trimmed === '') return '0';
  return trimmed;
}

function formatHlPrice(price: number, szDecimals: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0';
  const maxDecimals = Math.max(0, 6 - szDecimals);
  const sigStr = Number(price.toPrecision(5)).toFixed(maxDecimals);
  return floatToWire(parseFloat(sigStr));
}

function formatHlSize(size: number, szDecimals: number): string {
  if (!Number.isFinite(size) || size <= 0) return '0';
  const factor = Math.pow(10, szDecimals);
  const floored = Math.floor(size * factor) / factor;
  return floatToWire(floored);
}

function calculateRsi14(candles: Candle[]): number {
  if (candles.length < 15) return 50;
  const changes: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    changes.push(candles[i].close - candles[i - 1].close);
  }
  let avgGain = changes.slice(0, 14).reduce((a, b) => a + (b > 0 ? b : 0), 0) / 14;
  let avgLoss = changes.slice(0, 14).reduce((a, b) => a + (b < 0 ? Math.abs(b) : 0), 0) / 14;
  for (let i = 14; i < changes.length; i++) {
    const c = changes[i];
    avgGain = (avgGain * 13 + (c > 0 ? c : 0)) / 14;
    avgLoss = (avgLoss * 13 + (c < 0 ? Math.abs(c) : 0)) / 14;
  }
  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

function hashL1Action(action: Record<string, any>, nonce: number): `0x${string}` {
  const packed = encode(action);
  const nonceBuf = new ArrayBuffer(8);
  new DataView(nonceBuf).setBigUint64(0, BigInt(nonce), false);
  const nonceBytes = new Uint8Array(nonceBuf);
  const vaultBytes = new Uint8Array([0x00]);
  return keccak256(concatBytes([packed, nonceBytes, vaultBytes]));
}

async function signL1Action(
  agentPrivateKey: `0x${string}`,
  action: Record<string, any>,
  nonce: number
): Promise<{ r: `0x${string}`; s: `0x${string}`; v: number }> {
  const account = privateKeyToAccount(agentPrivateKey);
  const connectionId = hashL1Action(action, nonce);
  const rawSig = await account.signTypedData({
    domain: {
      name: 'Exchange',
      version: '1',
      chainId: 1337,
      verifyingContract: '0x0000000000000000000000000000000000000000',
    },
    types: {
      Agent: [
        { name: 'source', type: 'string' },
        { name: 'connectionId', type: 'bytes32' },
      ],
    },
    primaryType: 'Agent',
    message: {
      source: 'a',
      connectionId,
    },
  });
  const parsed = parseSignature(rawSig);
  return {
    r: parsed.r,
    s: parsed.s,
    v: Number(parsed.v ?? 27),
  };
}

function parseL2BookData(bookData: any): BookSnapshot | null {
  if (!bookData || !Array.isArray(bookData.levels)) return null;
  const rawBids = bookData.levels[0] || [];
  const rawAsks = bookData.levels[1] || [];
  let totalBid = 0;
  let bidDepthUsd = 0;
  const bids = rawBids.slice(0, 10).map((b: any, idx: number) => {
    const price = parseFloat(b.px) || 0;
    const amount = parseFloat(b.sz) || 0;
    totalBid += amount;
    if (idx < 5 && price > 0 && amount > 0) {
      bidDepthUsd += price * amount;
    }
    return { price, amount, total: Number(totalBid.toFixed(2)) };
  });
  let totalAsk = 0;
  let askDepthUsd = 0;
  const asks = rawAsks.slice(0, 10).map((a: any, idx: number) => {
    const price = parseFloat(a.px) || 0;
    const amount = parseFloat(a.sz) || 0;
    totalAsk += amount;
    if (idx < 5 && price > 0 && amount > 0) {
      askDepthUsd += price * amount;
    }
    return { price, amount, total: Number(totalAsk.toFixed(2)) };
  });
  const bestBid = bids[0]?.price || 0;
  const bestAsk = asks[0]?.price || 0;
  const imbalance = Math.round(((totalBid - totalAsk) / (totalBid + totalAsk || 1)) * 100);
  return {
    bestBid,
    bestAsk,
    bidDepthUsd: Number(bidDepthUsd.toFixed(2)),
    askDepthUsd: Number(askDepthUsd.toFixed(2)),
    bids,
    asks: [...asks].reverse(),
    imbalance,
    updatedAt: Date.now(),
  };
}

class CloudSweepEngine {
  private ws: WebSocket | null = null;
  private wsIndex = 0;
  private wsConnected = false;
  private wsEndpointActive = HL_WS_ENDPOINTS[0] || 'wss://api.hyperliquid.xyz/ws';
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private evalTimer: ReturnType<typeof setInterval> | null = null;
  private ctxRefreshTimer: ReturnType<typeof setInterval> | null = null;
  private batchScanTimer: ReturnType<typeof setInterval> | null = null;
  private accountSyncTimer: ReturnType<typeof setInterval> | null = null;
  private pendingPostRequests = new Map<
    number,
    { resolve: (data: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }
  >();
  private nextPostId = 1;

  // Global Multi-Market Universe State populated via persistent WebSocket + lightweight batching
  private mids: Record<string, number> = {};
  private lastWsUpdateAt = 0;
  private books = new Map<string, BookSnapshot>();
  private candles15m = new Map<string, Array<Candle & { time: number }>>();
  private candleFetchedAt = new Map<string, number>();
  private bookFetchedAt = new Map<string, number>();
  private btcCandles1h: Array<Candle & { time: number }> = [];
  private universeMeta = new Map<string, { index: number; szDecimals: number; maxLeverage: number }>();
  private assetCtxs: Record<string, { prevDayPx: number; funding: number; openInterest: number; dayNtlVlm: number }> = {};
  private totalUniverseCount = 0;
  private eligibleLiquidCoins: string[] = [...ARES_RISK_CONFIG.whitelist];
  private batchCursor = 0;
  private isBatchFetching = false;
  private isBookBatchFetching = false;

  // Active Signal & Global Candidates Registry ($0 Gemini API cost)
  private activeLeaderSignals = new Map<string, { sweepKey: string; issuedAt: number }>();
  private latestTriggers = new Map<string, BtcLeaderSweepTrigger>();
  private volatilityByCoin = new Map<string, VolatilityRegimeResult>();
  private globalCandidates: GlobalMarketCandidate[] = [];
  private lastGlobalScanAt = 0;
  private lastBroadcastAt = 0;

  // Cached real account state for live EN_POSICION / LOCKED status & concurrent cap
  private cachedAccountState: {
    openCoins: Set<string>;
    restingEntryCoins: Set<string>;
    activeCount: number;
    updatedAt: number;
  } = {
    openCoins: new Set(),
    restingEntryCoins: new Set(),
    activeCount: 0,
    updatedAt: 0,
  };

  // Anti-duplicity cloid & per-coin mutex registry & cooldown
  private inFlightCoins = new Set<string>();
  private inFlightCloids = new Set<string>();
  private recentCloids = new Map<string, number>();
  private lastCloudOrderAt = 0;
  private executionLogs: CloudExecutionEvent[] = [];

  // Volatile RAM Armed Session (no key persistence to disk!)
  private armedSession: CloudArmedSession = {
    armed: false,
    userAddress: null,
    agentAddress: null,
    agentPrivateKey: null,
    ttlMs: ARES_RISK_CONFIG.signalTtlDefaultMs,
    makerPostOnly: true,
    targetCoins: ['ALL'],
    armedAt: null,
  };

  // Connected Browser Subscribers (SSE + Local WS)
  private sseClients = new Set<ExpressResponse>();
  private localWss: WebSocketServer | null = null;
  private localWsClients = new Set<WebSocket>();

  public start(): void {
    this.seedInitialMarketData().catch((err) =>
      console.warn('[CLOUD ENGINE] Initial seed notice:', err?.message)
    );
    this.connectHyperliquidWs();

    // Evaluate Multi-Market 5-Engine + Oráculo 1H triggers every 1.2s (100% local math, $0 API)
    this.evalTimer = setInterval(() => {
      this.evaluateAllSignals().catch(() => {});
    }, 1200);

    // Lightweight parallel 15m candle batch sync across ALL eligible HL perpetuals (8 coins / 2.5s)
    this.batchScanTimer = setInterval(() => {
      this.syncNextCandleBatch().catch(() => {});
    }, 2500);

    // Background refresh of clearinghouseState & openOrders every 5s for live locks/positions
    this.accountSyncTimer = setInterval(() => {
      this.refreshTrackedAccountState().catch(() => {});
    }, 5000);

    // 45s meta & assetCtxs universe refresh
    this.ctxRefreshTimer = setInterval(() => {
      this.refreshMetaAndCtxs().catch(() => {});
    }, 45_000);
  }

  public attachWebSocketServer(httpServer: HttpServer): void {
    if (this.localWss) return;
    this.localWss = new WebSocketServer({ server: httpServer, path: '/ws/ares-cloud' });
    this.localWss.on('connection', (client) => {
      this.localWsClients.add(client);
      try {
        client.send(JSON.stringify({ type: 'cloud_snapshot', data: this.getPublicSnapshot() }));
      } catch {
        // ignore send failure
      }
      client.on('close', () => {
        this.localWsClients.delete(client);
      });
      client.on('error', () => {
        this.localWsClients.delete(client);
      });
    });
  }

  public subscribeSse(res: ExpressResponse): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    this.sseClients.add(res);
    try {
      res.write(`event: snapshot\ndata: ${JSON.stringify(this.getPublicSnapshot())}\n\n`);
    } catch {
      this.sseClients.delete(res);
    }
    res.on('close', () => {
      this.sseClients.delete(res);
    });
  }

  public armCloudEngine(params: {
    userAddress: string;
    agentPrivateKey: string;
    ttlMs?: number;
    makerPostOnly?: boolean;
    targetCoins?: string[];
  }) {
    const cleanAddr = params.userAddress.trim();
    const rawPk = params.agentPrivateKey.trim();
    const normalizedPk = (rawPk.startsWith('0x') ? rawPk : `0x${rawPk}`) as `0x${string}`;
    if (!/^0x[0-9a-fA-F]{40}$/.test(cleanAddr)) {
      throw new Error('Dirección wallet inválida (0x...).');
    }
    if (!/^0x[0-9a-fA-F]{64}$/.test(normalizedPk)) {
      throw new Error('Agent Private Key inválida para firma EIP-712.');
    }

    const account = privateKeyToAccount(normalizedPk);
    const requestedTargets =
      params.targetCoins && params.targetCoins.length
        ? params.targetCoins.map((c) => c.replace('-PERP', '').toUpperCase())
        : ['ALL'];

    const isGlobalAll =
      requestedTargets.includes('ALL') || requestedTargets.includes('ALL_HYPERLIQUID_LIQUID');

    this.armedSession = {
      armed: true,
      userAddress: cleanAddr,
      agentAddress: account.address,
      agentPrivateKey: normalizedPk,
      ttlMs: clampSignalTtlMs(params.ttlMs),
      makerPostOnly: params.makerPostOnly ?? true,
      targetCoins: isGlobalAll ? ['ALL'] : requestedTargets,
      armedAt: Date.now(),
    };

    this.refreshTrackedAccountState().catch(() => {});
    this.broadcast('cloud_snapshot', this.getPublicSnapshot());
    return this.getArmedPublicState();
  }

  public disarmCloudEngine() {
    this.armedSession = {
      ...this.armedSession,
      armed: false,
      agentPrivateKey: null,
      armedAt: null,
    };
    this.broadcast('cloud_snapshot', this.getPublicSnapshot());
    return this.getArmedPublicState();
  }

  public getArmedPublicState() {
    return {
      armed: this.armedSession.armed,
      userAddress: this.armedSession.userAddress,
      agentAddress: this.armedSession.agentAddress,
      ttlMs: this.armedSession.ttlMs,
      makerPostOnly: this.armedSession.makerPostOnly,
      targetCoins: this.armedSession.targetCoins,
      armedAt: this.armedSession.armedAt,
    };
  }

  public getRadarSnapshot() {
    return {
      timestamp: Date.now(),
      globalScanner: {
        totalUniverseCount: this.totalUniverseCount,
        eligibleLiquidCount: this.eligibleLiquidCoins.length,
        scannedCount: this.globalCandidates.length,
        lastScanAt: this.lastGlobalScanAt,
        topCandidates: this.globalCandidates.slice(0, 20),
      },
      wsConnected: this.wsConnected,
      lastWsUpdateAt: this.lastWsUpdateAt,
    };
  }

  public getPublicSnapshot() {
    const btc1h = this.btcCandles1h;
    const btc15m = this.candles15m.get('BTC') || [];
    const btcPrice = this.mids['BTC'] || (btc15m.length ? btc15m[btc15m.length - 1].close : 0);

    const last1h = btc1h[btc1h.length - 1];
    const btc1hChangePct =
      last1h && last1h.open > 0
        ? Number((((btcPrice - last1h.open) / last1h.open) * 100).toFixed(2))
        : 0;

    const booksObj: Record<string, BookSnapshot> = {};
    for (const [coin, b] of this.books.entries()) {
      booksObj[coin] = b;
    }

    const triggersObj: Record<string, BtcLeaderSweepTrigger> = {};
    for (const [coin, t] of this.latestTriggers.entries()) {
      triggersObj[coin] = t;
    }

    const volObj: Record<string, VolatilityRegimeResult> = {};
    for (const [coin, v] of this.volatilityByCoin.entries()) {
      volObj[coin] = v;
    }

    // Keep SSE/WS snapshots fast: include 15m candles for whitelist + top 5 global candidates
    const candlesSummary: Record<string, Array<Candle & { time: number }>> = {};
    const topCoinsForCandles = new Set<string>([
      ...ARES_RISK_CONFIG.whitelist,
      ...this.globalCandidates.slice(0, 5).map((c) => c.coin),
    ]);
    for (const coin of topCoinsForCandles) {
      const arr = this.candles15m.get(coin);
      if (arr && arr.length) {
        candlesSummary[coin] = arr.slice(-60);
      }
    }

    const universeList: Array<{
      coin: string;
      index: number;
      szDecimals: number;
      maxLeverage: number;
    }> = [];
    for (const [coin, meta] of this.universeMeta.entries()) {
      universeList.push({ coin, ...meta });
    }

    return {
      timestamp: Date.now(),
      engineStartedAt: ENGINE_STARTED_AT,
      wsConnected: this.wsConnected,
      wsEndpoint: this.wsEndpointActive,
      lastWsUpdateAt: this.lastWsUpdateAt,
      dataStale: !this.wsConnected || Date.now() - this.lastWsUpdateAt > 20_000,
      mids: this.mids,
      btcPrice,
      btc1hChangePct,
      assetCtxs: this.assetCtxs,
      universeMeta: universeList,
      books: booksObj,
      btcCandles1h: btc1h.slice(-48),
      candles15m: candlesSummary,
      volatilityByCoin: volObj,
      triggersByCoin: triggersObj,
      globalScanner: {
        totalUniverseCount: this.totalUniverseCount,
        eligibleLiquidCount: this.eligibleLiquidCoins.length,
        scannedCount: this.globalCandidates.length,
        lastScanAt: this.lastGlobalScanAt,
        topCandidates: this.globalCandidates.slice(0, 15),
      },
      armedState: this.getArmedPublicState(),
      executionLogs: this.executionLogs.slice(0, 20),
      transport: getTransportRedundancyTelemetry(),
    };
  }

  public getCachedMetaAndAssetCtxs(): [{ universe: any[] }, any[]] | null {
    if (this.universeMeta.size === 0) return null;
    const universeArr: any[] = [];
    const ctxsArr: any[] = [];
    const sorted = Array.from(this.universeMeta.entries()).sort((a, b) => a[1].index - b[1].index);
    for (const [coin, meta] of sorted) {
      universeArr.push({
        name: coin,
        szDecimals: meta.szDecimals,
        maxLeverage: meta.maxLeverage,
      });
      const c = this.assetCtxs[coin];
      const mid = this.mids[coin] || c?.prevDayPx || 0;
      ctxsArr.push({
        funding: String(c?.funding ?? 0),
        openInterest: mid > 0 && c?.openInterest ? String(c.openInterest / mid) : '0',
        prevDayPx: String(c?.prevDayPx ?? mid),
        dayNtlVlm: String(c?.dayNtlVlm ?? 0),
        markPx: String(mid),
        midPx: String(mid),
      });
    }
    return [{ universe: universeArr }, ctxsArr];
  }

  private async refreshMetaAndCtxs() {
    try {
      const payload = await postHyperliquidInfo({ type: 'metaAndAssetCtxs' });
      let universe: any[] = [];
      let ctxs: any[] = [];
      if (Array.isArray(payload) && payload.length >= 2) {
        universe = Array.isArray(payload[0]?.universe)
          ? payload[0].universe
          : Array.isArray(payload[0])
          ? payload[0]
          : [];
        ctxs = Array.isArray(payload[1])
          ? payload[1]
          : Array.isArray(payload[1]?.assetCtxs)
          ? payload[1].assetCtxs
          : [];
      } else if (payload && typeof payload === 'object') {
        universe = Array.isArray(payload.universe)
          ? payload.universe
          : Array.isArray(payload.meta?.universe)
          ? payload.meta.universe
          : [];
        ctxs = Array.isArray(payload.assetCtxs) ? payload.assetCtxs : [];
      }

      if (!universe.length) return;

    const nextUniverse = new Map<string, { index: number; szDecimals: number; maxLeverage: number }>();
    const nextAssetCtxs: Record<
      string,
      { prevDayPx: number; funding: number; openInterest: number; dayNtlVlm: number }
    > = {};
    const liquidRanked: Array<{ coin: string; dayNtlVlm: number }> = [];
    let activeCount = 0;

    universe.forEach((u, idx) => {
      if (!u?.name || u?.isDelisted === true) return;
      activeCount++;
      const coin = String(u.name).toUpperCase();
      nextUniverse.set(coin, {
        index: idx,
        szDecimals: Number(u.szDecimals ?? 4),
        maxLeverage: Number(u.maxLeverage ?? 50),
      });
      const c = ctxs[idx];
      if (c) {
        const markPx = parseFloat(c.markPx || c.midPx || '0');
        if (Number.isFinite(markPx) && markPx > 0 && !this.mids[coin]) {
          this.mids[coin] = markPx;
        }
        const dayNtlVlm = parseFloat(c.dayNtlVlm || '0') || 0;
        const openInterestUsd = (parseFloat(c.openInterest || '0') || 0) * markPx;
        nextAssetCtxs[coin] = {
          prevDayPx: parseFloat(c.prevDayPx || '0') || markPx,
          funding: parseFloat(c.funding || '0') || 0,
          openInterest: openInterestUsd,
          dayNtlVlm,
        };

        if (
          markPx > 0 &&
          dayNtlVlm >= ARES_RISK_CONFIG.minDayVolumeUsd &&
          openInterestUsd >= ARES_RISK_CONFIG.minOpenInterestUsd
        ) {
          liquidRanked.push({ coin, dayNtlVlm });
        }
      }
    });

    this.universeMeta = nextUniverse;
    this.assetCtxs = nextAssetCtxs;
    this.totalUniverseCount = activeCount;

    liquidRanked.sort((a, b) => b.dayNtlVlm - a.dayNtlVlm);
    const liquidSet = new Set<string>();
    for (const item of liquidRanked) {
      liquidSet.add(item.coin);
    }
    for (const pinned of ARES_RISK_CONFIG.whitelist) {
      if (nextUniverse.has(pinned)) {
        liquidSet.add(pinned);
      }
    }
    this.eligibleLiquidCoins = Array.from(liquidSet);
    } catch {
      // Keep previous universeMeta and assetCtxs if transient fetch failure
    }
  }

  private async fetchCandlesBatch(coins: string[]) {
    if (!coins.length) return;
    const now = Date.now();
    await Promise.allSettled(
      coins.map(async (coin) => {
        try {
          const raw = await postHyperliquidInfo({
            type: 'candleSnapshot',
            req: { coin, interval: '15m', startTime: now - 1000 * 60 * 60 * 14 },
          });
          if (Array.isArray(raw) && raw.length >= 2) {
            this.candles15m.set(
              coin,
              raw.slice(-72).map((c: any) => ({
                time: Number(c.t),
                open: parseFloat(c.o),
                high: parseFloat(c.h),
                low: parseFloat(c.l),
                close: parseFloat(c.c),
                volume: parseFloat(c.v),
              }))
            );
            this.candleFetchedAt.set(coin, Date.now());
          }
        } catch {
          // ignore transient single-coin failure
        }
      })
    );
  }

  private async syncNextCandleBatch() {
    if (this.isBatchFetching || !this.eligibleLiquidCoins.length) return;
    this.isBatchFetching = true;
    try {
      const now = Date.now();
      const staleCoins: string[] = [];
      const total = this.eligibleLiquidCoins.length;

      for (let i = 0; i < total && staleCoins.length < ARES_RISK_CONFIG.scannerBatchSize; i++) {
        const idx = (this.batchCursor + i) % total;
        const coin = this.eligibleLiquidCoins[idx];
        const lastFetched = this.candleFetchedAt.get(coin) || 0;
        const existingLen = this.candles15m.get(coin)?.length || 0;
        if (existingLen < 22 || now - lastFetched > 45_000) {
          staleCoins.push(coin);
        }
      }
      this.batchCursor = (this.batchCursor + ARES_RISK_CONFIG.scannerBatchSize) % Math.max(1, total);

      if (staleCoins.length > 0) {
        await this.fetchCandlesBatch(staleCoins);
      }
    } finally {
      this.isBatchFetching = false;
    }
  }

  private async refreshBooksBatch(coins: string[]) {
    if (this.isBookBatchFetching || !coins.length) return;
    this.isBookBatchFetching = true;
    try {
      await Promise.allSettled(
        coins.map(async (coin) => {
          try {
            const bookRaw = await postHyperliquidInfo({ type: 'l2Book', coin });
            const parsed = parseL2BookData(bookRaw);
            if (parsed) {
              this.books.set(coin, parsed);
              this.bookFetchedAt.set(coin, Date.now());
            }
          } catch {
            // ignore transient book fetch failure
          }
        })
      );
    } finally {
      this.isBookBatchFetching = false;
    }
  }

  private async refreshTrackedAccountState() {
    const userAddress = this.armedSession.userAddress || loadPersistedMemory().walletAddress;
    if (!userAddress || !/^0x[0-9a-fA-F]{40}$/.test(userAddress)) return;
    try {
      const [chState, openOrders] = await Promise.all([
        postHyperliquidInfo({ type: 'clearinghouseState', user: userAddress }),
        postHyperliquidInfo({ type: 'openOrders', user: userAddress }).catch(() => []),
      ]);
      const openCoins = new Set<string>();
      for (const item of chState?.assetPositions || []) {
        const coin = String(item?.position?.coin || '').toUpperCase();
        const szi = Math.abs(parseFloat(item?.position?.szi || '0'));
        if (coin && Number.isFinite(szi) && szi > 0) {
          openCoins.add(coin);
        }
      }
      const restingEntryCoins = new Set<string>();
      if (Array.isArray(openOrders)) {
        for (const ord of openOrders) {
          const coin = String(ord?.coin || '').toUpperCase();
          if (coin && !Boolean(ord?.reduceOnly)) {
            restingEntryCoins.add(coin);
          }
        }
      }
      const combined = new Set([...openCoins, ...restingEntryCoins]);
      this.cachedAccountState = {
        openCoins,
        restingEntryCoins,
        activeCount: combined.size,
        updatedAt: Date.now(),
      };
    } catch {
      // keep previous cached state
    }
  }

  private async seedInitialMarketData() {
    await this.refreshMetaAndCtxs();
    const now = Date.now();

    await Promise.allSettled([
      postHyperliquidInfo({
        type: 'candleSnapshot',
        req: { coin: 'BTC', interval: '1h', startTime: now - 1000 * 60 * 60 * 48 },
      }).then((raw) => {
        if (Array.isArray(raw)) {
          this.btcCandles1h = raw.map((c: any) => ({
            time: Number(c.t),
            open: parseFloat(c.o),
            high: parseFloat(c.h),
            low: parseFloat(c.l),
            close: parseFloat(c.c),
            volume: parseFloat(c.v),
          }));
        }
      }),
      this.fetchCandlesBatch([...ARES_RISK_CONFIG.whitelist]),
    ]);

    // Seed top 16 additional liquid perpetuals in two lightweight parallel batches
    const initialExtra = this.eligibleLiquidCoins
      .filter((c) => !(ARES_RISK_CONFIG.whitelist as readonly string[]).includes(c))
      .slice(0, 16);
    if (initialExtra.length > 0) {
      await this.fetchCandlesBatch(initialExtra.slice(0, 8));
      if (initialExtra.length > 8) {
        await this.fetchCandlesBatch(initialExtra.slice(8, 16));
      }
    }

    await this.refreshTrackedAccountState();
    this.lastWsUpdateAt = Date.now();
  }

  public forceReconnectWs(): { reconnecting: boolean; endpoint: string; timestamp: number } {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.removeAllListeners();
        this.ws.terminate();
      } catch {
        // ignore close error
      }
      this.ws = null;
    }
    this.wsConnected = false;
    this.wsIndex = (this.wsIndex + 1) % Math.max(1, HL_WS_ENDPOINTS.length);
    this.connectHyperliquidWs();
    return {
      reconnecting: true,
      endpoint: this.wsEndpointActive,
      timestamp: Date.now(),
    };
  }

  private connectHyperliquidWs() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }

    const url = HL_WS_ENDPOINTS[this.wsIndex % HL_WS_ENDPOINTS.length] || 'wss://api.hyperliquid.xyz/ws';
    this.wsEndpointActive = url;
    const t0 = Date.now();

    try {
      const socket = new WebSocket(url);
      this.ws = socket;

      socket.on('open', () => {
        this.wsConnected = true;
        this.lastWsUpdateAt = Date.now();
        recordWsHealth(url, true, Date.now() - t0);

        registerWsPostSender((requestType, payload) => this.sendWsPost(requestType, payload));

        socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'allMids' } }));
        for (const coin of ARES_RISK_CONFIG.whitelist) {
          socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'l2Book', coin } }));
          socket.send(
            JSON.stringify({ method: 'subscribe', subscription: { type: 'candle', coin, interval: '15m' } })
          );
        }
        socket.send(
          JSON.stringify({ method: 'subscribe', subscription: { type: 'candle', coin: 'BTC', interval: '1h' } })
        );
        socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: 'BTC' } }));
        socket.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin: 'ZEC' } }));

        // Keepalive ping every 20s per Hyperliquid WS spec
        this.pingTimer = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            try {
              socket.send(JSON.stringify({ method: 'ping' }));
            } catch {
              // ignore
            }
          }
        }, 20_000);
      });

      socket.on('message', (rawBuf) => {
        try {
          const msg = JSON.parse(rawBuf.toString('utf8'));
          this.handleWsMessage(msg);
        } catch {
          // ignore non-JSON frames
        }
      });

      socket.on('close', () => {
        this.wsConnected = false;
        registerWsPostSender(null);
        this.rejectPendingPosts('WebSocket desconectado');
        if (this.pingTimer) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        this.wsIndex = (this.wsIndex + 1) % Math.max(1, HL_WS_ENDPOINTS.length);
        this.reconnectTimer = setTimeout(() => this.connectHyperliquidWs(), 2000);
      });

      socket.on('error', (err) => {
        this.wsConnected = false;
        recordWsHealth(url, false, Date.now() - t0, err?.message);
      });
    } catch (err: any) {
      this.wsConnected = false;
      recordWsHealth(url, false, Date.now() - t0, err?.message);
      this.wsIndex = (this.wsIndex + 1) % Math.max(1, HL_WS_ENDPOINTS.length);
      this.reconnectTimer = setTimeout(() => this.connectHyperliquidWs(), 3000);
    }
  }

  private rejectPendingPosts(reason: string) {
    for (const [id, pending] of this.pendingPostRequests.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      this.pendingPostRequests.delete(id);
    }
  }

  private sendWsPost(requestType: 'info' | 'action', payload: Record<string, any>): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        reject(new Error('Hyperliquid WebSocket no conectado'));
        return;
      }
      const id = this.nextPostId++;
      const timer = setTimeout(() => {
        this.pendingPostRequests.delete(id);
        reject(new Error('Timeout en WebSocket post RPC'));
      }, 3800);

      this.pendingPostRequests.set(id, { resolve, reject, timer });

      const frame =
        requestType === 'info'
          ? { method: 'post', id, request: { type: 'info', payload } }
          : { method: 'post', id, request: { type: 'action', payload } };

      try {
        this.ws.send(JSON.stringify(frame));
      } catch (err: any) {
        clearTimeout(timer);
        this.pendingPostRequests.delete(id);
        reject(err);
      }
    });
  }

  private handleWsMessage(msg: any) {
    if (msg?.channel === 'post' && msg?.data?.id !== undefined) {
      const pending = this.pendingPostRequests.get(Number(msg.data.id));
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingPostRequests.delete(Number(msg.data.id));
        const body = msg.data?.response?.payload;
        pending.resolve(body);
      }
      return;
    }

    if (msg?.channel === 'allMids' && msg?.data?.mids) {
      const rawMids = msg.data.mids;
      for (const [rawKey, rawVal] of Object.entries(rawMids)) {
        const coin = String(rawKey).toUpperCase();
        if (coin.startsWith('@')) continue;
        const px = parseFloat(String(rawVal || '0'));
        if (!Number.isFinite(px) || px <= 0) continue;
        this.mids[coin] = px;

        const arr = this.candles15m.get(coin);
        if (arr && arr.length) {
          const last = arr[arr.length - 1];
          last.close = px;
          last.high = Math.max(last.high, px);
          last.low = Math.min(last.low, px);
        }
      }
      if (this.mids['BTC'] && this.btcCandles1h.length) {
        const last1h = this.btcCandles1h[this.btcCandles1h.length - 1];
        last1h.close = this.mids['BTC'];
        last1h.high = Math.max(last1h.high, this.mids['BTC']);
        last1h.low = Math.min(last1h.low, this.mids['BTC']);
      }
      this.lastWsUpdateAt = Date.now();
      this.throttledBroadcast();
      return;
    }

    if (msg?.channel === 'l2Book' && msg?.data?.coin && Array.isArray(msg?.data?.levels)) {
      const coin = String(msg.data.coin).toUpperCase();
      const parsed = parseL2BookData(msg.data);
      if (parsed) {
        this.books.set(coin, parsed);
        this.bookFetchedAt.set(coin, Date.now());
      }
      this.lastWsUpdateAt = Date.now();
      return;
    }

    if (msg?.channel === 'candle' && msg?.data) {
      const c = msg.data;
      const coin = String(c.s || '').toUpperCase();
      const interval = String(c.i || '');
      const parsed: Candle & { time: number } = {
        time: Number(c.t),
        open: parseFloat(c.o),
        high: parseFloat(c.h),
        low: parseFloat(c.l),
        close: parseFloat(c.c),
        volume: parseFloat(c.v),
      };
      if (!coin || !Number.isFinite(parsed.close)) return;

      if (coin === 'BTC' && interval === '1h') {
        this.upsertCandle(this.btcCandles1h, parsed, 80);
      } else if (interval === '15m') {
        const arr = this.candles15m.get(coin) || [];
        this.upsertCandle(arr, parsed, 80);
        this.candles15m.set(coin, arr);
      }
      this.lastWsUpdateAt = Date.now();
    }
  }

  private upsertCandle(arr: Array<Candle & { time: number }>, candle: Candle & { time: number }, maxLen: number) {
    if (!arr.length) {
      arr.push(candle);
      return;
    }
    const last = arr[arr.length - 1];
    if (last.time === candle.time) {
      arr[arr.length - 1] = candle;
    } else if (candle.time > last.time) {
      arr.push(candle);
      if (arr.length > maxLen) arr.shift();
    }
  }

  private throttledBroadcast() {
    const now = Date.now();
    if (now - this.lastBroadcastAt < 650) return;
    this.lastBroadcastAt = now;
    this.broadcast('cloud_snapshot', this.getPublicSnapshot());
  }

  private broadcast(eventName: string, payload: any) {
    const sseLine = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const res of this.sseClients) {
      try {
        res.write(sseLine);
      } catch {
        this.sseClients.delete(res);
      }
    }

    const wsFrame = JSON.stringify({ type: eventName, data: payload });
    for (const client of this.localWsClients) {
      if (client.readyState === WebSocket.OPEN) {
        try {
          client.send(wsFrame);
        } catch {
          this.localWsClients.delete(client);
        }
      }
    }
  }

  private async evaluateAllSignals() {
    const now = Date.now();
    const btcCandles = this.candles15m.get('BTC') || [];
    const btcPrice = this.mids['BTC'] || (btcCandles.length ? btcCandles[btcCandles.length - 1].close : 0);
    if (!btcCandles.length || btcPrice <= 0) return;

    const btcVol = detectVolatilityRegime({
      candles: btcCandles,
      currentPrice: btcPrice,
      symbol: 'BTC-PERP',
    });
    this.volatilityByCoin.set('BTC', btcVol);

    const btcAtrPct = btcVol.atrPct / 100 || 0.01;
    const last1h = this.btcCandles1h[this.btcCandles1h.length - 1];
    const btc1hChangePct =
      last1h && last1h.open > 0 ? Number((((btcPrice - last1h.open) / last1h.open) * 100).toFixed(2)) : 0;
    const dataStale = !this.wsConnected || now - this.lastWsUpdateAt > 20_000;
    const persisted = loadPersistedMemory();
    const reinforced = persisted.learningProfile?.reinforcedPatterns || [];
    const penalized = persisted.learningProfile?.penalizedPatterns || [];

    // Update BTC-Leader triggers for pinned high-beta coins (backwards telemetry compatibility)
    for (const coin of ARES_RISK_CONFIG.highBetaCoins) {
      const targetSymbol = `${coin}-PERP`;
      const targetCandles = this.candles15m.get(coin) || [];
      const targetPrice = this.mids[coin] || (targetCandles.length ? targetCandles[targetCandles.length - 1].close : 0);
      if (targetCandles.length < 15 || targetPrice <= 0) continue;

      const targetVol = detectVolatilityRegime({
        candles: targetCandles,
        currentPrice: targetPrice,
        symbol: targetSymbol,
      });
      this.volatilityByCoin.set(coin, targetVol);

      const targetRsi = calculateRsi14(targetCandles);
      const probe = evaluateBtcLeaderToHighBetaTrigger({
        btcCandles,
        btcPrice,
        btcAtrPct,
        targetSymbol,
        targetCandles,
        targetPrice,
        targetRsi15m: targetRsi,
        issuedAt: now,
        ttlMs: this.armedSession.ttlMs,
        now,
      });

      const candleTime = btcCandles[btcCandles.length - 1]?.time || 0;
      const sweepKey = `${probe.leaderSweepType}:${candleTime}`;
      let tracked = this.activeLeaderSignals.get(coin);
      if (probe.leaderSweepType !== 'NONE') {
        if (!tracked || tracked.sweepKey !== sweepKey) {
          tracked = { sweepKey, issuedAt: now };
          this.activeLeaderSignals.set(coin, tracked);
        }
      } else {
        this.activeLeaderSignals.delete(coin);
      }
      const evaluated = evaluateBtcLeaderToHighBetaTrigger({
        btcCandles,
        btcPrice,
        btcAtrPct,
        targetSymbol,
        targetCandles,
        targetPrice,
        targetRsi15m: targetRsi,
        issuedAt: tracked ? tracked.issuedAt : now,
        ttlMs: this.armedSession.ttlMs,
        now,
      });
      this.latestTriggers.set(coin, evaluated);
    }

    // GLOBAL MULTI-MARKET SCAN ACROSS ALL ELIGIBLE HYPERLIQUID PERPETUALS ($0 Gemini API)
    const evalResults: GlobalCandidateEvalResult[] = [];
    const coinsToEvaluate = this.eligibleLiquidCoins.length
      ? this.eligibleLiquidCoins
      : [...ARES_RISK_CONFIG.whitelist];

    for (const coin of coinsToEvaluate) {
      const meta = this.universeMeta.get(coin);
      const candles = this.candles15m.get(coin) || [];
      const price = this.mids[coin] || (candles.length ? candles[candles.length - 1].close : 0);
      if (!meta || candles.length < 22 || price <= 0) continue;

      const ctx = this.assetCtxs[coin] || {
        prevDayPx: price,
        funding: 0,
        openInterest: 0,
        dayNtlVlm: 0,
      };
      const book = this.books.get(coin);
      const tracked = this.activeLeaderSignals.get(`GLOBAL:${coin}`);

      const res = evaluateGlobalFiveEngineCandidate({
        coin,
        assetIndex: meta.index,
        price,
        prevDayPx: ctx.prevDayPx,
        dayNtlVlm: ctx.dayNtlVlm,
        openInterestUsd: ctx.openInterest,
        maxLeverage: meta.maxLeverage,
        candles15m: candles,
        btcCandles15m: btcCandles,
        btcPrice,
        btc1hChangePct,
        btcAtrPct,
        dataStale,
        bestBid: book?.bestBid || 0,
        bestAsk: book?.bestAsk || 0,
        bidDepthUsd: book?.bidDepthUsd || 0,
        askDepthUsd: book?.askDepthUsd || 0,
        orderbookImbalance: book?.imbalance || 0,
        ttlMs: this.armedSession.ttlMs,
        trackedIssuedAt: tracked?.issuedAt,
        trackedSweepKey: tracked?.sweepKey,
        hasOpenPosition: this.cachedAccountState.openCoins.has(coin),
        isLocked:
          this.inFlightCoins.has(coin) || this.cachedAccountState.restingEntryCoins.has(coin),
        reinforcedPatterns: reinforced,
        penalizedPatterns: penalized,
        now,
      });

      if (res.candidate.sweepType !== 'NONE') {
        if (!tracked || tracked.sweepKey !== res.sweepKey) {
          this.activeLeaderSignals.set(`GLOBAL:${coin}`, {
            sweepKey: res.sweepKey,
            issuedAt: res.signalIssuedAt,
          });
        }
      } else {
        this.activeLeaderSignals.delete(`GLOBAL:${coin}`);
      }

      evalResults.push(res);
    }

    // Sort candidates: authorized & liquid first, then sweepQualityScore, unifiedScore, low spread, volume
    evalResults.sort((a, b) => {
      const ca = a.candidate;
      const cb = b.candidate;
      const authDiff = Number(cb.authorized && cb.liquidityPassed) - Number(ca.authorized && ca.liquidityPassed);
      if (authDiff !== 0) return authDiff;
      const liqDiff = Number(cb.liquidityPassed) - Number(ca.liquidityPassed);
      if (liqDiff !== 0) return liqDiff;
      if (cb.sweepQualityScore !== ca.sweepQualityScore) return cb.sweepQualityScore - ca.sweepQualityScore;
      if (cb.unifiedScore !== ca.unifiedScore) return cb.unifiedScore - ca.unifiedScore;
      return cb.dayNtlVlm - ca.dayNtlVlm;
    });

    // Background-refresh L2 orderbooks ONLY for top ~6 non-whitelist setups missing fresh book data (6s TTL)
    const staleBooksToFetch = evalResults
      .slice(0, 8)
      .map((r) => r.candidate.coin)
      .filter((coin) => {
        if ((ARES_RISK_CONFIG.whitelist as readonly string[]).includes(coin)) return false;
        const lastB = this.bookFetchedAt.get(coin) || 0;
        return now - lastB > 6000;
      })
      .slice(0, 6);
    if (staleBooksToFetch.length > 0) {
      this.refreshBooksBatch(staleBooksToFetch).catch(() => {});
    }

    this.globalCandidates = evalResults.slice(0, 30).map((r) => r.candidate);
    this.lastGlobalScanAt = now;

    // DECOUPLED AUTONOMOUS EXECUTION ON TOP WINNING CANDIDATE
    if (
      this.armedSession.armed &&
      this.armedSession.agentPrivateKey &&
      this.armedSession.userAddress &&
      this.cachedAccountState.activeCount < ARES_RISK_CONFIG.maxConcurrentPositions
    ) {
      const isAllTargets =
        !this.armedSession.targetCoins.length || this.armedSession.targetCoins.includes('ALL');

      const winner = evalResults.find((r) => {
        const c = r.candidate;
        if (!c.authorized || !c.liquidityPassed) return false;
        if (c.action !== 'LONG' && c.action !== 'SHORT') return false;
        if (this.inFlightCoins.has(c.coin)) return false;
        if (this.cachedAccountState.openCoins.has(c.coin)) return false;
        if (this.cachedAccountState.restingEntryCoins.has(c.coin)) return false;
        if (!isAllTargets && !this.armedSession.targetCoins.includes(c.coin)) return false;
        return true;
      });

      if (winner) {
        await this.tryCloudPostOnlyExecution(winner);
      }
    }
  }

  private async tryCloudPostOnlyExecution(winner: GlobalCandidateEvalResult) {
    const now = Date.now();
    const { candidate, stopLoss, takeProfit2, atrPct, slDist, signalIssuedAt, signalExpiresAt, ttlMs } =
      winner;
    const coin = candidate.coin;
    const side = candidate.action;
    if (now - this.lastCloudOrderAt < 20_000) return;
    if (now > signalExpiresAt) return;
    if (!this.armedSession.agentPrivateKey || !this.armedSession.userAddress) return;
    if (side !== 'LONG' && side !== 'SHORT') return;

    const cloid = buildDeterministicCloid(`${coin}:${side}:${signalIssuedAt}:${candidate.sweepType}`);
    if (
      this.inFlightCoins.has(coin) ||
      this.inFlightCloids.has(cloid) ||
      this.recentCloids.has(cloid)
    ) {
      return;
    }

    const targetSymbol = candidate.symbol;
    const last1h = this.btcCandles1h[this.btcCandles1h.length - 1];
    const btcPrice = this.mids['BTC'] || 0;
    const btc1hPct = last1h && last1h.open > 0 ? ((btcPrice - last1h.open) / last1h.open) * 100 : 0;
    const dataStale = !this.wsConnected || now - this.lastWsUpdateAt > 20_000;

    const oracleGate = evaluateDirectionalOracle({
      btc1hChangePct: btc1hPct,
      dataStale,
      hasConfirmedSslSweep: side === 'LONG' && candidate.sweepType !== 'NONE',
      hasConfirmedBslSweep: side === 'SHORT' && candidate.sweepType !== 'NONE',
    });

    if ((side === 'LONG' && !oracleGate.allowLong) || (side === 'SHORT' && !oracleGate.allowShort)) {
      return;
    }

    this.inFlightCoins.add(coin);
    this.inFlightCloids.add(cloid);
    this.lastCloudOrderAt = now;

    try {
      // Pre-flight real-time check: clearinghouseState + openOrders + fresh L2 orderbook BEFORE signing
      const [chState, openOrders, freshBookRaw] = await Promise.all([
        postHyperliquidInfo({
          type: 'clearinghouseState',
          user: this.armedSession.userAddress,
        }),
        postHyperliquidInfo({
          type: 'openOrders',
          user: this.armedSession.userAddress,
        }).catch(() => []),
        postHyperliquidInfo({ type: 'l2Book', coin }).catch(() => null),
      ]);

      if (freshBookRaw) {
        const parsedBook = parseL2BookData(freshBookRaw);
        if (parsedBook) {
          this.books.set(coin, parsedBook);
          this.bookFetchedAt.set(coin, Date.now());
        }
      }

      const activePositionCoins = new Set<string>();
      for (const p of chState?.assetPositions || []) {
        const pCoin = String(p?.position?.coin || '').toUpperCase();
        const szi = Math.abs(parseFloat(p?.position?.szi || '0'));
        if (pCoin && Number.isFinite(szi) && szi > 0) {
          activePositionCoins.add(pCoin);
        }
      }
      if (activePositionCoins.has(coin)) return;

      const restingEntryCoins = new Set<string>();
      if (Array.isArray(openOrders)) {
        for (const ord of openOrders) {
          const oCoin = String(ord?.coin || '').toUpperCase();
          if (oCoin && !Boolean(ord?.reduceOnly)) {
            restingEntryCoins.add(oCoin);
          }
        }
      }
      if (restingEntryCoins.has(coin)) return;

      const totalConcurrent = new Set([...activePositionCoins, ...restingEntryCoins]).size;
      if (totalConcurrent >= ARES_RISK_CONFIG.maxConcurrentPositions) {
        return;
      }

      const equityUsd = parseFloat(chState?.withdrawable || chState?.marginSummary?.accountValue || '0') || 0;
      const price = this.mids[coin] || candidate.price || 0;
      if (equityUsd < 5 || price <= 0) return;

      const effectiveSl =
        stopLoss > 0
          ? stopLoss
          : roundAdaptivePrice(side === 'LONG' ? price - Math.max(price * 0.01, slDist) : price + Math.max(price * 0.01, slDist));

      const persisted = loadPersistedMemory();
      const sizing = computePositionSizing({
        equityUsd,
        entryPrice: price,
        stopLossPrice: effectiveSl,
        learnedTrades: persisted.learningProfile.closedTradesCount,
        calibratedKellyPct: persisted.learningProfile.kellyScaleFactor,
      });

      if (!sizing.allowed) return;

      // Verify Liquidity & L2 Spread Guard with exact order notional before signing!
      const book = this.books.get(coin);
      const ctx = this.assetCtxs[coin];
      const liqGuard = evaluateLiquidityAndSpreadGuard({
        coin,
        dayNtlVlm: ctx?.dayNtlVlm ?? candidate.dayNtlVlm,
        openInterestUsd: ctx?.openInterest ?? candidate.openInterestUsd,
        bestBid: book?.bestBid || 0,
        bestAsk: book?.bestAsk || 0,
        bidDepthUsd: book?.bidDepthUsd || 0,
        askDepthUsd: book?.askDepthUsd || 0,
        orderNotionalUsd: sizing.notionalUsd,
      });
      if (!liqGuard.passed) {
        this.recordCloudExecLog({
          id: `liq_${Date.now()}`,
          timestamp: Date.now(),
          symbol: targetSymbol,
          side,
          cloid,
          mode: 'POST_ONLY_MAKER',
          price,
          marginUsdc: sizing.marginUsd,
          leverage: sizing.leverage,
          routeUsed: 'LIQUIDITY_GUARD',
          status: 'REJECTED',
          message: liqGuard.reason,
        });
        return;
      }

      // Double-check TTL window right before signing
      if (Date.now() > signalExpiresAt) {
        this.recordCloudExecLog({
          id: `exp_${Date.now()}`,
          timestamp: Date.now(),
          symbol: targetSymbol,
          side,
          cloid,
          mode: 'POST_ONLY_MAKER',
          price,
          marginUsdc: sizing.marginUsd,
          leverage: sizing.leverage,
          routeUsed: 'TTL_GUARD',
          status: 'EXPIRED_TTL',
          message: `Señal descartada antes de firmar por expiración TTL (${(ttlMs / 1000).toFixed(0)}s).`,
        });
        return;
      }

      const meta = this.universeMeta.get(coin);
      if (!meta) return;

      const isBuy = side === 'LONG';
      const makerPriceRaw = isBuy
        ? book?.bestBid && book.bestBid > 0
          ? Math.min(book.bestBid, price)
          : price * 0.9996
        : book?.bestAsk && book.bestAsk > 0
        ? Math.max(book.bestAsk, price)
        : price * 1.0004;

      const limitPx = formatHlPrice(makerPriceRaw, meta.szDecimals);
      const sz = formatHlSize((sizing.marginUsd * sizing.leverage) / price, meta.szDecimals);
      if (parseFloat(sz) <= 0) return;

      const pk = this.armedSession.agentPrivateKey;
      const levNonce = Date.now();
      const levAction = {
        type: 'updateLeverage',
        asset: meta.index,
        isCross: false,
        leverage: sizing.leverage,
      };
      const levSig = await signL1Action(pk, levAction, levNonce);
      await postHyperliquidExchange({ action: levAction, nonce: levNonce, signature: levSig });

      const entryRefPx = parseFloat(limitPx) || price;
      const preSlDist = Math.abs(entryRefPx - effectiveSl) || entryRefPx * Math.max(0.01, (atrPct / 100) * 0.8);
      const preTpPrice =
        takeProfit2 > 0
          ? takeProfit2
          : roundAdaptivePrice(side === 'LONG' ? entryRefPx + preSlDist * 2.5 : entryRefPx - preSlDist * 2.5);
      const exitBuy = !isBuy;
      const tpTriggerPx = formatHlPrice(preTpPrice, meta.szDecimals);
      const tpExecPx = formatHlPrice(exitBuy ? preTpPrice * 1.015 : preTpPrice * 0.985, meta.szDecimals);
      const slTriggerPx = formatHlPrice(effectiveSl, meta.szDecimals);
      const slExecPx = formatHlPrice(exitBuy ? effectiveSl * 1.02 : effectiveSl * 0.98, meta.szDecimals);

      const orderNonce = Date.now() + 2;
      const batchOrders: any[] = [
        {
          a: meta.index,
          b: isBuy,
          p: limitPx,
          s: sz,
          r: false,
          t: { limit: { tif: 'Alo' } },
          c: cloid,
        },
      ];
      if (parseFloat(tpTriggerPx) > 0) {
        batchOrders.push({
          a: meta.index,
          b: exitBuy,
          p: tpExecPx,
          s: sz,
          r: true,
          t: { trigger: { isMarket: true, triggerPx: tpTriggerPx, tpsl: 'tp' } },
        });
      }
      if (parseFloat(slTriggerPx) > 0) {
        batchOrders.push({
          a: meta.index,
          b: exitBuy,
          p: slExecPx,
          s: sz,
          r: true,
          t: { trigger: { isMarket: true, triggerPx: slTriggerPx, tpsl: 'sl' } },
        });
      }

      const orderAction = {
        type: 'order',
        orders: batchOrders,
        grouping: batchOrders.length > 1 ? 'normalTpsl' : 'na',
      };
      const orderSig = await signL1Action(pk, orderAction, orderNonce);
      const execRes = await postHyperliquidExchange({
        action: orderAction,
        nonce: orderNonce,
        signature: orderSig,
      });

      this.recentCloids.set(cloid, Date.now());
      const st = execRes.data?.response?.data?.statuses?.[0];

      if (st?.error || execRes.statusCode >= 400 || execRes.data?.status === 'err') {
        const exactMsg =
          st?.error ||
          (typeof execRes.data?.response === 'string' ? execRes.data.response : JSON.stringify(execRes.data));
        this.recordCloudExecLog({
          id: `rej_${Date.now()}`,
          timestamp: Date.now(),
          symbol: targetSymbol,
          side,
          cloid,
          mode: 'POST_ONLY_MAKER',
          price: parseFloat(limitPx),
          marginUsdc: sizing.marginUsd,
          leverage: sizing.leverage,
          routeUsed: execRes.routeUsed,
          status: 'REJECTED',
          message: exactMsg,
        });
        return;
      }

      const restingOid = st?.resting?.oid;
      const filledOid = st?.filled?.oid;
      const fillPx = st?.filled?.avgPx ? parseFloat(st.filled.avgPx) : parseFloat(limitPx);

      this.recordCloudExecLog({
        id: `cld_${Date.now()}`,
        timestamp: Date.now(),
        symbol: targetSymbol,
        side,
        cloid,
        mode: 'POST_ONLY_MAKER',
        price: fillPx,
        marginUsdc: sizing.marginUsd,
        leverage: sizing.leverage,
        routeUsed: execRes.routeUsed,
        status: filledOid ? 'FILLED' : 'RESTING_MAKER',
        message: `Global Multi-Mercado (${candidate.sweepType}) -> ${targetSymbol} Post-Only Maker + TP/SL On-Chain (normalTpsl) OID ${filledOid || restingOid || 'OK'} vía ${execRes.routeUsed}`,
      });

      // Persist open trade to tactical memory & register bot CLOID/OID
      const mem = loadPersistedMemory();
      const oidNum = Number(filledOid || restingOid || 0);
      const finalSlDist = Math.abs(fillPx - effectiveSl) || fillPx * Math.max(0.01, (atrPct / 100) * 0.8);
      const takeProfit =
        takeProfit2 > 0
          ? takeProfit2
          : roundAdaptivePrice(side === 'LONG' ? fillPx + finalSlDist * 2.5 : fillPx - finalSlDist * 2.5);
      mem.botCloids = Array.from(new Set([...(mem.botCloids || []), cloid.toLowerCase()]));
      if (Number.isFinite(oidNum) && oidNum > 0) {
        mem.botOids = Array.from(new Set([...(mem.botOids || []), oidNum]));
      }
      mem.tradeHistory = [
        {
          id: `cloud_${cloid.slice(2, 12)}`,
          timestamp: Date.now(),
          symbol: targetSymbol,
          side,
          entryPrice: fillPx,
          margin: sizing.marginUsd,
          leverage: Math.min(ARES_RISK_CONFIG.maxLeverage, sizing.leverage),
          takeProfit,
          stopLoss: roundAdaptivePrice(effectiveSl),
          status: 'OPEN',
          strategyUsed: `Cloud 24/7 Multi-Mercado -> ${coin} (Post-Only Alo)`,
          reason: candidate.reason,
          protocol: 'HYPERLIQUID',
          txHash: `hl-oid-${filledOid || restingOid || cloid.slice(2, 10)}`,
          cloid: cloid.toLowerCase(),
          oid: Number.isFinite(oidNum) && oidNum > 0 ? oidNum : undefined,
          isBotSession: true,
          source: 'AUTONOMOUS_AI',
          sweepType: candidate.sweepType !== 'NONE' ? candidate.sweepType : `GLOBAL_${side}`,
        },
        ...mem.tradeHistory.slice(0, 199),
      ];
      savePersistedMemory(mem);
      this.refreshTrackedAccountState().catch(() => {});
    } catch (err: any) {
      this.recordCloudExecLog({
        id: `err_${Date.now()}`,
        timestamp: Date.now(),
        symbol: targetSymbol,
        side,
        cloid,
        mode: 'POST_ONLY_MAKER',
        price: this.mids[coin] || 0,
        marginUsdc: 0,
        leverage: ARES_RISK_CONFIG.maxLeverage,
        routeUsed: 'CLOUD_ERROR',
        status: 'REJECTED',
        message: err?.message || 'Error en ejecución cloud Post-Only',
      });
    } finally {
      this.inFlightCoins.delete(coin);
      this.inFlightCloids.delete(cloid);
    }
  }

  private recordCloudExecLog(ev: CloudExecutionEvent) {
    this.executionLogs = [ev, ...this.executionLogs.slice(0, 39)];
    this.broadcast('cloud_execution', ev);
  }
}

export const cloudSweepEngine = new CloudSweepEngine();
