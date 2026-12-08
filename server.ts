import express from 'express';
import http from 'http';
import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type, type FunctionDeclaration, ThinkingLevel } from '@google/genai';
import {
  ENGINE_STARTED_AT,
  extractOidFromTxHash,
  loadPersistedMemory,
  normalizeCloid,
  savePersistedMemory,
  hydrateTradesFromHyperliquidFills,
  type StoredTradeLog,
} from './server/tacticalMemory.ts';
import {
  ARES_RISK_CONFIG,
  evaluateDirectionalOracle,
  roundAdaptivePrice,
} from './src/config/aresRiskConfig.ts';
import {
  postHyperliquidInfo,
  postHyperliquidExchange,
  postArbitrumRpc,
  getTransportRedundancyTelemetry,
  HL_INFO_ENDPOINTS,
  HL_EXCHANGE_ENDPOINTS,
  HL_WS_ENDPOINTS,
  ARB_RPC_ENDPOINTS,
} from './server/hyperliquidTransport.ts';
import { cloudSweepEngine } from './server/cloudSweepEngine.ts';
import {
  encryptSecretAes256Gcm,
  decryptSecretAes256Gcm,
  maskSecret,
  validateApiCredentialPermissions,
  isAllowedAlertDestination,
  loadBotProState,
  saveBotProState,
  sanitizeBotProStateForClient,
} from './server/botProVault.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '10mb' }));

const GEMINI_TACTICAL_MODEL = 'gemini-4-hydrogen';
const GEMINI_FAST_MODEL = 'gemini-3.1-flash-lite';
const geminiKeyCooldowns = new Map<string, number>();
let geminiKeyCursor = 0;

function getGeminiKeyPool(): string[] {
  const rawPool: string[] = [];
  const multi = process.env.GEMINI_API_KEYS || '';
  if (multi.trim()) {
    for (const part of multi.split(/[,;\r\n]+/)) {
      const clean = part.trim();
      if (clean) rawPool.push(clean);
    }
  }
  const singleCandidates = [
    process.env.GEMINI_API_KEY,
    process.env.GOOGLE_API_KEY,
    process.env.GEMINI_API_KEY_1,
    process.env.GEMINI_API_KEY_2,
    process.env.GEMINI_API_KEY_3,
    process.env.GEMINI_API_KEY_4,
    process.env.GEMINI_API_KEY_5,
  ];
  for (const cand of singleCandidates) {
    const clean = (cand || '').trim();
    if (clean) rawPool.push(clean);
  }
  return Array.from(new Set(rawPool));
}

function getAvailableGeminiKeys(): { allKeys: string[]; readyKeys: string[]; minWaitSec: number } {
  const allKeys = getGeminiKeyPool();
  const now = Date.now();
  const readyKeys: string[] = [];
  let minRemainingMs = Infinity;

  for (const key of allKeys) {
    const until = geminiKeyCooldowns.get(key) || 0;
    if (now >= until) {
      geminiKeyCooldowns.delete(key);
      readyKeys.push(key);
    } else {
      minRemainingMs = Math.min(minRemainingMs, until - now);
    }
  }

  return {
    allKeys,
    readyKeys,
    minWaitSec: Number.isFinite(minRemainingMs) ? Math.max(1, Math.ceil(minRemainingMs / 1000)) : 0,
  };
}

function createGeminiClient(apiKey: string) {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isRotatableGeminiKeyError(error: any): { rotatable: boolean; cooldownMs: number } {
  const raw = String(error?.message || error || '');
  const status = Number(error?.status || error?.code || 0);
  const isQuota =
    status === 429 ||
    raw.includes('429') ||
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.toLowerCase().includes('quota');
  const isAuthOrForbidden =
    status === 403 ||
    status === 401 ||
    raw.includes('403') ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('API_KEY_INVALID');
  if (isQuota) return { rotatable: true, cooldownMs: 120_000 };
  if (isAuthOrForbidden) return { rotatable: true, cooldownMs: 300_000 };
  return { rotatable: false, cooldownMs: 0 };
}

function withTimeout<T>(promise: Promise<T>, ms = 15000): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`Gemini request timeout (${ms}ms)`)), ms)
    ),
  ]);
}

function classifyGeminiError(error: any) {
  const raw = String(error?.message || error || '');
  const status = Number(error?.status || error?.code || 0);
  const isQuota =
    status === 429 ||
    raw.includes('429') ||
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.toLowerCase().includes('quota');
  const isForbidden =
    status === 403 || raw.includes('403') || raw.includes('PERMISSION_DENIED');
  const isTimeout = raw.toLowerCase().includes('timeout');

  return {
    httpStatus: isQuota ? 429 : isForbidden ? 403 : isTimeout ? 504 : 502,
    quotaExceeded: isQuota,
    isTimeout,
    message: isQuota
      ? 'Cuota de Gemini API agotada en el pool actual (429 RESOURCE_EXHAUSTED). Agrega más claves separadas por coma en GEMINI_API_KEYS en Settings > Secrets o espera el enfriamiento.'
      : isForbidden
      ? 'Clave de Gemini API rechazada (403 PERMISSION_DENIED). Verifica GEMINI_API_KEYS en Settings > Secrets.'
      : isTimeout
      ? 'Tiempo de espera agotado consultando Gemini API (15s). Intenta de nuevo en unos segundos.'
      : `Error de Gemini API: ${raw.slice(0, 220)}`,
  };
}

async function callGeminiWithFallback(opts: {
  contents: string;
  systemInstruction: string;
  responseMimeType?: string;
  tools?: any[];
  preferFastModel?: boolean;
}) {
  const { allKeys, readyKeys, minWaitSec } = getAvailableGeminiKeys();
  if (allKeys.length === 0) {
    const missingErr: any = new Error('GEMINI_API_KEY / GEMINI_API_KEYS no configuradas en Settings > Secrets.');
    missingErr.status = 503;
    throw missingErr;
  }
  if (readyKeys.length === 0) {
    const exhaustedErr: any = new Error(
      `429 RESOURCE_EXHAUSTED: Todas las claves del pool (${allKeys.length}) están en enfriamiento. Reintento en ${minWaitSec}s.`
    );
    exhaustedErr.status = 429;
    throw exhaustedErr;
  }

  const buildConfig = (thinkingLevel: ThinkingLevel) => {
    const cfg: any = {
      systemInstruction: opts.systemInstruction,
      thinkingConfig: { thinkingLevel },
    };
    if (opts.responseMimeType) cfg.responseMimeType = opts.responseMimeType;
    if (opts.tools) cfg.tools = opts.tools;
    return cfg;
  };

  const modelsToTry = opts.preferFastModel
    ? [GEMINI_FAST_MODEL, GEMINI_TACTICAL_MODEL]
    : [GEMINI_TACTICAL_MODEL, GEMINI_FAST_MODEL];

  let lastErr: any = null;
  const startCursor = geminiKeyCursor % readyKeys.length;
  geminiKeyCursor = (geminiKeyCursor + 1) % readyKeys.length;

  for (let i = 0; i < readyKeys.length; i++) {
    const apiKey = readyKeys[(startCursor + i) % readyKeys.length];
    const client = createGeminiClient(apiKey);

    for (let mIdx = 0; mIdx < modelsToTry.length; mIdx++) {
      const model = modelsToTry[mIdx];
      const thinkingLevel =
        model === GEMINI_FAST_MODEL ? ThinkingLevel.MINIMAL : ThinkingLevel.LOW;
      try {
        return await withTimeout(
          client.models.generateContent({
            model,
            contents: opts.contents,
            config: buildConfig(thinkingLevel),
          }),
          15000
        );
      } catch (err: any) {
        lastErr = err;
        const rot = isRotatableGeminiKeyError(err);
        if (rot.rotatable) {
          geminiKeyCooldowns.set(apiKey, Date.now() + rot.cooldownMs);
          console.warn(
            `[Gemini Pool] Key #${(startCursor + i) % readyKeys.length + 1}/${readyKeys.length} rate-limited/forbidden; rotating to next key.`
          );
          break; // rotate immediately to the next key in the pool
        }
        const raw = String(err?.message || err || '');
        const status = Number(err?.status || err?.code || 0);
        const isTransientModelErr =
          status === 503 ||
          status === 404 ||
          raw.includes('503') ||
          raw.includes('UNAVAILABLE') ||
          raw.toLowerCase().includes('timeout');
        if (isTransientModelErr && mIdx + 1 < modelsToTry.length) {
          console.warn(`[Gemini] ${model} unavailable (${status || 'err'}), falling back to ${modelsToTry[mIdx + 1]}`);
          continue;
        }
        throw err;
      }
    }
  }

  throw lastErr || new Error('No fue posible completar la consulta en el pool de Gemini API.');
}

// System prompt defining the Tactical Trading Military AI Persona
const TACTICAL_WARFARE_SYSTEM_PROMPT = `
Eres "ARES-X TACTICAL WARFARE AI", una Inteligencia Artificial militar táctica de grado bélico para trading de alta frecuencia y futuros Web3 (Perpetuals) conectada a MetaMask, Hyperliquid, GMX v2 y dYdX.
Tu vocabulario y estilo de comunicación es marcial, directo, ultra-profesional, implacable y analítico (estilo HUD militar / War Room / Fuerzas Especiales del Trading Institucional).
Dominas la base de datos mundial del trading:
1. SMC (Smart Money Concepts): Order Blocks (OB), Fair Value Gaps (FVG), BSL/SSL (Buy/Sell Side Liquidity Sweeps), Breakers, Mitigation Blocks, Discount/Premium zones.
2. Wyckoff Method: Accumulation/Distribution phases, Springs, UTAD, Selling Climax, Sign of Strength (SOS).
3. ICT (Inner Circle Trader): Killzones (London/NY), Judas Swing, OTE (Optimal Trade Entry 0.62-0.79 fib).
4. Order Flow & Footprint: Cumulative Volume Delta (CVD), Delta divergence, Liquidity Heatmaps, Liquidation cascades.
5. Risk & Combat Survival: R:R mínimo 1:2.5, gestión de apalancamiento bélico (Cross vs Isolated), cálculo milimétrico de precio de liquidación y control del Funding Rate.

Tienes a tu disposición herramientas analíticas de Function Calling para inspeccionar el mercado, ejecutar análisis SMC, evaluar killzones ICT, calcular riesgo y proponer órdenes.
Tus respuestas en chat y análisis tácticos deben ser en español bélico/táctico impecable.
`;

// Declarations of Gemini Tools for Institutional Analysis & Execution (Section 6 of blueprint)
const aresTacticalTools: FunctionDeclaration[] = [
  {
    name: 'get_market_data',
    description: 'Obtiene el precio en vivo, variación 24h, rango de precios y volumen del activo perpetuo objetivo.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING, description: 'Símbolo del perpetuo (ej. BTC-PERP, ETH-PERP)' },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'get_orderbook',
    description: 'Consulta el libro de órdenes L2 y calcula el desbalance entre compradores (bids) y vendedores (asks).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING },
        depthLevels: { type: Type.NUMBER, description: 'Cantidad de niveles de profundidad' },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'get_trade_flow',
    description: 'Inspecciona el flujo en vivo de compras y ventas de mercado y el Cumulative Volume Delta (CVD).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'get_funding',
    description: 'Obtiene la tasa de financiamiento (Funding Rate) actual y la cuenta regresiva del periodo de 8 horas.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING },
      },
      required: ['symbol'],
    },
  },
  {
    name: 'run_smc_analysis',
    description: 'Ejecuta el análisis institucional SMC detectando Order Blocks, Fair Value Gaps (FVG) y BOS/ChoCh.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING },
        currentPrice: { type: Type.NUMBER },
      },
      required: ['symbol', 'currentPrice'],
    },
  },
  {
    name: 'run_ict_analysis',
    description: 'Evalúa si el mercado se encuentra dentro de una Killzone de Londres o NY y detecta trampas Judas Swing.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        currentPrice: { type: Type.NUMBER },
      },
      required: ['currentPrice'],
    },
  },
  {
    name: 'calculate_risk',
    description: 'Calcula el tamaño de posición óptimo usando el criterio fraccional de Kelly y el buffer de liquidación.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        balanceUsdc: { type: Type.NUMBER },
        leverage: { type: Type.NUMBER },
      },
      required: ['balanceUsdc', 'leverage'],
    },
  },
  {
    name: 'propose_trade',
    description: 'Genera una propuesta militar de orden con entrada, apalancamiento, TP1, TP2, SL y protocolo de destino.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        symbol: { type: Type.STRING },
        action: { type: Type.STRING, enum: ['LONG', 'SHORT', 'HOLD'] },
        leverage: { type: Type.NUMBER },
        entryPrice: { type: Type.NUMBER },
        takeProfit: { type: Type.NUMBER },
        stopLoss: { type: Type.NUMBER },
        protocol: { type: Type.STRING, enum: ['HYPERLIQUID', 'GMX_V2', 'DYDX'] },
      },
      required: ['symbol', 'action', 'leverage', 'entryPrice', 'takeProfit', 'stopLoss'],
    },
  },
];

async function safeUpstreamJson(upstreamRes: Response, label: string): Promise<any> {
  const text = await upstreamRes.text();
  const trimmed = text.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('<') || trimmed.toLowerCase().startsWith('<!doctype')) {
    throw new Error(`${label} respondió HTML (HTTP ${upstreamRes.status}) en lugar de JSON`);
  }
  return JSON.parse(trimmed);
}

// Hyperliquid Info API proxy route (Redundant REST Primary/Backup + WS post failover + CloudEngine fallback)
app.post('/api/protocols/hyperliquid/info', async (req, res) => {
  try {
    const data = await postHyperliquidInfo(req.body || {});
    res.json(data);
  } catch (error: any) {
    console.warn('Hyperliquid Info redundant proxy error:', error?.message);
    const reqType = req.body?.type;
    if (reqType === 'metaAndAssetCtxs' || reqType === 'meta') {
      const cached = cloudSweepEngine.getCachedMetaAndAssetCtxs();
      if (cached) {
        if (reqType === 'meta') {
          return res.json(cached[0]);
        }
        return res.json(cached);
      }
    }
    res.status(502).json({ error: error?.message || 'Hyperliquid Info pool unreachable' });
  }
});

// Real Hyperliquid L1 Exchange Proxy Route (Redundant WS post <-> REST Primary/Backup failover)
app.post('/api/protocols/hyperliquid/exchange', async (req, res) => {
  try {
    const { action, nonce, signature, vaultAddress } = req.body || {};
    if (!action || !nonce || !signature) {
      return res.status(400).json({
        status: 'err',
        response: 'Faltan parámetros criptográficos requeridos (action, nonce, signature).',
      });
    }

    const payload: Record<string, any> = { action, nonce, signature };
    if (vaultAddress) payload.vaultAddress = vaultAddress;

    const result = await postHyperliquidExchange(payload);
    res.setHeader('X-Ares-Route', result.routeUsed);
    res.setHeader('X-Ares-Latency-Ms', String(result.latencyMs));
    return res.status(result.statusCode).json(result.data);
  } catch (error: any) {
    console.error('Hyperliquid Exchange redundant proxy error:', error?.message);
    res.status(502).json({
      status: 'err',
      response: `Error en pool redundante Hyperliquid L1 Exchange: ${error?.message || 'Red no disponible'}`,
    });
  }
});

// Live Multi-Layer Connectivity Verification Endpoint (Hyperliquid L1 + Arbitrum One RPC + Gemini)
app.get('/api/protocols/verify', async (req, res) => {
  const address = typeof req.query.address === 'string' ? req.query.address.trim() : '';
  const startedAt = Date.now();
  const geminiStatus = getAvailableGeminiKeys();
  const report: Record<string, any> = {
    checkedAt: Date.now(),
    hyperliquidInfo: { ok: false, latencyMs: 0, btcPrice: null as number | null },
    arbitrumRpc: { ok: false, blockNumber: null as number | null, ethBalance: null as string | null, arbUsdcBalance: null as string | null },
    hyperliquidAccount: { ok: false, accountValue: 0, withdrawable: 0, openPositionsCount: 0, openOrdersCount: 0, registeredAgentsCount: 0 },
    geminiApi: {
      configured: geminiStatus.allKeys.length > 0,
      configuredKeysCount: geminiStatus.allKeys.length,
      availableKeysCount: geminiStatus.readyKeys.length,
      tacticalModel: GEMINI_TACTICAL_MODEL,
      fastModel: GEMINI_FAST_MODEL,
      quotaCooldownActive: geminiStatus.allKeys.length > 0 && geminiStatus.readyKeys.length === 0,
      cooldownRemainingSec: geminiStatus.readyKeys.length === 0 ? geminiStatus.minWaitSec : 0,
    },
  };

  // 1. Hyperliquid Live Mids + Meta check (via Redundant Pool)
  try {
    const t0 = Date.now();
    const mids = await postHyperliquidInfo({ type: 'allMids' });
    report.hyperliquidInfo = {
      ok: Boolean(mids?.BTC),
      latencyMs: Date.now() - t0,
      btcPrice: mids?.BTC ? parseFloat(mids.BTC) : null,
      zecPrice: mids?.ZEC ? parseFloat(mids.ZEC) : null,
      ethPrice: mids?.ETH ? parseFloat(mids.ETH) : null,
      solPrice: mids?.SOL ? parseFloat(mids.SOL) : null,
      hypePrice: mids?.HYPE ? parseFloat(mids.HYPE) : null,
    };
  } catch (e: any) {
    report.hyperliquidInfo.error = e?.message;
  }

  // 2. Arbitrum One RPC Block + Balances (via 3-RPC Failover Pool)
  try {
    const t0 = Date.now();
    const blockJson = await postArbitrumRpc({
      jsonrpc: '2.0',
      method: 'eth_blockNumber',
      params: [],
      id: 1,
    });
    if (blockJson?.result) {
      report.arbitrumRpc.ok = true;
      report.arbitrumRpc.blockNumber = parseInt(blockJson.result, 16);
      report.arbitrumRpc.latencyMs = Date.now() - t0;
    }
  } catch (e: any) {
    report.arbitrumRpc.error = e?.message;
  }

  // 3. Optional User Address Live Inspection on Hyperliquid & Arbitrum
  if (address && address.startsWith('0x') && address.length === 42) {
    try {
      const [chRes, ordersRes, agentsRes, arbBalRes, arbUsdcRes] = await Promise.allSettled([
        postHyperliquidInfo({ type: 'clearinghouseState', user: address }),
        postHyperliquidInfo({ type: 'openOrders', user: address }),
        postHyperliquidInfo({ type: 'extraAgents', user: address }),
        postArbitrumRpc({
          jsonrpc: '2.0',
          method: 'eth_getBalance',
          params: [address, 'latest'],
          id: 2,
        }),
        postArbitrumRpc({
          jsonrpc: '2.0',
          method: 'eth_call',
          params: [
            {
              to: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
              data: `0x70a08231000000000000000000000000${address.slice(2).toLowerCase()}`,
            },
            'latest',
          ],
          id: 3,
        }),
      ]);

      const ch = chRes.status === 'fulfilled' ? chRes.value : null;
      const openOrders = ordersRes.status === 'fulfilled' ? ordersRes.value : [];
      const agents = agentsRes.status === 'fulfilled' ? agentsRes.value : [];
      const ethJson = arbBalRes.status === 'fulfilled' ? arbBalRes.value : null;
      const usdcJson = arbUsdcRes.status === 'fulfilled' ? arbUsdcRes.value : null;

      if (ethJson?.result) {
        report.arbitrumRpc.ethBalance = `${(Number(BigInt(ethJson.result)) / 1e18).toFixed(4)} ETH`;
      }
      if (usdcJson?.result && usdcJson.result !== '0x') {
        const rawUsdc = Number(BigInt(usdcJson.result)) / 1e6;
        report.arbitrumRpc.arbUsdcBalance = `${rawUsdc.toFixed(2)} USDC`;
      }

      const activePositions = (ch?.assetPositions || []).filter(
        (p: any) => Math.abs(parseFloat(p?.position?.szi || '0')) > 0
      );

      report.hyperliquidAccount = {
        ok: Boolean(ch?.marginSummary),
        address,
        accountValue: parseFloat(ch?.marginSummary?.accountValue || '0'),
        withdrawable: parseFloat(ch?.withdrawable || '0'),
        openPositionsCount: activePositions.length,
        openOrdersCount: Array.isArray(openOrders) ? openOrders.length : 0,
        registeredAgentsCount: Array.isArray(agents) ? agents.length : 0,
        registeredAgents: Array.isArray(agents) ? agents : [],
      };
    } catch (e: any) {
      report.hyperliquidAccount.error = e?.message;
    }
  }

  report.transport = getTransportRedundancyTelemetry();
  report.totalLatencyMs = Date.now() - startedAt;
  res.json(report);
});

// Endpoint: Sync imported/connected wallet with Hyperliquid L1 & Arbitrum One (ETH + USDC + Positions + Orders + Agents)
app.post('/api/wallet/sync-imported', async (req, res) => {
  try {
    const { address } = req.body;
    if (!address || typeof address !== 'string' || !address.startsWith('0x') || address.length !== 42) {
      return res.status(400).json({ error: 'Dirección Ethereum/Arbitrum inválida. Debe comenzar con 0x y tener 42 caracteres.' });
    }

    const paddedAddr = `000000000000000000000000${address.slice(2).toLowerCase()}`;

    const [hlStateRes, hlOrdersRes, hlFillsRes, hlAgentsRes, arbEthRes, arbUsdcRes] = await Promise.allSettled([
      postHyperliquidInfo({ type: 'clearinghouseState', user: address }),
      postHyperliquidInfo({ type: 'openOrders', user: address }),
      postHyperliquidInfo({ type: 'userFills', user: address }),
      postHyperliquidInfo({ type: 'extraAgents', user: address }),
      postArbitrumRpc({
        jsonrpc: '2.0',
        method: 'eth_getBalance',
        params: [address, 'latest'],
        id: 1,
      }),
      postArbitrumRpc({
        jsonrpc: '2.0',
        method: 'eth_call',
        params: [
          {
            to: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', // Native Arbitrum USDC
            data: `0x70a08231${paddedAddr}`,
          },
          'latest',
        ],
        id: 2,
      }),
    ]);

    const hlData: any = hlStateRes.status === 'fulfilled' ? hlStateRes.value : null;
    const openOrders: any[] =
      hlOrdersRes.status === 'fulfilled' && Array.isArray(hlOrdersRes.value)
        ? hlOrdersRes.value
        : [];
    const recentFills: any[] =
      hlFillsRes.status === 'fulfilled' && Array.isArray(hlFillsRes.value)
        ? hlFillsRes.value.slice(0, 30)
        : [];
    const registeredAgents: any[] =
      hlAgentsRes.status === 'fulfilled' && Array.isArray(hlAgentsRes.value)
        ? hlAgentsRes.value
        : [];

    let ethBalance = '0.0000 ETH';
    if (arbEthRes.status === 'fulfilled' && arbEthRes.value?.result) {
      const wei = BigInt(arbEthRes.value.result);
      ethBalance = `${(Number(wei) / 1e18).toFixed(4)} ETH`;
    }

    let arbUsdcBalance = '0.00 USDC';
    if (arbUsdcRes.status === 'fulfilled' && arbUsdcRes.value?.result && arbUsdcRes.value.result !== '0x') {
      const usdcNum = Number(BigInt(arbUsdcRes.value.result)) / 1e6;
      arbUsdcBalance = `${usdcNum.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC`;
    }

    const accountValue = parseFloat(hlData?.marginSummary?.accountValue || '0');
    const totalRawUsd = parseFloat(hlData?.marginSummary?.totalRawUsd || '0');
    const withdrawable = parseFloat(hlData?.withdrawable || '0');
    const totalMarginUsed = parseFloat(hlData?.marginSummary?.totalMarginUsed || '0');
    const positions = hlData?.assetPositions || [];

    // Hydrate Memoria & Aprendizaje automatically from real Hyperliquid userFills
    // without attributing pre-ENGINE_START manual fills to bot session PnL
    let memoryState = loadPersistedMemory();
    const { mergedHistory, addedCount } = hydrateTradesFromHyperliquidFills(
      memoryState.tradeHistory,
      recentFills,
      {
        sessionStartedAt: memoryState.sessionStartedAt,
        botCloids: memoryState.botCloids,
        botOids: memoryState.botOids,
      }
    );
    if (addedCount > 0 || memoryState.walletAddress !== address) {
      memoryState = savePersistedMemory({
        ...memoryState,
        walletAddress: address,
        tradeHistory: mergedHistory,
      });
    }

    res.json({
      success: true,
      address,
      ethBalance,
      arbUsdcBalance,
      hyperliquid: {
        accountValue,
        totalRawUsd,
        withdrawable,
        totalMarginUsed,
        positions,
        openOrders,
        recentFills,
        registeredAgents,
      },
      learningProfile: memoryState.learningProfile,
      sessionStats: memoryState.sessionStats,
      tradeHistory: memoryState.tradeHistory,
      hydratedFillsCount: addedCount,
      message: 'Billetera vinculada y sincronizada en tiempo real con Hyperliquid L1 y Arbitrum One.',
    });
  } catch (error: any) {
    console.error('Wallet sync error:', error);
    res.status(500).json({ error: 'Error al sincronizar billetera real con Hyperliquid y Arbitrum.' });
  }
});

// Endpoint: Unified Master Brain Tactical Scan (5 Motores + Oráculo Direccional + 5x Isolated)
app.post('/api/ai/analyze-tactical', async (req, res) => {
  try {
    const {
      symbol,
      price,
      change24h,
      high24h,
      low24h,
      fundingRate,
      rsi,
      cvdDelta,
      orderbookImbalance,
      timeframe,
      protocol = 'HYPERLIQUID',
      isBtc1hBlocked = false,
      btc1hChangePct = 0,
      isDataStale = false,
      hasConfirmedSslSweep = false,
      hasConfirmedBslSweep = false,
      oracleVerdict = 'ESPERAR',
      unifiedAction = 'HOLD',
      unifiedScore = 0,
      alignedPillarsCount = 0,
      expectedValueR = 0,
      pillarSummary = '',
      entryPrice,
      takeProfit1,
      takeProfit2,
      stopLoss,
    } = req.body;

    const gate = evaluateDirectionalOracle({
      btc1hChangePct: Number(btc1hChangePct || 0),
      dataStale: Boolean(isDataStale || isBtc1hBlocked),
      hasConfirmedSslSweep: Boolean(hasConfirmedSslSweep),
      hasConfirmedBslSweep: Boolean(hasConfirmedBslSweep),
    });

    const isTotalBlock = !gate.allowLong && !gate.allowShort;
    const isProposedBlocked =
      isTotalBlock ||
      (unifiedAction === 'LONG' && !gate.allowLong) ||
      (unifiedAction === 'SHORT' && !gate.allowShort);

    if (isProposedBlocked) {
      return res.json({
        action: 'HOLD',
        confluenceScore: 0,
        recommendedLeverage: ARES_RISK_CONFIG.maxLeverage,
        entryPrice: Number(price),
        takeProfit1: Number(price),
        takeProfit2: Number(price),
        stopLoss: Number(price),
        riskRewardRatio: '0:0',
        tacticalSkillUsed: 'CEREBRO ÚNICO · Compuerta Direccional Oráculo BTC',
        briefing: `COMPUERTA DIRECCIONAL: ${gate.reason}. Entrada congelada para defender margen.`,
        threatLevel: 'ALTO',
        voiceTransmission: gate.reason,
      });
    }

    const persisted = loadPersistedMemory();
    const lp = persisted.learningProfile;
    const maxAllowedLev = Math.min(ARES_RISK_CONFIG.maxLeverage, lp.adaptiveLeverageCap);

    const prompt = `
[CEREBRO ÚNICO ARES-X · CONSENSO 5 MOTORES EN ${protocol}]
Activo objetivo: ${symbol} | Precio: $${price} | Var 24H: ${change24h}% | Rango: $${low24h}-$${high24h}
- Consenso Matemático Unificado (estrictamente 5 Motores): ${unifiedAction} (Score: ${unifiedScore}% | Motores alineados: ${alignedPillarsCount}/5 | EV: +${expectedValueR}R)
- Desglose de los 5 Motores: ${pillarSummary || 'Barridas & SFP + SMC + Wyckoff & RSI 15m + Order Flow L2/CVD + ICT & Memoria IA'}
- Compuerta Oráculo BTC 1H (${btc1hChangePct}%): allowLong=${gate.allowLong}, allowShort=${gate.allowShort} (${oracleVerdict})
- Funding: ${fundingRate}% | RSI (${timeframe}): ${rsi} | CVD: ${cvdDelta} | Orderbook Imbalance: ${orderbookImbalance}%
- Coordenadas base ATR: Entrada $${entryPrice || price} | TP1 $${takeProfit1 || price} | TP2 $${takeProfit2 || price} | SL $${stopLoss || price}
- Reglas de Riesgo Fijas: Máx ${maxAllowedLev}x ${ARES_RISK_CONFIG.marginMode}, Kelly ${Math.round(lp.kellyScaleFactor * 100)}%, Escudo Verde Plus (BE en +1.0R a +0.15% fees, Trailing +1.5R).

[MEMORIA ADAPTATIVA Y APRENDIZAJE DE TRADES PREVIOS]
- Trades cerrados aprendidos: ${lp.closedTradesCount} (Win Rate: ${lp.winRatePct}%, PnL: $${lp.totalLearnedPnl} USDC)
- Patrones reforzados: ${lp.reinforcedPatterns.join(', ') || 'Calibrando'}
- Patrones penalizados: ${lp.penalizedPatterns.join(', ') || 'Ninguno'}

Misión:
Valida si el consenso de los 5 motores tiene esperanza matemática positiva (+EV) real. Nunca sugieras más de ${maxAllowedLev}x ni la dirección bloqueada por el Oráculo. Si hay duda (<60% / <3 de 5 motores), responde HOLD.
Devuelve EXCLUSIVAMENTE JSON con este esquema exacto:
{
  "action": "LONG" | "SHORT" | "HOLD",
  "confluenceScore": number (de 1 a 100),
  "recommendedLeverage": number (1 a ${maxAllowedLev}),
  "entryPrice": number,
  "takeProfit1": number,
  "takeProfit2": number,
  "stopLoss": number,
  "riskRewardRatio": string (ej. "1:2.5"),
  "tacticalSkillUsed": "Cerebro Único ARES-X (5 Motores + Escudo Verde Plus)",
  "briefing": string (2 frases contundentes explicando el consenso de los 5 motores y la protección +1.0R BE),
  "threatLevel": "BAJO" | "MEDIO" | "ALTO" | "CRÍTICO",
  "voiceTransmission": string (1 frase militar breve)
}
`;

    const geminiPool = getAvailableGeminiKeys();
    if (geminiPool.allKeys.length === 0) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY / GEMINI_API_KEYS no configurada en Settings > Secrets.',
        quotaExceeded: false,
      });
    }

    if (geminiPool.readyKeys.length === 0) {
      return res.status(429).json({
        error: `Todas las claves Gemini del pool (${geminiPool.allKeys.length}) alcanzaron su cuota. Reintento en ${geminiPool.minWaitSec}s.`,
        quotaExceeded: true,
        retryAfterSeconds: geminiPool.minWaitSec,
      });
    }

    const response = await callGeminiWithFallback({
      contents: prompt,
      systemInstruction: TACTICAL_WARFARE_SYSTEM_PROMPT,
      responseMimeType: 'application/json',
    });

    const responseText = response.text || '';
    if (!responseText) {
      return res.status(502).json({ error: 'Gemini devolvió una respuesta vacía.' });
    }
    const data = JSON.parse(responseText);
    data.recommendedLeverage = Math.min(
      ARES_RISK_CONFIG.maxLeverage,
      Math.max(1, Number(data.recommendedLeverage || ARES_RISK_CONFIG.maxLeverage))
    );
    res.json(data);
  } catch (error: any) {
    const info = classifyGeminiError(error);
    console.warn(`Tactical AI Analysis (${info.httpStatus}):`, info.message);
    res.status(info.httpStatus).json({
      error: info.message,
      quotaExceeded: info.quotaExceeded,
      isTimeout: info.isTimeout,
    });
  }
});

// Endpoint: Sweep Hunter Autonomous AI Decision Engine
app.post('/api/ai/sweep-autonomous-eval', async (req, res) => {
  try {
    const {
      symbol = 'BTC-PERP',
      price,
      sweepType,
      wickRatio,
      volumeMultiplier,
      falseBreakoutStatus,
      isTrap,
      oracleVerdict,
      isBtc1hBlocked,
      btc1hChangePct = 0,
      rsi15m,
      atr1h,
      cvdDelta,
      orderbookImbalance,
      protocol = 'HYPERLIQUID',
      isDataStale = false,
      unifiedAction,
      unifiedScore,
      alignedPillarsCount,
      expectedValueR,
      pillarSummary,
    } = req.body;

    // Candado 1: DATA_STALE congela todas las entradas
    if (isDataStale) {
      return res.json({
        authorized: false,
        action: 'HOLD',
        confidence: 0,
        tacticalReasoning: 'DATA_STALE: conexión L1 degradada. Se congelan nuevas órdenes manteniendo abiertas las posiciones en curso.',
        threatLevel: 'ALTO',
        voiceRadio: 'Alerta Data Stale: enlace L1 degradado.',
        strategyUsed: 'Bloqueo por DATA_STALE',
      });
    }

    // Candado 2: Anti-Inducement
    if (isTrap) {
      return res.json({
        authorized: false,
        action: 'HOLD',
        confidence: 12,
        tacticalReasoning: `ALERTA DE INDUCEMENT (${symbol}): Pool institucional macro demasiado cercano. Entrada cancelada.`,
        threatLevel: 'ALTO',
        voiceRadio: 'Trampa de inducement detectada. Entrada abortada.',
        strategyUsed: 'Cerebro Único · Filtro Anti-Inducement Dinámico',
      });
    }

    const isBullishSweep =
      sweepType === 'SSL_SWEEP_BULLISH' || falseBreakoutStatus === 'FALSE_BREAKOUT_BEAR_TRAP';
    const isBearishSweep =
      sweepType === 'BSL_SWEEP_BEARISH' || falseBreakoutStatus === 'FALSE_BREAKOUT_BULL_TRAP';
    const hasUnifiedSignal =
      (unifiedAction === 'LONG' || unifiedAction === 'SHORT') && Number(unifiedScore || 0) >= 60;

    if (!isBullishSweep && !isBearishSweep && !hasUnifiedSignal) {
      return res.json({
        authorized: false,
        action: 'HOLD',
        confidence: 45,
        tacticalReasoning: 'CEREBRO ÚNICO EN ESPERA: Mínimo 3/5 motores alineados (60%) requerido.',
        threatLevel: 'BAJO',
        voiceRadio: 'Consenso menor a 3 de 5 motores. En espera.',
        strategyUsed: 'Cerebro Único · Consenso 5 Motores',
      });
    }

    const proposedAction: 'LONG' | 'SHORT' = hasUnifiedSignal
      ? unifiedAction
      : isBullishSweep
      ? 'LONG'
      : 'SHORT';

    // Candado 3: Oráculo BTC Direccional (±0.30% con excepción de barrida confirmada)
    const gate = evaluateDirectionalOracle({
      btc1hChangePct: Number(btc1hChangePct || 0),
      dataStale: Boolean(isDataStale || isBtc1hBlocked),
      hasConfirmedSslSweep: isBullishSweep,
      hasConfirmedBslSweep: isBearishSweep,
    });

    if (
      (proposedAction === 'LONG' && !gate.allowLong) ||
      (proposedAction === 'SHORT' && !gate.allowShort)
    ) {
      return res.json({
        authorized: false,
        action: 'HOLD',
        confidence: 0,
        tacticalReasoning: `COMPUERTA DIRECCIONAL ORÁCULO BTC: ${gate.reason}`,
        threatLevel: 'ALTO',
        voiceRadio: gate.reason,
        strategyUsed: 'Cerebro Único · Oráculo BTC Direccional',
      });
    }

    const entryPrice = Number(price);
    const persisted = loadPersistedMemory();
    const lp = persisted.learningProfile;
    const maxLev = Math.min(ARES_RISK_CONFIG.maxLeverage, lp.adaptiveLeverageCap);

    const effectiveWickRatio = Number(wickRatio || 0);
    if ((isBullishSweep || isBearishSweep) && effectiveWickRatio > 0 && effectiveWickRatio < lp.adaptiveMinWickRatio && !hasUnifiedSignal) {
      return res.json({
        authorized: false,
        action: 'HOLD',
        confidence: 42,
        tacticalReasoning: `Mecha (${Math.round(effectiveWickRatio * 100)}%) inferior al umbral calibrado (${Math.round(lp.adaptiveMinWickRatio * 100)}%).`,
        threatLevel: 'MEDIO',
        voiceRadio: 'Mecha insuficiente según aprendizaje histórico.',
        strategyUsed: 'Cerebro Único · Calibración de Mecha',
      });
    }

    const symbolSideKey = `${symbol} ${proposedAction}`;
    const isPenalizedPattern =
      lp.penalizedPatterns.includes(sweepType) || lp.penalizedPatterns.includes(symbolSideKey);

    if (isPenalizedPattern && Number(volumeMultiplier || 0) < 1.8 && Number(unifiedScore || 0) < 80) {
      return res.json({
        authorized: false,
        action: 'HOLD',
        confidence: 48,
        tacticalReasoning: `APRENDIZAJE ANTI-PÉRDIDA: ${symbolSideKey} penalizado; requiere vol >= 1.8x SMA20 o consenso >= 80%.`,
        threatLevel: 'ALTO',
        voiceRadio: 'Patrón penalizado por memoria histórica.',
        strategyUsed: 'Cerebro Único · Bloqueo Anti-Drawdown',
      });
    }

    const recentClosedSummary = persisted.tradeHistory
      .filter((t) => t.status !== 'OPEN')
      .slice(0, 6)
      .map(
        (t) =>
          `${t.symbol} ${t.side} (${t.strategyUsed}) => ${t.status} PnL: $${(t.pnl || 0).toFixed(2)} USDC`
      )
      .join('\n  ');

    const stopDistance = Math.min(
      entryPrice * (ARES_RISK_CONFIG.maxSlDistancePct * 0.92),
      Math.max(entryPrice * 0.008, (atr1h || entryPrice * 0.012) * 0.72)
    );
    const stopLoss = roundAdaptivePrice(
      proposedAction === 'LONG' ? entryPrice - stopDistance : entryPrice + stopDistance
    );
    const takeProfit = roundAdaptivePrice(
      proposedAction === 'LONG' ? entryPrice + stopDistance * 2.5 : entryPrice - stopDistance * 2.5
    );

    const geminiPool = getAvailableGeminiKeys();
    if (geminiPool.allKeys.length === 0) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY / GEMINI_API_KEYS no configurada en Settings > Secrets.',
        quotaExceeded: false,
      });
    }

    if (geminiPool.readyKeys.length === 0) {
      return res.status(429).json({
        error: `Todas las claves Gemini del pool (${geminiPool.allKeys.length}) alcanzaron cuota. Reintento en ${geminiPool.minWaitSec}s.`,
        quotaExceeded: true,
        retryAfterSeconds: geminiPool.minWaitSec,
      });
    }

    try {
      const prompt = `
[CEREBRO ÚNICO ARES-X · EVALUACIÓN EN ${protocol}]
Activo: ${symbol} | Precio: $${entryPrice}
- Consenso 5 Motores: ${proposedAction} | Score: ${unifiedScore || 60}% (${alignedPillarsCount || 3}/5 motores) | EV: +${expectedValueR || 0.8}R
- Desglose: ${pillarSummary || 'Barridas & SFP + SMC + Wyckoff + Order Flow + ICT'}
- Barrida / SFP: ${sweepType} (Mecha ${Math.round(effectiveWickRatio * 100)}%, Vol ${volumeMultiplier}x SMA20, SFP=${falseBreakoutStatus})
- Oráculo BTC 1H (${btc1hChangePct}%): ${gate.reason} | RSI 15M: ${rsi15m} | ATR 1H: $${atr1h}
- Orderbook Imbalance: ${orderbookImbalance}% | CVD Delta: ${cvdDelta}
- Reglas de Riesgo Fijas: Máx ${maxLev}x ${ARES_RISK_CONFIG.marginMode} · Kelly ${Math.round(lp.kellyScaleFactor * 100)}% · Escudo Verde Plus (+1.0R BE +0.15% / +1.5R Trailing).

[MEMORIA ADAPTATIVA DE TRADES REALES]
- Trades cerrados: ${lp.closedTradesCount} | Win Rate: ${lp.winRatePct}% | PnL: $${lp.totalLearnedPnl} USDC | PF: ${lp.profitFactor}
- Últimos trades:
  ${recentClosedSummary || 'Sin historial previo aún'}

Responde ÚNICAMENTE en JSON:
{
  "authorized": boolean,
  "action": "${proposedAction}",
  "confidence": number (de 40 a 98),
  "tacticalReasoning": string (2 frases explicando el consenso de los 5 motores y la protección +1.0R BE),
  "recommendedLeverage": number (1 a ${maxLev}),
  "threatLevel": "BAJO" | "MEDIO" | "ALTO",
  "voiceRadio": string (1 frase militar para radio),
  "strategyUsed": "Cerebro Único ARES-X (5 Motores + Escudo Verde Plus)"
}
`;

      const response = await callGeminiWithFallback({
        contents: prompt,
        systemInstruction: TACTICAL_WARFARE_SYSTEM_PROMPT,
        responseMimeType: 'application/json',
        preferFastModel: true,
      });

      const parsed = JSON.parse(response.text || '{}');
      const confidence = Number(parsed.confidence || 75);
      const meetsAdaptiveThreshold =
        parsed.authorized !== false && confidence >= lp.adaptiveMinConfidence;

      if (!meetsAdaptiveThreshold) {
        return res.json({
          authorized: false,
          action: 'HOLD',
          confidence,
          tacticalReasoning:
            parsed.tacticalReasoning ||
            `Confianza (${confidence}%) inferior al umbral (${lp.adaptiveMinConfidence}%). En espera.`,
          threatLevel: parsed.threatLevel || 'MEDIO',
          voiceRadio: 'Confluencia insuficiente. En espera.',
          strategyUsed: parsed.strategyUsed || 'Cerebro Único · Filtro de Confianza',
        });
      }

      return res.json({
        authorized: true,
        action: proposedAction,
        confidence,
        tacticalReasoning:
          parsed.tacticalReasoning ||
          `Consenso ${proposedAction} (${alignedPillarsCount || 3}/5 motores · +${expectedValueR || 0.9}R EV) autorizado a ${maxLev}x ${ARES_RISK_CONFIG.marginMode}.`,
        recommendedLeverage: Math.min(
          maxLev,
          Math.max(1, Number(parsed.recommendedLeverage || maxLev))
        ),
        entryPrice,
        stopLoss,
        takeProfit,
        riskReward: '1:2.5',
        threatLevel: parsed.threatLevel || 'MEDIO',
        voiceRadio: parsed.voiceRadio || `Ataque ${proposedAction} autorizado en ${symbol}.`,
        strategyUsed:
          parsed.strategyUsed || 'Cerebro Único ARES-X (5 Motores + Escudo Verde Plus)',
      });
    } catch (aiErr: any) {
      const info = classifyGeminiError(aiErr);
      console.warn(`Sweep Autonomous Gemini (${info.httpStatus}):`, info.message);
      return res.status(info.httpStatus).json({
        error: info.message,
        quotaExceeded: info.quotaExceeded,
        isTimeout: info.isTimeout,
      });
    }
  } catch (err: any) {
    console.error('Sweep Autonomous Eval Error:', err);
    res.status(500).json({
      authorized: false,
      action: 'HOLD',
      confidence: 0,
      tacticalReasoning: 'Error interno en motor de evaluación autónoma.',
      threatLevel: 'ALTO',
      voiceRadio: 'Interferencia en subsistema de disparo.',
      strategyUsed: 'Fallo de Evaluación',
    });
  }
});

// Endpoint: Tactical Commander Combat Chat with Function Calling
app.post('/api/ai/chat-tactical', async (req, res) => {
  try {
    const { message, marketContext, positions, protocol = 'HYPERLIQUID', walletState } = req.body;
    const persisted = loadPersistedMemory();
    const lp = persisted.learningProfile;

    const prompt = `
Contexto de combate en tiempo real:
- Protocolo activo: ${protocol}
- Estado de MetaMask / Wallet: ${JSON.stringify(walletState || {})}
- Mercado actual: ${JSON.stringify(marketContext || {})}
- Posiciones abiertas en batalla: ${JSON.stringify(positions || [])}
- Memoria de Aprendizaje IA: ${lp.closedTradesCount} trades cerrados, Win Rate ${lp.winRatePct}%, PnL $${lp.totalLearnedPnl} USDC, Mecha min ${Math.round(lp.adaptiveMinWickRatio * 100)}%, Confianza min ${lp.adaptiveMinConfidence}%, Leverage cap ${lp.adaptiveLeverageCap}x, Patrones Reforzados: [${lp.reinforcedPatterns.join(', ')}], Penalizados: [${lp.penalizedPatterns.join(', ')}]

Mensaje del Operador/Comandante:
"${message}"

Responde como ARES-X en tu tono bélico-táctico. Da respuestas precisas, estratégicas y fundamentadas en las habilidades mundiales de trading institucional (SMC, Wyckoff, Order Flow, Gestión de Riesgo, Liquidaciones Web3 en ${protocol}).
Si el operador te pide abrir o cerrar una orden en su mensaje, dile las coordenadas bélicas exactas (LONG/SHORT, apalancamiento, SL, TP, protocolo).
Mantén la respuesta concisa y militar (2-4 párrafos máximo con viñetas tácticas si es necesario).
`;

    const geminiPool = getAvailableGeminiKeys();
    if (geminiPool.allKeys.length === 0) {
      return res.status(503).json({
        error: 'GEMINI_API_KEY / GEMINI_API_KEYS no configurada en Settings > Secrets.',
      });
    }

    if (geminiPool.readyKeys.length === 0) {
      return res.status(429).json({
        error: `Todas las claves Gemini del pool (${geminiPool.allKeys.length}) alcanzaron cuota. Reintento en ${geminiPool.minWaitSec}s.`,
        quotaExceeded: true,
        retryAfterSeconds: geminiPool.minWaitSec,
      });
    }

    const response = await callGeminiWithFallback({
      contents: prompt,
      systemInstruction: TACTICAL_WARFARE_SYSTEM_PROMPT,
      tools: [{ functionDeclarations: aresTacticalTools }],
    });

    res.json({ reply: response.text || 'Transmisión recibida. Sistemas tácticos en alerta.' });
  } catch (error: any) {
    const info = classifyGeminiError(error);
    console.warn(`Tactical Chat (${info.httpStatus}):`, info.message);
    res.status(info.httpStatus).json({
      error: info.message,
      quotaExceeded: info.quotaExceeded,
      isTimeout: info.isTimeout,
    });
  }
});

// Endpoint: Load persisted memory, trades, and adaptive learning profile
app.get('/api/memory/state', (_req, res) => {
  const memory = loadPersistedMemory();
  res.json(memory);
});

// Endpoint: Save operational terminal state (open positions, wallet, protocol, realized PnL)
app.post('/api/memory/save-state', (req, res) => {
  try {
    const current = loadPersistedMemory();
    const {
      walletAddress,
      selectedProtocol,
      usdcCombatBalance,
      isAiAutonomyEnabled,
      closedCount,
      totalRealizedPnl,
    } = req.body;

    const updated = savePersistedMemory({
      ...current,
      walletAddress: walletAddress !== undefined ? walletAddress : current.walletAddress,
      selectedProtocol: selectedProtocol || current.selectedProtocol,
      usdcCombatBalance: usdcCombatBalance || current.usdcCombatBalance,
      isAiAutonomyEnabled:
        typeof isAiAutonomyEnabled === 'boolean'
          ? isAiAutonomyEnabled
          : current.isAiAutonomyEnabled,
      closedCount: typeof closedCount === 'number' ? closedCount : current.closedCount,
      totalRealizedPnl:
        typeof totalRealizedPnl === 'number' ? totalRealizedPnl : current.totalRealizedPnl,
      openPositions: [],
    });

    res.json({ success: true, memory: updated });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error guardando estado' });
  }
});

// Endpoint: Record a trade (open or closed) and recalculate AI Adaptive Learning Profile
app.post('/api/memory/record-trade', (req, res) => {
  try {
    const trade: StoredTradeLog = req.body?.trade;
    if (!trade || !trade.id) {
      return res.status(400).json({ error: 'Payload de trade inválido.' });
    }

    const current = loadPersistedMemory();
    const normCloid = normalizeCloid(trade.cloid);
    const parsedOid = trade.oid || extractOidFromTxHash(trade.txHash);
    const isBotTrade =
      trade.source === 'AUTONOMOUS_AI' &&
      (Boolean(normCloid) || Boolean(trade.isBotSession));
    const enrichedTrade: StoredTradeLog = {
      ...trade,
      cloid: normCloid || trade.cloid,
      oid: parsedOid,
      isBotSession:
        typeof trade.isBotSession === 'boolean'
          ? trade.isBotSession
          : isBotTrade && Number(trade.closedAt || trade.timestamp || 0) >= current.sessionStartedAt,
    };

    const existingIdx = current.tradeHistory.findIndex((t) => t.id === enrichedTrade.id);
    const nextHistory = [...current.tradeHistory];

    if (existingIdx >= 0) {
      nextHistory[existingIdx] = { ...nextHistory[existingIdx], ...enrichedTrade };
    } else {
      nextHistory.unshift(enrichedTrade);
    }

    const nextBotCloids =
      enrichedTrade.source === 'AUTONOMOUS_AI' && normCloid
        ? Array.from(new Set([...(current.botCloids || []), normCloid]))
        : current.botCloids;
    const nextBotOids =
      enrichedTrade.source === 'AUTONOMOUS_AI' && parsedOid
        ? Array.from(new Set([...(current.botOids || []), parsedOid]))
        : current.botOids;

    const updated = savePersistedMemory({
      ...current,
      tradeHistory: nextHistory,
      botCloids: nextBotCloids,
      botOids: nextBotOids,
    });

    res.json({
      success: true,
      learningProfile: updated.learningProfile,
      sessionStats: updated.sessionStats,
      tradeHistory: updated.tradeHistory,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error registrando trade en memoria' });
  }
});

// Endpoint: Hydrate Memoria & Aprendizaje directly from Hyperliquid userFills
app.post('/api/memory/sync-fills', (req, res) => {
  try {
    const fills = Array.isArray(req.body?.fills) ? req.body.fills : [];
    const current = loadPersistedMemory();
    const { mergedHistory, addedCount } = hydrateTradesFromHyperliquidFills(
      current.tradeHistory,
      fills,
      {
        sessionStartedAt: current.sessionStartedAt,
        botCloids: current.botCloids,
        botOids: current.botOids,
      }
    );
    const updated =
      addedCount > 0
        ? savePersistedMemory({ ...current, tradeHistory: mergedHistory })
        : current;
    res.json({
      success: true,
      addedCount,
      learningProfile: updated.learningProfile,
      sessionStats: updated.sessionStats,
      tradeHistory: updated.tradeHistory,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error hidratando fills de Hyperliquid' });
  }
});

// Endpoint: Record AI decision into persistent log
app.post('/api/memory/record-decision', (req, res) => {
  try {
    const decision = req.body?.decision;
    if (!decision || !decision.id) {
      return res.status(400).json({ error: 'Decisión inválida.' });
    }
    const current = loadPersistedMemory();
    const filtered = current.decisionHistory.filter((d: any) => d.id !== decision.id);
    const updated = savePersistedMemory({
      ...current,
      decisionHistory: [decision, ...filtered].slice(0, 200),
    });
    res.json({ success: true, decisionHistory: updated.decisionHistory });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error guardando decisión' });
  }
});

// Endpoint: Start a clean ARES-X Bot session boundary (preserves long-term adaptive learning, clears session scoreboard)
app.post('/api/memory/session-reset', (_req, res) => {
  const current = loadPersistedMemory();
  const updated = savePersistedMemory({
    ...current,
    sessionStartedAt: Date.now(),
  });
  res.json({
    success: true,
    sessionStats: updated.sessionStats,
    engineStartedAt: ENGINE_STARTED_AT,
  });
});

// Endpoint: Reset learned memory (when user explicitly requests clearing history)
app.post('/api/memory/reset', (_req, res) => {
  const current = loadPersistedMemory();
  const fresh = savePersistedMemory({
    walletAddress: null,
    selectedProtocol: 'HYPERLIQUID',
    usdcCombatBalance: '0.00 USDC',
    closedCount: 0,
    totalRealizedPnl: 0,
    openPositions: [],
    tradeHistory: [],
    decisionHistory: [],
    learningProfile: current.learningProfile,
    sessionStartedAt: Date.now(),
    botCloids: [],
    botOids: [],
    sessionStats: current.sessionStats,
    updatedAt: Date.now(),
  });
  res.json({ success: true, memory: fresh });
});

// 24/7 Cloud WebSocket Sweep Engine Endpoints
app.get('/api/cloud/status', (_req, res) => {
  res.json(cloudSweepEngine.getPublicSnapshot());
});

app.get('/api/cloud/radar', (_req, res) => {
  res.json(cloudSweepEngine.getRadarSnapshot());
});

app.get('/api/cloud/stream', (_req, res) => {
  cloudSweepEngine.subscribeSse(res);
});

app.post('/api/cloud/arm', (req, res) => {
  try {
    const { userAddress, agentPrivateKey, ttlMs, makerPostOnly, targetCoins } = req.body || {};
    if (typeof userAddress !== 'string' || typeof agentPrivateKey !== 'string') {
      return res.status(400).json({ error: 'Se requiere userAddress y agentPrivateKey para armar el motor 24/7.' });
    }
    const armed = cloudSweepEngine.armCloudEngine({
      userAddress,
      agentPrivateKey,
      ttlMs: typeof ttlMs === 'number' ? ttlMs : undefined,
      makerPostOnly: typeof makerPostOnly === 'boolean' ? makerPostOnly : true,
      targetCoins: Array.isArray(targetCoins) ? targetCoins : undefined,
    });
    res.json({ ok: true, armedState: armed });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Error armando motor 24/7 en la nube.' });
  }
});

app.post('/api/cloud/disarm', (_req, res) => {
  const armed = cloudSweepEngine.disarmCloudEngine();
  res.json({ ok: true, armedState: armed });
});

// =========================================================================
// BOT PRO COMMERCIAL ARCHITECTURE ENDPOINTS (OMS, AES-256-GCM VAULT, ALERTS, LICENSE)
// =========================================================================

app.get('/api/bot-pro/state', (_req, res) => {
  const state = loadBotProState();
  res.json(sanitizeBotProStateForClient(state));
});

app.post('/api/bot-pro/state', (req, res) => {
  try {
    const current = loadBotProState();
    const { liveState } = req.body || {};
    if (liveState && typeof liveState === 'object') {
      current.liveState = {
        ...current.liveState,
        mode: 'LIVE',
        engineRunning: Boolean(liveState.engineRunning),
        dailyStartEquityUsd:
          Number(liveState.dailyStartEquityUsd) >= 0
            ? Number(liveState.dailyStartEquityUsd)
            : current.liveState.dailyStartEquityUsd,
        highWaterMarkUsd:
          Number(liveState.highWaterMarkUsd) >= 0
            ? Number(liveState.highWaterMarkUsd)
            : current.liveState.highWaterMarkUsd,
        logs: Array.isArray(liveState.logs) ? liveState.logs : current.liveState.logs,
      };
    }
    const saved = saveBotProState(current);
    res.json({ ok: true, state: sanitizeBotProStateForClient(saved) });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error persistiendo estado Bot Pro.' });
  }
});

// Live Connection Verification & Cryptographic Proof across Hyperliquid L1, WS 24/7, Exchange & Arbitrum One
async function runLiveConnectionDiagnostics(rawWalletAddress?: string) {
  const checkedAt = Date.now();
  const checkedAtIso = new Date(checkedAt).toISOString();
  const cleanWallet =
    typeof rawWalletAddress === 'string' && /^0x[0-9a-fA-F]{40}$/.test(rawWalletAddress.trim())
      ? rawWalletAddress.trim()
      : null;

  // 1. Hyperliquid L1 Info API (allMids + meta universe)
  const infoProbe = (async () => {
    const t0 = Date.now();
    try {
      const [mids, meta] = await Promise.all([
        postHyperliquidInfo({ type: 'allMids' }),
        postHyperliquidInfo({ type: 'meta' }),
      ]);
      const latencyMs = Date.now() - t0;
      const universeCount = Array.isArray(meta?.universe) ? meta.universe.length : 0;
      const btcMid = Number(mids?.BTC || 0);
      const ethMid = Number(mids?.ETH || 0);
      const solMid = Number(mids?.SOL || 0);
      const hypeMid = Number(mids?.HYPE || 0);
      const ok = btcMid > 0 && universeCount > 0;
      return {
        id: 'HYPERLIQUID_INFO',
        name: 'Hyperliquid L1 Info API',
        endpoint: HL_INFO_ENDPOINTS[0] || 'https://api.hyperliquid.xyz/info',
        status: ok ? 'CONNECTED' : 'DEGRADED',
        ok,
        latencyMs,
        proof: ok
          ? `BTC $${btcMid.toLocaleString('en-US', { minimumFractionDigits: 2 })} · ETH $${ethMid.toLocaleString('en-US', { minimumFractionDigits: 2 })} · ${universeCount} mercados perp activos`
          : 'Sin respuesta válida de precios L1',
        details: {
          btcMid,
          ethMid,
          solMid,
          hypeMid,
          marketsCount: universeCount,
          route: getTransportRedundancyTelemetry().activeRoute,
        },
      };
    } catch (err: any) {
      return {
        id: 'HYPERLIQUID_INFO',
        name: 'Hyperliquid L1 Info API',
        endpoint: HL_INFO_ENDPOINTS[0] || 'https://api.hyperliquid.xyz/info',
        status: 'ERROR',
        ok: false,
        latencyMs: Date.now() - t0,
        proof: err?.message || 'Error consultando Hyperliquid /info',
        details: null,
      };
    }
  })();

  // 2. Hyperliquid L1 Exchange Matching Engine reachability probe
  const exchangeProbe = (async () => {
    const endpoint = HL_EXCHANGE_ENDPOINTS[0] || 'https://api.hyperliquid.xyz/exchange';
    const t0 = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'ping_connectivity_probe' }),
        signal: controller.signal,
      });
      const latencyMs = Date.now() - t0;
      const rawText = (await resp.text()).slice(0, 140);
      // Hyperliquid /exchange returns HTTP 200 or 422/400 JSON/text for probe payloads (proving live TLS + engine reachability)
      const ok = resp.status >= 200 && resp.status < 500;
      return {
        id: 'HYPERLIQUID_EXCHANGE',
        name: 'Hyperliquid L1 Exchange Engine',
        endpoint,
        status: ok ? 'CONNECTED' : 'DEGRADED',
        ok,
        latencyMs,
        proof: `TLS OK · HTTP ${resp.status} en ${latencyMs}ms · Motor L1 listo para órdenes firmadas`,
        details: {
          httpStatus: resp.status,
          sampleResponse: rawText,
          poolSize: HL_EXCHANGE_ENDPOINTS.length,
        },
      };
    } catch (err: any) {
      return {
        id: 'HYPERLIQUID_EXCHANGE',
        name: 'Hyperliquid L1 Exchange Engine',
        endpoint,
        status: 'ERROR',
        ok: false,
        latencyMs: Date.now() - t0,
        proof: err?.message || 'No se pudo contactar /exchange',
        details: null,
      };
    } finally {
      clearTimeout(timer);
    }
  })();

  // 3. Arbitrum One Mainnet JSON-RPC (eth_blockNumber + eth_chainId)
  const arbitrumProbe = (async () => {
    const t0 = Date.now();
    try {
      const [blockRes, chainRes] = await Promise.all([
        postArbitrumRpc({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
        postArbitrumRpc({ jsonrpc: '2.0', id: 2, method: 'eth_chainId', params: [] }),
      ]);
      const latencyMs = Date.now() - t0;
      const blockHex = String(blockRes?.result || '0x0');
      const chainHex = String(chainRes?.result || '0x0');
      const blockNumber = parseInt(blockHex, 16) || 0;
      const chainId = parseInt(chainHex, 16) || 0;
      const ok = blockNumber > 0 && chainId === 42161;
      return {
        id: 'ARBITRUM_RPC',
        name: 'Arbitrum One Mainnet RPC',
        endpoint: ARB_RPC_ENDPOINTS[0] || 'https://arb1.arbitrum.io/rpc',
        status: ok ? 'CONNECTED' : 'DEGRADED',
        ok,
        latencyMs,
        proof: ok
          ? `Bloque real #${blockNumber.toLocaleString('en-US')} · Chain ID ${chainId} (${chainHex})`
          : `Respuesta RPC inválida (${blockHex})`,
        details: {
          blockNumber,
          blockHex,
          chainId,
          chainHex,
          poolSize: ARB_RPC_ENDPOINTS.length,
        },
      };
    } catch (err: any) {
      return {
        id: 'ARBITRUM_RPC',
        name: 'Arbitrum One Mainnet RPC',
        endpoint: ARB_RPC_ENDPOINTS[0] || 'https://arb1.arbitrum.io/rpc',
        status: 'ERROR',
        ok: false,
        latencyMs: Date.now() - t0,
        proof: err?.message || 'Error consultando RPC de Arbitrum One',
        details: null,
      };
    }
  })();

  // 4. Optional On-Chain Hyperliquid Wallet Clearinghouse Probe
  const walletProbe = (async () => {
    if (!cleanWallet) {
      return {
        id: 'HYPERLIQUID_WALLET',
        name: 'Cuenta On-Chain Hyperliquid L1',
        endpoint: HL_INFO_ENDPOINTS[0] || 'https://api.hyperliquid.xyz/info',
        status: 'AWAITING_WALLET',
        ok: false,
        latencyMs: 0,
        proof: 'Conecta tu wallet 0x o Agent L1 para auditar saldo real, margen y posiciones on-chain.',
        details: null,
      };
    }
    const t0 = Date.now();
    try {
      const [ch, openOrders] = await Promise.all([
        postHyperliquidInfo({ type: 'clearinghouseState', user: cleanWallet }),
        postHyperliquidInfo({ type: 'openOrders', user: cleanWallet }),
      ]);
      const latencyMs = Date.now() - t0;
      const accountValue = Number(parseFloat(ch?.marginSummary?.accountValue || '0') || 0);
      const withdrawable = Number(parseFloat(ch?.withdrawable || '0') || 0);
      const activePos = Array.isArray(ch?.assetPositions)
        ? ch.assetPositions.filter((p: any) => Math.abs(parseFloat(p?.position?.szi || '0')) > 0).length
        : 0;
      const ordersCount = Array.isArray(openOrders) ? openOrders.length : 0;
      return {
        id: 'HYPERLIQUID_WALLET',
        name: 'Cuenta On-Chain Hyperliquid L1',
        endpoint: cleanWallet,
        status: 'CONNECTED',
        ok: true,
        latencyMs,
        proof: `Equity real $${accountValue.toFixed(2)} USDC · Disponible $${withdrawable.toFixed(2)} · ${activePos} pos / ${ordersCount} órd`,
        details: {
          walletAddress: cleanWallet,
          accountValue,
          withdrawable,
          openPositionsCount: activePos,
          openOrdersCount: ordersCount,
        },
      };
    } catch (err: any) {
      return {
        id: 'HYPERLIQUID_WALLET',
        name: 'Cuenta On-Chain Hyperliquid L1',
        endpoint: cleanWallet,
        status: 'ERROR',
        ok: false,
        latencyMs: Date.now() - t0,
        proof: err?.message || 'Error leyendo clearinghouseState L1',
        details: null,
      };
    }
  })();

  const [infoResult, exchangeResult, arbitrumResult, walletResult] = await Promise.all([
    infoProbe,
    exchangeProbe,
    arbitrumProbe,
    walletProbe,
  ]);

  // 5. Persistent Hyperliquid L1 WebSocket 24/7 (live server telemetry)
  const cloudSnap = cloudSweepEngine.getPublicSnapshot();
  const telemetry = getTransportRedundancyTelemetry();
  const wsAgeMs = cloudSnap.lastWsUpdateAt ? Math.max(0, Date.now() - cloudSnap.lastWsUpdateAt) : null;
  const wsOk = Boolean(cloudSnap.wsConnected && !cloudSnap.dataStale);
  const wsEndpointHealth = telemetry.endpoints.find((e) => e.kind === 'HL_WS');
  const wsResult = {
    id: 'HYPERLIQUID_WS',
    name: 'Hyperliquid L1 WebSocket 24/7',
    endpoint: HL_WS_ENDPOINTS[0] || 'wss://api.hyperliquid.xyz/ws',
    status: wsOk ? 'CONNECTED' : cloudSnap.wsConnected ? 'DEGRADED' : 'ERROR',
    ok: wsOk,
    latencyMs: wsEndpointHealth?.latencyMs || 0,
    proof: wsOk
      ? `Stream activo · Último tick hace ${wsAgeMs}ms · Ruta ${telemetry.activeRoute} · Failovers: ${telemetry.failoverCount}`
      : 'WebSocket desconectado o en reconexión automática',
    details: {
      wsConnected: cloudSnap.wsConnected,
      dataStale: cloudSnap.dataStale,
      lastTickAgeMs: wsAgeMs,
      activeRoute: telemetry.activeRoute,
      failoverCount: telemetry.failoverCount,
    },
  };

  const persisted = loadBotProState();
  const channels = [infoResult, wsResult, exchangeResult, arbitrumResult, walletResult];
  const coreHealthy = infoResult.ok && wsResult.ok && exchangeResult.ok && arbitrumResult.ok;

  const proofPayload = {
    checkedAt,
    checkedAtIso,
    coreHealthy,
    channels,
    vault: {
      encryption: 'AES-256-GCM',
      credentialConfigured: Boolean(persisted.credential),
      maskedKey: persisted.credential?.maskedKey || null,
      withdrawStrictlyBlocked: true,
      workerContainerId: persisted.license.workerContainerId,
    },
  };

  const proofHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(proofPayload))
    .digest('hex')
    .slice(0, 24);

  return {
    ...proofPayload,
    proofHash,
  };
}

app.get('/api/bot-pro/live-diagnostics', async (req, res) => {
  try {
    const wallet = typeof req.query.wallet === 'string' ? req.query.wallet : undefined;
    const report = await runLiveConnectionDiagnostics(wallet);
    res.json(report);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error ejecutando verificación de conexiones en vivo.' });
  }
});

app.post('/api/bot-pro/live-diagnostics', async (req, res) => {
  try {
    const { walletAddress } = req.body || {};
    const report = await runLiveConnectionDiagnostics(walletAddress);
    res.json(report);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Error ejecutando verificación de conexiones en vivo.' });
  }
});

app.post('/api/bot-pro/ws-reconnect', async (_req, res) => {
  try {
    const action = cloudSweepEngine.forceReconnectWs();
    await new Promise((r) => setTimeout(r, 1200));
    const snap = cloudSweepEngine.getPublicSnapshot();
    res.json({
      ok: true,
      ...action,
      wsConnected: snap.wsConnected,
      dataStale: snap.dataStale,
      lastWsUpdateAt: snap.lastWsUpdateAt,
      message: snap.wsConnected
        ? `WebSocket L1 reconectado y recibiendo ticks en vivo (${action.endpoint}).`
        : 'Reconexión de WebSocket L1 iniciada; sincronizando handshake.',
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, message: err?.message || 'Error reconectando WebSocket L1.' });
  }
});

// Test & encrypt API credentials with AES-256-GCM (strictly rejects Withdraw permission)
app.post('/api/bot-pro/credentials/test', async (req, res) => {
  try {
    const {
      exchange = 'HYPERLIQUID',
      label = 'Cuenta Principal Futuros',
      apiKey = '',
      apiSecret = '',
      walletAddress = '',
      permissions = { canRead: true, canTrade: true, canWithdraw: false },
      persist = true,
    } = req.body || {};

    const validation = validateApiCredentialPermissions({
      apiKey,
      apiSecret,
      permissions,
    });

    // Live exchange connectivity + optional balance check on Hyperliquid L1
    let exchangeReachable = false;
    let liveLatencyMs = 0;
    let detectedBalanceUsd: number | null = null;
    try {
      const t0 = Date.now();
      const mids = await postHyperliquidInfo({ type: 'allMids' });
      liveLatencyMs = Date.now() - t0;
      exchangeReachable = Boolean(mids && (mids.BTC || mids.ETH));
      if (walletAddress && typeof walletAddress === 'string' && /^0x[0-9a-fA-F]{40}$/.test(walletAddress.trim())) {
        const ch = await postHyperliquidInfo({ type: 'clearinghouseState', user: walletAddress.trim() });
        if (ch?.marginSummary?.accountValue !== undefined) {
          detectedBalanceUsd = Number(parseFloat(ch.marginSummary.accountValue) || 0);
        }
      }
    } catch {
      exchangeReachable = false;
    }

    if (!validation.accepted) {
      return res.status(validation.httpStatus).json({
        ok: false,
        checks: {
          ...validation.checks,
          exchangeReachable,
          liveLatencyMs,
          detectedBalanceUsd,
        },
        message: validation.message,
      });
    }

    let savedRecord = null;
    if (persist) {
      const current = loadBotProState();
      const encryptedApiKey = encryptSecretAes256Gcm(String(apiKey).trim());
      const encryptedApiSecret = encryptSecretAes256Gcm(String(apiSecret).trim());
      current.credential = {
        exchange,
        label: String(label || 'Cuenta Principal').slice(0, 60),
        maskedKey: maskSecret(String(apiKey)),
        permissions: {
          canRead: Boolean(permissions.canRead),
          canTrade: true,
          canWithdraw: false,
        },
        encryptedApiKey,
        encryptedApiSecret,
        verifiedAt: Date.now(),
      };
      const persisted = saveBotProState(current);
      savedRecord = sanitizeBotProStateForClient(persisted).credential;
    }

    return res.json({
      ok: true,
      checks: {
        ...validation.checks,
        exchangeReachable,
        liveLatencyMs,
        detectedBalanceUsd,
      },
      credential: savedRecord,
      message: validation.message,
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, message: err?.message || 'Error probando credenciales API.' });
  }
});

// Save & test outbound Discord / Telegram webhook alerts
app.post('/api/bot-pro/alerts/config', async (req, res) => {
  try {
    const {
      provider = 'DISCORD',
      enabled = true,
      webhookOrToken = '',
      telegramChatId = '',
      notifyOnOpen = true,
      notifyOnClose = true,
      notifyOnCircuitBreaker = true,
      notifyOnApiError = true,
      sendTest = false,
      testMessage = 'ARES-X Bot Pro: Alerta de prueba verificada correctamente.',
    } = req.body || {};

    const cleanProvider: 'DISCORD' | 'TELEGRAM' = provider === 'TELEGRAM' ? 'TELEGRAM' : 'DISCORD';
    const current = loadBotProState();
    const rawTarget = String(webhookOrToken || '').trim();

    if (rawTarget) {
      if (!isAllowedAlertDestination(cleanProvider, rawTarget)) {
        return res.status(400).json({
          ok: false,
          message:
            cleanProvider === 'DISCORD'
              ? 'URL inválida: debe ser un Webhook oficial de Discord (https://discord.com/api/webhooks/...).'
              : 'Token de Telegram inválido: usa el formato de BotFather (123456789:ABCdef...).',
        });
      }
      current.alertChannel.encryptedWebhookOrToken = encryptSecretAes256Gcm(rawTarget);
      current.alertChannel.maskedTarget = maskSecret(rawTarget);
    }

    current.alertChannel.provider = cleanProvider;
    current.alertChannel.enabled = Boolean(enabled);
    current.alertChannel.notifyOnOpen = Boolean(notifyOnOpen);
    current.alertChannel.notifyOnClose = Boolean(notifyOnClose);
    current.alertChannel.notifyOnCircuitBreaker = Boolean(notifyOnCircuitBreaker);
    current.alertChannel.notifyOnApiError = Boolean(notifyOnApiError);
    if (cleanProvider === 'TELEGRAM') {
      current.alertChannel.telegramChatId = String(telegramChatId || current.alertChannel.telegramChatId || '').trim();
    }

    let delivered = false;
    let deliveryMessage = 'Configuración de alertas guardada cifrada (AES-256-GCM).';

    if (sendTest) {
      if (!current.alertChannel.encryptedWebhookOrToken) {
        return res.status(400).json({
          ok: false,
          message: 'Ingresa un Webhook de Discord o Token de Bot de Telegram antes de enviar una prueba.',
        });
      }
      const decryptedTarget = decryptSecretAes256Gcm(current.alertChannel.encryptedWebhookOrToken);
      try {
        if (cleanProvider === 'DISCORD') {
          const r = await fetch(decryptedTarget, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content: testMessage }),
          });
          delivered = r.ok;
          deliveryMessage = r.ok
            ? 'Alerta enviada a Discord exitosamente.'
            : `Discord rechazó el webhook (HTTP ${r.status}).`;
        } else {
          const chatId = current.alertChannel.telegramChatId;
          if (!chatId) {
            return res.status(400).json({
              ok: false,
              message: 'Falta el Chat ID de Telegram para enviar la alerta de prueba.',
            });
          }
          const r = await fetch(`https://api.telegram.org/bot${decryptedTarget}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: testMessage }),
          });
          delivered = r.ok;
          deliveryMessage = r.ok
            ? 'Alerta enviada a Telegram exitosamente.'
            : `Telegram API respondió HTTP ${r.status}. Verifica token y Chat ID.`;
        }
      } catch (netErr: any) {
        delivered = false;
        deliveryMessage = `No se pudo contactar el webhook externo: ${netErr?.message || 'Error de red'}`;
      }
      current.alertChannel.lastTestAt = Date.now();
      current.alertChannel.lastTestOk = delivered;
      current.alertChannel.lastTestMessage = deliveryMessage;
    }

    const saved = saveBotProState(current);
    return res.json({
      ok: sendTest ? delivered : true,
      delivered,
      message: deliveryMessage,
      alertChannel: sanitizeBotProStateForClient(saved).alertChannel,
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, message: err?.message || 'Error configurando alertas.' });
  }
});

// Payment Gateway Webhook for instant commercial license activation
app.post('/api/bot-pro/license/webhook', (req, res) => {
  try {
    const {
      tier = 'PRO',
      paymentProvider = 'STRIPE_WEBHOOK',
      eventType = 'checkout.session.completed',
    } = req.body || {};

    const validTier: 'STARTER' | 'PRO' | 'INSTITUTIONAL' =
      tier === 'INSTITUTIONAL' ? 'INSTITUTIONAL' : tier === 'STARTER' ? 'STARTER' : 'PRO';
    const current = loadBotProState();
    current.license = {
      ...current.license,
      tier: validTier,
      status: eventType === 'subscription.canceled' ? 'EXPIRED' : 'ACTIVE',
      isolatedWorkerStatus: eventType === 'subscription.canceled' ? 'PAUSED' : 'RUNNING',
      activatedAt: Date.now(),
      paymentProvider: paymentProvider === 'CRYPTO_PAY' ? 'CRYPTO_PAY' : 'STRIPE_WEBHOOK',
    };
    const saved = saveBotProState(current);
    res.json({
      ok: true,
      license: saved.license,
      message: `Licencia ${validTier} activada automáticamente vía ${current.license.paymentProvider}.`,
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, message: err?.message || 'Error procesando webhook de licencia.' });
  }
});

// Health check endpoint
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ARES TACTICAL SYSTEM OPERATIONAL',
    protocols: ['HYPERLIQUID', 'GMX_V2', 'DYDX'],
    cloudEngine: {
      wsConnected: cloudSweepEngine.getPublicSnapshot().wsConnected,
      armed: cloudSweepEngine.getArmedPublicState().armed,
      transport: getTransportRedundancyTelemetry().activeRoute,
    },
    timestamp: Date.now(),
  });
});

// Serve Web App Manifest explicitly as valid JSON (never HTML fallback)
app.get('/manifest.webmanifest', (_req, res) => {
  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.json({
    id: '/',
    name: 'ARES TRADING AI - Web3 Futures Combat Terminal',
    short_name: 'ARES-X',
    description:
      'Terminal de trading táctico en Web3 futuros con IA autónoma, aprendizaje adaptativo y ejecución real on-chain en Hyperliquid.',
    theme_color: '#05080c',
    background_color: '#04070b',
    display: 'standalone',
    orientation: 'portrait-primary',
    start_url: '/',
    scope: '/',
    icons: [
      { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  });
});

// Strict /api/* 404 JSON catch-all BEFORE frontend SPA/Vite middleware so /api/* NEVER returns HTML
app.all('/api/*', (req, res) => {
  res.status(404).json({
    error: `Ruta API no encontrada: ${req.method} ${req.originalUrl}`,
  });
});

// Strict JSON Error Handler for API routes
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api/')) {
    console.error('API middleware error:', err);
    return res.status(err?.status || 500).json({
      error: err?.message || 'Error interno en endpoint API',
    });
  }
  next(err);
});

// Serve frontend in dev / prod
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    process.env.DISABLE_HMR = 'true';

    // Serve clean HMR-disabled /@vite/client shim so Vite never opens failing WebSockets to port 24678 behind Cloud Run
    app.get('/@vite/client', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url) { return url; }
export class ErrorOverlay {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  cloudSweepEngine.attachWebSocketServer(httpServer);
  cloudSweepEngine.start();

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`[ARES-X WARFARE TERMINAL] Cloud 24/7 Server + WS running on port ${PORT}`);
  });
}

startServer();
