export const ARES_RISK_CONFIG = {
  whitelist: ['BTC', 'ZEC', 'ETH', 'SOL', 'HYPE'] as const,
  leaderCoin: 'BTC' as const,
  highBetaCoins: ['ZEC', 'SOL', 'HYPE'] as const,
  timeframe: '15m' as const,
  marginMode: 'ISOLATED' as const,
  maxLeverage: 5, // Reemplaza 20x en Veredicto/Memoria y 11x en Disparo Real
  baseRiskPct: 0.025, // 2.5% de riesgo máximo por operación
  kellyFractionInitial: 0.5, // Unifica Kelly 1/2 en toda la app (< 20 trades)
  minTradesForFullKelly: 20,
  minNotionalUsd: 11.5, // Colchón sobre el mínimo de $10 de Hyperliquid
  maxMarginSharePct: 0.30, // Nunca comprometer más del 30% del balance en 1 trade
  minNotionalForPartials: 30, // Desactiva parciales 50% en posiciones chicas
  btc1hBlockThresholdPct: 0.30, // Umbral real (antes bloqueaba en 0.02%)
  feeBufferPct: 0.0015, // +0.15% para que Break-Even cubra comisiones L1
  beTriggerR: 1.0, // BE en +1.0R (reemplaza +0.35%)
  trailingTriggerR: 1.5,
  maxSlDistancePct: 0.03, // Descarta setups con SL mayor a 3%
  signalTtlMinMs: 5000, // Ventana TTL mínima (5s)
  signalTtlMaxMs: 10000, // Ventana TTL máxima (10s)
  signalTtlDefaultMs: 8000, // Ventana TTL operativa (8s)
  antiTopMaxRangePosPct: 86, // Anti-Top: bloquea LONG si el precio ya está en el 14% superior del rango
  antiBottomMinRangePosPct: 14, // Anti-Bottom: bloquea SHORT si el precio ya está en el 14% inferior del rango
  antiTopMaxExtensionPct: 2.2, // Máxima extensión vertical sin pullback (%)
  makerPostOnly: true, // Ejecución nativa Post-Only (Alo)
  // Escaneo Multi-Mercado Global (todos los perpetuos líquidos de Hyperliquid Mainnet)
  maxConcurrentPositions: 3, // Tope de posiciones simultáneas abiertas por el motor
  minDayVolumeUsd: 1_500_000, // Mínimo $1.5M USD de volumen 24h (bloquea micro-caps ilíquidas)
  minOpenInterestUsd: 150_000, // Mínimo $150k USD de Open Interest activo
  maxSpreadPct: 0.35, // Spread Bid/Ask máximo permitido (0.35%)
  minL2DepthRatio: 3.0, // Profundidad L2 top-5 >= 3x nocional de orden
  minL2DepthUsdFloor: 200, // Profundidad L2 mínima absoluta en USD
  scannerBatchSize: 8, // Tamaño de lote paralelo ligero para velas 15m
};

export function roundAdaptivePrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (price >= 1000) return Number(price.toFixed(2));
  if (price >= 10) return Number(price.toFixed(3));
  if (price >= 1) return Number(price.toFixed(4));
  if (price >= 0.05) return Number(price.toFixed(5));
  return Number(price.toPrecision(5));
}

export function formatAdaptivePrice(price: number): string {
  if (!Number.isFinite(price) || price <= 0) return '0.00';
  if (price >= 1000) return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 10) return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  if (price >= 1) return price.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  if (price >= 0.05) return price.toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 5 });
  return Number(price.toPrecision(5)).toString();
}

export function roundHyperliquidTickPrice(price: number, szDecimals?: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (szDecimals !== undefined && Number.isFinite(szDecimals)) {
    const maxDecimals = Math.max(0, 6 - Math.max(0, Math.floor(szDecimals)));
    const sigVal = Number(price.toPrecision(5));
    const fixed = parseFloat(sigVal.toFixed(maxDecimals));
    return Number.isFinite(fixed) && fixed > 0 ? fixed : roundAdaptivePrice(price);
  }
  return roundAdaptivePrice(price);
}

export type GlobalCandidateStatus = 'DISPARANDO' | 'EN_POSICION' | 'LOCKED' | 'ESPERA' | 'ILIQUIDO';

export interface GlobalMarketCandidate {
  coin: string;
  symbol: string;
  assetIndex: number;
  price: number;
  change24hPct: number;
  dayNtlVlm: number;
  openInterestUsd: number;
  maxLeverage: number;
  szDecimals?: number;
  action: 'LONG' | 'SHORT' | 'HOLD';
  authorized: boolean;
  unifiedScore: number;
  alignedPillarsCount: number;
  sweepType: string;
  sweptLevel?: number;
  wickRatio?: number;
  atrPct?: number;
  sweepQualityScore: number;
  spreadPct: number;
  l2DepthUsd: number;
  liquidityPassed: boolean;
  liquidityReason: string;
  status: GlobalCandidateStatus;
  reason: string;
  updatedAt: number;
  ttlRemainingMs?: number;
}

export function rankGlobalMarketCandidates(
  candidates: GlobalMarketCandidate[]
): GlobalMarketCandidate[] {
  const priority = (s: GlobalCandidateStatus) =>
    s === 'DISPARANDO' ? 5 : s === 'EN_POSICION' ? 4 : s === 'ESPERA' ? 3 : s === 'LOCKED' ? 2 : 1;

  return [...candidates].sort((a, b) => {
    const pDiff = priority(b.status) - priority(a.status);
    if (pDiff !== 0) return pDiff;
    if (b.sweepQualityScore !== a.sweepQualityScore) return b.sweepQualityScore - a.sweepQualityScore;
    if (b.unifiedScore !== a.unifiedScore) return b.unifiedScore - a.unifiedScore;
    if (a.spreadPct !== b.spreadPct) return a.spreadPct - b.spreadPct;
    if (b.l2DepthUsd !== a.l2DepthUsd) return b.l2DepthUsd - a.l2DepthUsd;
    return b.dayNtlVlm - a.dayNtlVlm;
  });
}

export interface LiquidityGuardInput {
  coin: string;
  dayNtlVlm: number;
  openInterestUsd: number;
  bestBid?: number;
  bestAsk?: number;
  bidDepthUsd?: number;
  askDepthUsd?: number;
  orderNotionalUsd?: number;
}

export interface LiquidityGuardResult {
  passed: boolean;
  spreadPct: number;
  l2DepthUsd: number;
  reason: string;
}

export function evaluateLiquidityAndSpreadGuard(input: LiquidityGuardInput): LiquidityGuardResult {
  const {
    coin,
    dayNtlVlm,
    openInterestUsd,
    bestBid = 0,
    bestAsk = 0,
    bidDepthUsd = 0,
    askDepthUsd = 0,
    orderNotionalUsd = ARES_RISK_CONFIG.minNotionalUsd * 2.5,
  } = input;

  if (!Number.isFinite(dayNtlVlm) || dayNtlVlm < ARES_RISK_CONFIG.minDayVolumeUsd) {
    return {
      passed: false,
      spreadPct: 99,
      l2DepthUsd: 0,
      reason: `Volumen 24h insuficiente en ${coin}: $${Math.round(dayNtlVlm).toLocaleString()} (< $${(ARES_RISK_CONFIG.minDayVolumeUsd / 1_000_000).toFixed(1)}M)`,
    };
  }

  if (!Number.isFinite(openInterestUsd) || openInterestUsd < ARES_RISK_CONFIG.minOpenInterestUsd) {
    return {
      passed: false,
      spreadPct: 99,
      l2DepthUsd: 0,
      reason: `Open Interest bajo en ${coin}: $${Math.round(openInterestUsd).toLocaleString()} (< $${(ARES_RISK_CONFIG.minOpenInterestUsd / 1000).toFixed(0)}k)`,
    };
  }

  const hasBook = bestBid > 0 && bestAsk > 0 && bestAsk >= bestBid;
  const mid = hasBook ? (bestBid + bestAsk) / 2 : 0;
  const spreadPct = hasBook && mid > 0 ? Number((((bestAsk - bestBid) / mid) * 100).toFixed(4)) : 0;
  const minSideDepth = hasBook ? Math.min(bidDepthUsd, askDepthUsd) : 0;

  if (hasBook) {
    if (spreadPct > ARES_RISK_CONFIG.maxSpreadPct) {
      return {
        passed: false,
        spreadPct,
        l2DepthUsd: Number(minSideDepth.toFixed(2)),
        reason: `Spread tóxico en ${coin}: ${spreadPct.toFixed(3)}% (> máx ${ARES_RISK_CONFIG.maxSpreadPct}%)`,
      };
    }

    const requiredDepth = Math.max(
      ARES_RISK_CONFIG.minL2DepthUsdFloor,
      orderNotionalUsd * ARES_RISK_CONFIG.minL2DepthRatio
    );
    if (minSideDepth < requiredDepth) {
      return {
        passed: false,
        spreadPct,
        l2DepthUsd: Number(minSideDepth.toFixed(2)),
        reason: `Profundidad L2 insuficiente en ${coin}: $${Math.round(minSideDepth)} (< $${Math.round(requiredDepth)} requeridos)`,
      };
    }
  }

  return {
    passed: true,
    spreadPct,
    l2DepthUsd: Number(minSideDepth.toFixed(2)),
    reason: hasBook
      ? `Liquidez OK · Vol $${(dayNtlVlm / 1_000_000).toFixed(1)}M · Spread ${spreadPct.toFixed(3)}% · L2 $${Math.round(minSideDepth)}`
      : `Liquidez base OK · Vol $${(dayNtlVlm / 1_000_000).toFixed(1)}M · OI $${Math.round(openInterestUsd / 1000)}k`,
  };
}

export interface OracleInput {
  btc1hChangePct: number; // Ej: -0.35 significa -0.35%
  dataStale: boolean;
  hasConfirmedSslSweep: boolean;
  hasConfirmedBslSweep: boolean;
}

export interface OracleGate {
  allowLong: boolean;
  allowShort: boolean;
  reason: string;
}

export function evaluateDirectionalOracle(input: OracleInput): OracleGate {
  if (input.dataStale) {
    return { allowLong: false, allowShort: false, reason: 'DATA_STALE: conexión L1 degradada' };
  }

  const th = ARES_RISK_CONFIG.btc1hBlockThresholdPct;

  // Bloqueo direccional: rojo fuerte frena LONG (salvo SSL Sweep confirmado), verde fuerte frena SHORT (salvo BSL Sweep confirmado)
  const heavyRed = input.btc1hChangePct <= -th;
  const heavyGreen = input.btc1hChangePct >= th;

  const allowLong = !heavyRed || input.hasConfirmedSslSweep;
  const allowShort = !heavyGreen || input.hasConfirmedBslSweep;

  if (!allowLong && allowShort) {
    return { allowLong, allowShort, reason: `BTC 1H <= -${th}%: LONG pausado, SHORT habilitado` };
  }
  if (allowLong && !allowShort) {
    return { allowLong, allowShort, reason: `BTC 1H >= +${th}%: SHORT pausado, LONG habilitado` };
  }
  return { allowLong, allowShort, reason: 'Oráculo neutral / excepción de barrida confirmada' };
}

export interface Candle {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface SweepResult {
  type: 'SSL_LONG' | 'BSL_SHORT' | 'NONE';
  wickRatio: number;
  volumeRatio: number;
  blockedByInducement: boolean;
  inducementThresholdPct: number;
  reason: string;
}

export function detectSweepAndInducement(params: {
  symbol: string;
  candle: Candle;
  swingLow: number;
  swingHigh: number;
  smaVol20: number;
  atrPct: number; // Ej: 0.008 = 0.8%
  nearestMacroPoolDistPct: number; // Distancia al pool macro sin purgar (en %, ej. 0.57)
}): SweepResult {
  const { symbol, candle, swingLow, swingHigh, smaVol20, atrPct, nearestMacroPoolDistPct } = params;
  const range = Math.max(candle.high - candle.low, 1e-9);
  const volumeRatio = smaVol20 > 0 ? candle.volume / smaVol20 : 0;

  // Distancia mínima de Anti-Inducement: 1.2% en BTC/ETH, dinámico (>= 2.0%) en altcoins
  const upperSymbol = symbol.toUpperCase();
  const isMajor = upperSymbol.startsWith('BTC') || upperSymbol.startsWith('ETH');
  const inducementThresholdPct = Number(
    (isMajor ? 1.2 : Math.max(2.0, atrPct * 100 * 1.5)).toFixed(2)
  );
  const blockedByInducement =
    nearestMacroPoolDistPct > 0.15 && nearestMacroPoolDistPct < inducementThresholdPct;

  // SSL Sweep (Compra)
  const lowerWick = Math.min(candle.open, candle.close) - candle.low;
  const lowerWickRatio = Number((lowerWick / range).toFixed(2));
  const isSsl =
    candle.low < swingLow &&
    candle.close > swingLow &&
    lowerWickRatio >= 0.40 &&
    volumeRatio > 1.5;

  if (isSsl) {
    return {
      type: blockedByInducement ? 'NONE' : 'SSL_LONG',
      wickRatio: lowerWickRatio,
      volumeRatio: Number(volumeRatio.toFixed(2)),
      blockedByInducement,
      inducementThresholdPct,
      reason: blockedByInducement
        ? `Inducement detectado: pool macro a ${nearestMacroPoolDistPct.toFixed(2)}% (< ${inducementThresholdPct.toFixed(2)}%)`
        : 'SSL Sweep válido confirmado',
    };
  }

  // BSL Sweep (Corto - espejo exacto)
  const upperWick = candle.high - Math.max(candle.open, candle.close);
  const upperWickRatio = Number((upperWick / range).toFixed(2));
  const isBsl =
    candle.high > swingHigh &&
    candle.close < swingHigh &&
    upperWickRatio >= 0.40 &&
    volumeRatio > 1.5;

  if (isBsl) {
    return {
      type: blockedByInducement ? 'NONE' : 'BSL_SHORT',
      wickRatio: upperWickRatio,
      volumeRatio: Number(volumeRatio.toFixed(2)),
      blockedByInducement,
      inducementThresholdPct,
      reason: blockedByInducement
        ? `Inducement detectado: pool macro a ${nearestMacroPoolDistPct.toFixed(2)}% (< ${inducementThresholdPct.toFixed(2)}%)`
        : 'BSL Sweep válido confirmado',
    };
  }

  return {
    type: 'NONE',
    wickRatio: 0,
    volumeRatio: Number(volumeRatio.toFixed(2)),
    blockedByInducement,
    inducementThresholdPct,
    reason: blockedByInducement
      ? `Inducement detectado: pool macro a ${nearestMacroPoolDistPct.toFixed(2)}% (< ${inducementThresholdPct.toFixed(2)}%)`
      : 'Sin barrida confirmada',
  };
}

export interface SizingOutput {
  allowed: boolean;
  leverage: number;
  kellyFactorApplied: number;
  marginUsd: number;
  notionalUsd: number;
  sizeCoins: number;
  allowPartials: boolean;
  reason: string;
}

export function computePositionSizing(params: {
  equityUsd: number;
  entryPrice: number;
  stopLossPrice: number;
  learnedTrades: number;
  calibratedKellyPct?: number; // Opcional tras >= 20 trades
}): SizingOutput {
  const { equityUsd, entryPrice, stopLossPrice, learnedTrades, calibratedKellyPct } = params;
  const kellyFactor =
    learnedTrades < ARES_RISK_CONFIG.minTradesForFullKelly
      ? ARES_RISK_CONFIG.kellyFractionInitial
      : Math.min(1, Math.max(0.25, calibratedKellyPct ?? 0.5));

  if (!Number.isFinite(entryPrice) || entryPrice <= 0) {
    return {
      allowed: false,
      leverage: ARES_RISK_CONFIG.maxLeverage,
      kellyFactorApplied: kellyFactor,
      marginUsd: 0,
      notionalUsd: 0,
      sizeCoins: 0,
      allowPartials: false,
      reason: 'Precio de entrada inválido',
    };
  }

  const slDistPct = Math.abs(entryPrice - stopLossPrice) / entryPrice;

  if (slDistPct <= 0 || slDistPct > ARES_RISK_CONFIG.maxSlDistancePct) {
    return {
      allowed: false,
      leverage: 0,
      kellyFactorApplied: kellyFactor,
      marginUsd: 0,
      notionalUsd: 0,
      sizeCoins: 0,
      allowPartials: false,
      reason: 'SL inválido o demasiado amplio (> 3%)',
    };
  }

  const riskUsd =
    equityUsd * ARES_RISK_CONFIG.baseRiskPct * (learnedTrades < 20 ? 1 : kellyFactor);
  const rawNotional = riskUsd / slDistPct;

  const maxMarginUsd = equityUsd * ARES_RISK_CONFIG.maxMarginSharePct; // ~$5.63 en $18.76
  const maxNotionalByMargin = maxMarginUsd * ARES_RISK_CONFIG.maxLeverage; // ~$28.14 a 5x

  const notionalUsd = Math.min(rawNotional, maxNotionalByMargin);

  if (notionalUsd < ARES_RISK_CONFIG.minNotionalUsd) {
    return {
      allowed: false,
      leverage: ARES_RISK_CONFIG.maxLeverage,
      kellyFactorApplied: kellyFactor,
      marginUsd: 0,
      notionalUsd: Number(notionalUsd.toFixed(2)),
      sizeCoins: 0,
      allowPartials: false,
      reason: `SKIP_MIN_NOTIONAL: $${notionalUsd.toFixed(2)} < $${ARES_RISK_CONFIG.minNotionalUsd}`,
    };
  }

  const marginUsd = notionalUsd / ARES_RISK_CONFIG.maxLeverage;
  return {
    allowed: true,
    leverage: ARES_RISK_CONFIG.maxLeverage,
    kellyFactorApplied: kellyFactor,
    marginUsd: Number(marginUsd.toFixed(2)),
    notionalUsd: Number(notionalUsd.toFixed(2)),
    sizeCoins: notionalUsd / entryPrice,
    allowPartials: notionalUsd >= ARES_RISK_CONFIG.minNotionalForPartials,
    reason: 'OK',
  };
}

export interface EscudoVerdeDecision {
  currentR: number;
  moveSlTo: number | null;
  takePartial50: boolean;
  stage: 'ARMED' | 'BREAK_EVEN' | 'TRAILING';
  reason: string;
}

export function evaluateEscudoVerdePlus(params: {
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  initialSl: number;
  markPrice: number;
  currentSl: number;
  notionalUsd: number;
  partialTaken: boolean;
}): EscudoVerdeDecision {
  const { side, entryPrice, initialSl, markPrice, currentSl, notionalUsd, partialTaken } = params;
  const riskDist = Math.abs(entryPrice - initialSl);
  if (riskDist <= 0 || entryPrice <= 0 || markPrice <= 0) {
    return {
      currentR: 0,
      moveSlTo: null,
      takePartial50: false,
      stage: 'ARMED',
      reason: 'SL inicial inválido',
    };
  }

  const currentR =
    side === 'LONG'
      ? (markPrice - entryPrice) / riskDist
      : (entryPrice - markPrice) / riskDist;

  // Etapa +1.5R: Trailing Stop (0.8R detrás del mark) + Toma parcial 50% solo si notionalUsd >= $30
  if (currentR >= ARES_RISK_CONFIG.trailingTriggerR) {
    const rawTrail =
      side === 'LONG'
        ? markPrice - 0.8 * riskDist
        : markPrice + 0.8 * riskDist;
    const feeBeFloor =
      side === 'LONG'
        ? entryPrice * (1 + ARES_RISK_CONFIG.feeBufferPct)
        : entryPrice * (1 - ARES_RISK_CONFIG.feeBufferPct);
    const trailCandidate = roundAdaptivePrice(
      side === 'LONG' ? Math.max(rawTrail, feeBeFloor) : Math.min(rawTrail, feeBeFloor)
    );

    const improvesTrail =
      side === 'LONG'
        ? !currentSl || trailCandidate > currentSl
        : !currentSl || trailCandidate < currentSl;

    const takePartial50 = !partialTaken && notionalUsd >= ARES_RISK_CONFIG.minNotionalForPartials;

    return {
      currentR: Number(currentR.toFixed(2)),
      moveSlTo: improvesTrail ? trailCandidate : null,
      takePartial50,
      stage: 'TRAILING',
      reason: takePartial50
        ? `+${currentR.toFixed(2)}R alcanzado: Toma parcial 50% + Trailing SL a $${trailCandidate}`
        : `+${currentR.toFixed(2)}R alcanzado: Trailing SL activo a $${trailCandidate}${
            notionalUsd < ARES_RISK_CONFIG.minNotionalForPartials
              ? ' (parcial 50% desactivada < $30)'
              : ''
          }`,
    };
  }

  // Etapa +1.0R: Activar Break-Even cubriendo comisiones L1 (+0.15%)
  if (currentR >= ARES_RISK_CONFIG.beTriggerR) {
    const bePrice = roundAdaptivePrice(
      side === 'LONG'
        ? entryPrice * (1 + ARES_RISK_CONFIG.feeBufferPct)
        : entryPrice * (1 - ARES_RISK_CONFIG.feeBufferPct)
    );
    const improvesSl =
      side === 'LONG' ? !currentSl || bePrice > currentSl : !currentSl || bePrice < currentSl;

    return {
      currentR: Number(currentR.toFixed(2)),
      moveSlTo: improvesSl ? bePrice : null,
      takePartial50: false,
      stage: 'BREAK_EVEN',
      reason: `+${currentR.toFixed(2)}R alcanzado -> SL movido a Break-Even +0.15% ($${bePrice})`,
    };
  }

  return {
    currentR: Number(currentR.toFixed(2)),
    moveSlTo: null,
    takePartial50: false,
    stage: 'ARMED',
    reason: `Escudo armado (+1.0R BE / +1.5R Trailing · actual ${currentR.toFixed(2)}R)`,
  };
}

export type EngineVote = 'LONG' | 'SHORT' | 'NEUTRAL';

export function computeFiveEngineConsensus(votes: EngineVote[]) {
  const longVotes = votes.filter((v) => v === 'LONG').length;
  const shortVotes = votes.filter((v) => v === 'SHORT').length;
  const total = 5; // Exactamente los 5 motores de señal; el Oráculo NO entra aquí

  if (longVotes >= 3 && longVotes > shortVotes) {
    return {
      action: 'LONG' as const,
      alignedCount: longVotes,
      total,
      score: Math.round((longVotes / total) * 100),
    };
  }
  if (shortVotes >= 3 && shortVotes > longVotes) {
    return {
      action: 'SHORT' as const,
      alignedCount: shortVotes,
      total,
      score: Math.round((shortVotes / total) * 100),
    };
  }
  return {
    action: 'HOLD' as const,
    alignedCount: Math.max(longVotes, shortVotes),
    total,
    score: Math.round((Math.max(longVotes, shortVotes) / total) * 100),
  };
}

export interface TradeMemoryRecord {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  netPnlUsd: number;
  closedAt: number;
  exitReason: 'TP' | 'SL' | 'BE' | 'TRAILING' | 'MANUAL';
}

export function updateMemoryStats(trades: TradeMemoryRecord[]) {
  const sorted = [...trades].sort((a, b) => b.closedAt - a.closedAt);
  const wins = sorted.filter((t) => t.netPnlUsd > 0);
  const losses = sorted.filter((t) => t.netPnlUsd < 0);
  const grossProfit = wins.reduce((s, t) => s + t.netPnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.netPnlUsd, 0));

  let lossStreak = 0;
  for (const t of sorted) {
    if (t.netPnlUsd < 0) lossStreak++;
    else if (t.netPnlUsd > 0) break;
  }

  return {
    learnedTrades: sorted.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: sorted.length ? (wins.length / sorted.length) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? 99 : 0,
    totalPnlUsd: grossProfit - grossLoss,
    lossStreak,
    kellyFactor:
      sorted.length < ARES_RISK_CONFIG.minTradesForFullKelly
        ? ARES_RISK_CONFIG.kellyFractionInitial
        : Math.min(1, Math.max(0.25, wins.length / sorted.length)),
  };
}

export type VolatilityRegimeType =
  | 'COMPRESSED'
  | 'EXPANSION_OPTIMAL'
  | 'HIGH_VOLATILITY'
  | 'EXTREME_CHAOS';

export interface VolatilityRegimeResult {
  regime: VolatilityRegimeType;
  atrPct: number;
  bbWidthPct: number;
  expansionRatio: number;
  entryAuthorized: boolean;
  sizeMultiplier: number;
  reason: string;
}

/**
 * DETECCIÓN ACTIVA DE RÉGIMEN DE VOLATILIDAD
 * Evalúa ATR%, ancho de Bandas de Bollinger y ratio de expansión antes de autorizar entradas.
 */
export function detectVolatilityRegime(params: {
  candles: Candle[];
  currentPrice: number;
  symbol?: string;
}): VolatilityRegimeResult {
  const { candles, currentPrice, symbol = 'BTC-PERP' } = params;
  if (!candles || candles.length < 15 || !Number.isFinite(currentPrice) || currentPrice <= 0) {
    return {
      regime: 'COMPRESSED',
      atrPct: 0,
      bbWidthPct: 0,
      expansionRatio: 1,
      entryAuthorized: false,
      sizeMultiplier: 0,
      reason: `Régimen de volatilidad en calibración (${symbol}: faltan velas suficientes).`,
    };
  }

  const slice = candles.slice(-20);
  const trs: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    const h = slice[i].high;
    const l = slice[i].low;
    const prevC = slice[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC)));
  }

  const atr14 = trs.slice(-14).reduce((s, v) => s + v, 0) / Math.max(1, Math.min(14, trs.length));
  const recent3Tr = trs.slice(-3).reduce((s, v) => s + v, 0) / Math.max(1, Math.min(3, trs.length));
  const atrPct = Number(((atr14 / currentPrice) * 100).toFixed(3));
  const expansionRatio = Number((atr14 > 0 ? recent3Tr / atr14 : 1).toFixed(2));

  const closes = slice.map((c) => c.close);
  const mean = closes.reduce((s, v) => s + v, 0) / closes.length;
  const variance = closes.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / closes.length;
  const stdDev = Math.sqrt(variance);
  const bbWidthPct = Number((mean > 0 ? ((4 * stdDev) / mean) * 100 : 0).toFixed(2));

  const isMajor = symbol.toUpperCase().startsWith('BTC') || symbol.toUpperCase().startsWith('ETH');
  const minAtrPct = isMajor ? 0.16 : 0.28;
  const highVolThreshold = isMajor ? 2.4 : 3.6;
  const chaosThreshold = isMajor ? 4.2 : 6.0;

  if (atrPct >= chaosThreshold || expansionRatio >= 2.8) {
    return {
      regime: 'EXTREME_CHAOS',
      atrPct,
      bbWidthPct,
      expansionRatio,
      entryAuthorized: false,
      sizeMultiplier: 0,
      reason: `RÉGIMEN CAOS EXTREMO (${symbol}): ATR ${atrPct}% · Exp ${expansionRatio}x. Entradas congeladas para proteger margen.`,
    };
  }

  if (atrPct < minAtrPct && bbWidthPct < 0.75) {
    return {
      regime: 'COMPRESSED',
      atrPct,
      bbWidthPct,
      expansionRatio,
      entryAuthorized: false,
      sizeMultiplier: 0.5,
      reason: `RÉGIMEN COMPRIMIDO (${symbol}): ATR ${atrPct}% (< ${minAtrPct}%) · BB ${bbWidthPct}%. Esperando expansión tras barrida.`,
    };
  }

  if (atrPct >= highVolThreshold) {
    return {
      regime: 'HIGH_VOLATILITY',
      atrPct,
      bbWidthPct,
      expansionRatio,
      entryAuthorized: true,
      sizeMultiplier: 0.75,
      reason: `RÉGIMEN ALTA VOLATILIDAD (${symbol}): ATR ${atrPct}% · Exp ${expansionRatio}x. Autorizado con tamaño reducido 75% y Post-Only.`,
    };
  }

  return {
    regime: 'EXPANSION_OPTIMAL',
    atrPct,
    bbWidthPct,
    expansionRatio,
    entryAuthorized: true,
    sizeMultiplier: 1.0,
    reason: `RÉGIMEN ÓPTIMO (${symbol}): ATR ${atrPct}% · BB ${bbWidthPct}% · Exp ${expansionRatio}x. Autorizado para caza de barridas.`,
  };
}

export interface AntiTopCheckResult {
  passed: boolean;
  rangePositionPct: number;
  extensionFromExtremePct: number;
  reason: string;
}

/**
 * FILTRO ANTI-TOP / ANTI-BOTTOM
 * Evita comprar techos tras un impulso vertical o vender suelos tras capitulación tardía.
 */
export function evaluateAntiTopFilter(params: {
  side: 'LONG' | 'SHORT';
  candles: Candle[];
  currentPrice: number;
  rsi15m: number;
}): AntiTopCheckResult {
  const { side, candles, currentPrice, rsi15m } = params;
  if (!candles || candles.length < 8 || currentPrice <= 0) {
    return {
      passed: true,
      rangePositionPct: 50,
      extensionFromExtremePct: 0,
      reason: 'Anti-Top en calibración inicial',
    };
  }

  const window = candles.slice(-16);
  const highest = Math.max(...window.map((c) => c.high), currentPrice);
  const lowest = Math.min(...window.map((c) => c.low), currentPrice);
  const span = Math.max(highest - lowest, currentPrice * 0.001);
  const rangePositionPct = Number((((currentPrice - lowest) / span) * 100).toFixed(1));

  if (side === 'LONG') {
    const extensionFromLowPct = Number((((currentPrice - lowest) / Math.max(lowest, 1e-9)) * 100).toFixed(2));
    if (rangePositionPct > ARES_RISK_CONFIG.antiTopMaxRangePosPct && rsi15m >= 62) {
      return {
        passed: false,
        rangePositionPct,
        extensionFromExtremePct: extensionFromLowPct,
        reason: `ANTI-TOP ACTIVO: Precio en ${rangePositionPct}% superior del rango (RSI ${rsi15m}). Compra en techo bloqueada.`,
      };
    }
    if (extensionFromLowPct > ARES_RISK_CONFIG.antiTopMaxExtensionPct && rangePositionPct > 78) {
      return {
        passed: false,
        rangePositionPct,
        extensionFromExtremePct: extensionFromLowPct,
        reason: `ANTI-TOP ACTIVO: Extensión vertical +${extensionFromLowPct}% desde mínimo sin retroceso.`,
      };
    }
    return {
      passed: true,
      rangePositionPct,
      extensionFromExtremePct: extensionFromLowPct,
      reason: `Anti-Top OK (zona ${rangePositionPct}% del rango, +${extensionFromLowPct}% desde mínimo)`,
    };
  }

  const extensionFromHighPct = Number((((highest - currentPrice) / Math.max(highest, 1e-9)) * 100).toFixed(2));
  if (rangePositionPct < ARES_RISK_CONFIG.antiBottomMinRangePosPct && rsi15m <= 38) {
    return {
      passed: false,
      rangePositionPct,
      extensionFromExtremePct: extensionFromHighPct,
      reason: `ANTI-BOTTOM ACTIVO: Precio en ${rangePositionPct}% inferior del rango (RSI ${rsi15m}). Venta en suelo bloqueada.`,
    };
  }
  if (extensionFromHighPct > ARES_RISK_CONFIG.antiTopMaxExtensionPct && rangePositionPct < 22) {
    return {
      passed: false,
      rangePositionPct,
      extensionFromExtremePct: extensionFromHighPct,
      reason: `ANTI-BOTTOM ACTIVO: Caída vertical -${extensionFromHighPct}% desde máximo sin rebote.`,
    };
  }
  return {
    passed: true,
    rangePositionPct,
    extensionFromExtremePct: extensionFromHighPct,
    reason: `Anti-Bottom OK (zona ${rangePositionPct}% del rango, -${extensionFromHighPct}% desde máximo)`,
  };
}

export interface BtcLeaderSweepTrigger {
  signalId: string;
  leaderSymbol: 'BTC-PERP';
  targetSymbol: string;
  side: 'LONG' | 'SHORT' | 'NONE';
  leaderSweepType: 'SSL_LONG' | 'BSL_SHORT' | 'NONE';
  betaRatio: number;
  targetLagPct: number;
  issuedAt: number;
  ttlMs: number;
  expiresAt: number;
  remainingMs: number;
  isExpired: boolean;
  volatilityRegime: VolatilityRegimeResult;
  antiTop: AntiTopCheckResult;
  authorized: boolean;
  reason: string;
}

export function clampSignalTtlMs(ttlMs?: number): number {
  const base = ttlMs ?? ARES_RISK_CONFIG.signalTtlDefaultMs;
  return Math.min(ARES_RISK_CONFIG.signalTtlMaxMs, Math.max(ARES_RISK_CONFIG.signalTtlMinMs, Math.round(base)));
}

export function evaluateBtcLeaderToHighBetaTrigger(params: {
  btcCandles: Candle[];
  btcPrice: number;
  btcAtrPct: number;
  targetSymbol: string;
  targetCandles: Candle[];
  targetPrice: number;
  targetRsi15m: number;
  issuedAt: number;
  ttlMs?: number;
  now?: number;
}): BtcLeaderSweepTrigger {
  const {
    btcCandles,
    btcPrice,
    btcAtrPct,
    targetSymbol,
    targetCandles,
    targetPrice,
    targetRsi15m,
    issuedAt,
    ttlMs,
    now = Date.now(),
  } = params;

  const effectiveTtlMs = clampSignalTtlMs(ttlMs);
  const expiresAt = issuedAt + effectiveTtlMs;
  const remainingMs = Math.max(0, expiresAt - now);
  const isExpired = now > expiresAt;

  const volatilityRegime = detectVolatilityRegime({
    candles: targetCandles.length >= 15 ? targetCandles : btcCandles,
    currentPrice: targetPrice > 0 ? targetPrice : btcPrice,
    symbol: targetSymbol,
  });

  if (btcCandles.length < 22 || btcPrice <= 0) {
    return {
      signalId: `none_${issuedAt}`,
      leaderSymbol: 'BTC-PERP',
      targetSymbol,
      side: 'NONE',
      leaderSweepType: 'NONE',
      betaRatio: 1,
      targetLagPct: 0,
      issuedAt,
      ttlMs: effectiveTtlMs,
      expiresAt,
      remainingMs,
      isExpired,
      volatilityRegime,
      antiTop: { passed: true, rangePositionPct: 50, extensionFromExtremePct: 0, reason: 'Sin señal BTC activa' },
      authorized: false,
      reason: 'Esperando velas 15m de BTC Líder para detectar barrida de liquidez.',
    };
  }

  const btcLast = btcCandles[btcCandles.length - 1];
  const btcPrev = btcCandles.slice(-21, -1);
  const btcSwingHigh = Math.max(...btcPrev.map((c) => c.high));
  const btcSwingLow = Math.min(...btcPrev.map((c) => c.low));
  const btcSmaVol = btcPrev.reduce((s, c) => s + c.volume, 0) / Math.max(1, btcPrev.length);

  const btcSweep = detectSweepAndInducement({
    symbol: 'BTC-PERP',
    candle: btcLast,
    swingLow: btcSwingLow,
    swingHigh: btcSwingHigh,
    smaVol20: btcSmaVol,
    atrPct: btcAtrPct,
    nearestMacroPoolDistPct: 99,
  });

  // Also detect SFP on previous BTC candle if current candle confirmed the reversal
  const btcPrev1 = btcCandles[btcCandles.length - 2];
  const btcPrevWindow = btcCandles.slice(-12, -2);
  const btcLocalLow = btcPrevWindow.length ? Math.min(...btcPrevWindow.map((c) => c.low)) : btcSwingLow;
  const btcLocalHigh = btcPrevWindow.length ? Math.max(...btcPrevWindow.map((c) => c.high)) : btcSwingHigh;
  const btcSfpLong = btcPrev1.low < btcLocalLow && btcLast.close > btcLocalLow && btcLast.close >= btcLast.open;
  const btcSfpShort = btcPrev1.high > btcLocalHigh && btcLast.close < btcLocalHigh && btcLast.close <= btcLast.open;

  const leaderSweepType: 'SSL_LONG' | 'BSL_SHORT' | 'NONE' =
    btcSweep.type !== 'NONE'
      ? btcSweep.type
      : btcSfpLong
      ? 'SSL_LONG'
      : btcSfpShort
      ? 'BSL_SHORT'
      : 'NONE';

  const side: 'LONG' | 'SHORT' | 'NONE' =
    leaderSweepType === 'SSL_LONG' ? 'LONG' : leaderSweepType === 'BSL_SHORT' ? 'SHORT' : 'NONE';

  // Estimate relative Beta between high-beta target (e.g. ZEC-PERP) and BTC leader
  const btcReturnPct = btcPrev1.close > 0 ? ((btcLast.close - btcPrev1.close) / btcPrev1.close) * 100 : 0;
  const tgtLast = targetCandles[targetCandles.length - 1];
  const tgtPrev1 = targetCandles[targetCandles.length - 2];
  const tgtReturnPct =
    tgtLast && tgtPrev1 && tgtPrev1.close > 0
      ? ((tgtLast.close - tgtPrev1.close) / tgtPrev1.close) * 100
      : 0;
  const betaRatio = Number(
    Math.min(4.0, Math.max(1.0, Math.abs(btcReturnPct) > 0.05 ? Math.abs(tgtReturnPct / btcReturnPct) : 1.45)).toFixed(2)
  );
  const targetLagPct = Number((btcReturnPct * betaRatio - tgtReturnPct).toFixed(2));

  const antiTop = evaluateAntiTopFilter({
    side: side === 'SHORT' ? 'SHORT' : 'LONG',
    candles: targetCandles,
    currentPrice: targetPrice,
    rsi15m: targetRsi15m,
  });

  const signalId = `btc_${leaderSweepType}_${targetSymbol}_${Math.floor(issuedAt / effectiveTtlMs)}`;

  if (side === 'NONE') {
    return {
      signalId,
      leaderSymbol: 'BTC-PERP',
      targetSymbol,
      side: 'NONE',
      leaderSweepType: 'NONE',
      betaRatio,
      targetLagPct,
      issuedAt,
      ttlMs: effectiveTtlMs,
      expiresAt,
      remainingMs,
      isExpired: false,
      volatilityRegime,
      antiTop,
      authorized: false,
      reason: `BTC Líder sin barrida SSL/BSL activa · ${volatilityRegime.regime}`,
    };
  }

  if (isExpired) {
    return {
      signalId,
      leaderSymbol: 'BTC-PERP',
      targetSymbol,
      side,
      leaderSweepType,
      betaRatio,
      targetLagPct,
      issuedAt,
      ttlMs: effectiveTtlMs,
      expiresAt,
      remainingMs: 0,
      isExpired: true,
      volatilityRegime,
      antiTop,
      authorized: false,
      reason: `EXPIRED_TTL: Señal ${leaderSweepType} de BTC hacia ${targetSymbol} caducó (> ${(effectiveTtlMs / 1000).toFixed(0)}s).`,
    };
  }

  if (!volatilityRegime.entryAuthorized) {
    return {
      signalId,
      leaderSymbol: 'BTC-PERP',
      targetSymbol,
      side,
      leaderSweepType,
      betaRatio,
      targetLagPct,
      issuedAt,
      ttlMs: effectiveTtlMs,
      expiresAt,
      remainingMs,
      isExpired: false,
      volatilityRegime,
      antiTop,
      authorized: false,
      reason: volatilityRegime.reason,
    };
  }

  if (!antiTop.passed) {
    return {
      signalId,
      leaderSymbol: 'BTC-PERP',
      targetSymbol,
      side,
      leaderSweepType,
      betaRatio,
      targetLagPct,
      issuedAt,
      ttlMs: effectiveTtlMs,
      expiresAt,
      remainingMs,
      isExpired: false,
      volatilityRegime,
      antiTop,
      authorized: false,
      reason: antiTop.reason,
    };
  }

  return {
    signalId,
    leaderSymbol: 'BTC-PERP',
    targetSymbol,
    side,
    leaderSweepType,
    betaRatio,
    targetLagPct,
    issuedAt,
    ttlMs: effectiveTtlMs,
    expiresAt,
    remainingMs,
    isExpired: false,
    volatilityRegime,
    antiTop,
    authorized: true,
    reason: `DISPARADOR BTC LÍDER (${leaderSweepType}) -> ALTA BETA ${targetSymbol} (Beta ${betaRatio}x) · TTL ${(remainingMs / 1000).toFixed(1)}s · ${volatilityRegime.regime} · ${antiTop.reason}`,
  };
}

/**
 * Generates a Hyperliquid-compliant 128-bit hex Client Order ID (cloid): "0x" + 32 hex chars.
 * Guarantees deterministic anti-duplicity across retries and endpoint failovers.
 */
export function buildDeterministicCloid(seed: string): `0x${string}` {
  let h1 = 0x811c9dc5;
  let h2 = 0xdeadbeef;
  let h3 = 0x9e3779b9;
  let h4 = 0x243f6a88;
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
    h3 = Math.imul(h3 ^ (ch * 31), 0xc2b2ae35) >>> 0;
    h4 = Math.imul(h4 ^ (ch + 17), 0x27d4eb2f) >>> 0;
  }
  const hex =
    h1.toString(16).padStart(8, '0') +
    h2.toString(16).padStart(8, '0') +
    h3.toString(16).padStart(8, '0') +
    h4.toString(16).padStart(8, '0');
  return `0x${hex}`;
}

export interface GlobalCandidateEvalResult {
  candidate: GlobalMarketCandidate;
  stopLoss: number;
  takeProfit2: number;
  atrPct: number;
  slDist: number;
  signalIssuedAt: number;
  signalExpiresAt: number;
  ttlMs: number;
  sweepKey: string;
}

function calcRsi14Simple(candles: Candle[]): number {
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
  return Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
}

function detectQuickSweepAndSfp(params: {
  symbol: string;
  candles: Candle[];
  atrPct: number;
}) {
  const { symbol, candles, atrPct } = params;
  if (candles.length < 22) {
    return {
      sweepType: 'NONE' as 'SSL_LONG' | 'BSL_SHORT' | 'NONE',
      wickRatio: 0,
      volumeRatio: 1,
      blockedByInducement: false,
      inducementThresholdPct: 2.0,
      nearestDistPct: 0,
      isSfpLong: false,
      isSfpShort: false,
      swingHigh: 0,
      swingLow: 0,
      sweptLevel: 0,
      sweepWickLow: 0,
      sweepWickHigh: 0,
    };
  }

  const last = candles[candles.length - 1];
  const prevCandles = candles.slice(-21, -1);
  const swingHigh = Math.max(...prevCandles.map((c) => c.high));
  const swingLow = Math.min(...prevCandles.map((c) => c.low));
  const smaVol20 = prevCandles.reduce((s, c) => s + c.volume, 0) / Math.max(1, prevCandles.length) || 1;

  const recent15 = candles.slice(-15);
  const minorLow = Math.min(...recent15.slice(-4).map((c) => c.low));
  const majorLow = Math.min(...recent15.map((c) => c.low));
  const minorHigh = Math.max(...recent15.slice(-4).map((c) => c.high));
  const majorHigh = Math.max(...recent15.map((c) => c.high));
  const lowDistPct = minorLow > 0 ? ((minorLow - majorLow) / minorLow) * 100 : 99;
  const highDistPct = minorHigh > 0 ? ((majorHigh - minorHigh) / minorHigh) * 100 : 99;
  const isShortCand = last.high > swingHigh && last.close < swingHigh;
  const nearestMacroPoolDistPct = isShortCand
    ? highDistPct > 0.15
      ? highDistPct
      : 99
    : lowDistPct > 0.15
    ? lowDistPct
    : 99;

  const sweep = detectSweepAndInducement({
    symbol,
    candle: last,
    swingLow,
    swingHigh,
    smaVol20,
    atrPct,
    nearestMacroPoolDistPct,
  });

  const recent10 = candles.slice(-10);
  const prev = recent10[recent10.length - 2];
  const maxHigh = Math.max(...recent10.slice(0, 8).map((c) => c.high));
  const minLow = Math.min(...recent10.slice(0, 8).map((c) => c.low));
  const isSfpShort = Boolean(prev && prev.high > maxHigh && last.close < maxHigh);
  const isSfpLong = Boolean(prev && prev.low < minLow && last.close > minLow);

  const avgVol15 = recent15.reduce((s, c) => s + c.volume, 0) / Math.max(1, recent15.length) || 1;
  const weakVol = last.volume < avgVol15 * 1.05;
  const trapBlocked =
    weakVol &&
    ((lowDistPct > 0.15 && lowDistPct < sweep.inducementThresholdPct) ||
      (highDistPct > 0.15 && highDistPct < sweep.inducementThresholdPct));

  const sweepWickLow = sweep.type === 'SSL_LONG'
    ? last.low
    : isSfpLong && prev
    ? Math.min(prev.low, last.low)
    : Math.min(swingLow, last.low);
  const sweepWickHigh = sweep.type === 'BSL_SHORT'
    ? last.high
    : isSfpShort && prev
    ? Math.max(prev.high, last.high)
    : Math.max(swingHigh, last.high);
  const sweptLevel =
    sweep.type === 'SSL_LONG'
      ? swingLow
      : sweep.type === 'BSL_SHORT'
      ? swingHigh
      : isSfpLong
      ? minLow
      : isSfpShort
      ? maxHigh
      : (swingHigh + swingLow) / 2;

  return {
    sweepType: sweep.type,
    wickRatio: sweep.wickRatio,
    volumeRatio: sweep.volumeRatio,
    blockedByInducement: sweep.blockedByInducement || trapBlocked,
    inducementThresholdPct: sweep.inducementThresholdPct,
    nearestDistPct: Number((lowDistPct > 0.15 ? lowDistPct : highDistPct).toFixed(2)),
    isSfpLong,
    isSfpShort,
    swingHigh,
    swingLow,
    sweptLevel,
    sweepWickLow,
    sweepWickHigh,
  };
}

/**
 * EVALUADOR MULTI-MERCADO GLOBAL DETERMINISTA (5 MOTORES + ORÁCULO 1H + LIQUIDEZ/SPREAD)
 * Pure TypeScript without browser/DOM/LLM dependencies; $0 Gemini API cost per scan.
 */
export function evaluateGlobalFiveEngineCandidate(params: {
  coin: string;
  assetIndex: number;
  szDecimals?: number;
  price: number;
  prevDayPx: number;
  dayNtlVlm: number;
  openInterestUsd: number;
  maxLeverage: number;
  candles15m: Candle[];
  btcCandles15m: Candle[];
  btcPrice: number;
  btc1hChangePct: number;
  btcAtrPct: number;
  dataStale: boolean;
  bestBid?: number;
  bestAsk?: number;
  bidDepthUsd?: number;
  askDepthUsd?: number;
  orderbookImbalance?: number;
  ttlMs?: number;
  trackedIssuedAt?: number;
  trackedSweepKey?: string;
  hasOpenPosition?: boolean;
  isLocked?: boolean;
  reinforcedPatterns?: string[];
  penalizedPatterns?: string[];
  now?: number;
}): GlobalCandidateEvalResult {
  const {
    coin,
    assetIndex,
    szDecimals,
    price,
    prevDayPx,
    dayNtlVlm,
    openInterestUsd,
    maxLeverage,
    candles15m,
    btcCandles15m,
    btcPrice,
    btc1hChangePct,
    btcAtrPct,
    dataStale,
    bestBid = 0,
    bestAsk = 0,
    bidDepthUsd = 0,
    askDepthUsd = 0,
    orderbookImbalance = 0,
    ttlMs,
    trackedIssuedAt,
    trackedSweepKey,
    hasOpenPosition = false,
    isLocked = false,
    reinforcedPatterns = [],
    penalizedPatterns = [],
    now = Date.now(),
  } = params;

  const symbol = `${coin}-PERP`;
  const effectiveTtlMs = clampSignalTtlMs(ttlMs);
  const roundedPrice = roundHyperliquidTickPrice(price, szDecimals);
  const change24hPct =
    prevDayPx > 0 && price > 0 ? Number((((price - prevDayPx) / prevDayPx) * 100).toFixed(2)) : 0;

  const liquidity = evaluateLiquidityAndSpreadGuard({
    coin,
    dayNtlVlm,
    openInterestUsd,
    bestBid,
    bestAsk,
    bidDepthUsd,
    askDepthUsd,
  });

  const volRegime = detectVolatilityRegime({
    candles: candles15m,
    currentPrice: price,
    symbol,
  });

  const rsi15m = calcRsi14Simple(candles15m);
  const atrPctFrac = volRegime.atrPct > 0 ? volRegime.atrPct / 100 : 0.012;
  const sweepInfo = detectQuickSweepAndSfp({
    symbol,
    candles: candles15m,
    atrPct: atrPctFrac,
  });

  const isLeaderBtc = coin.toUpperCase() === 'BTC';
  const last15mTime = candles15m.length ? (candles15m[candles15m.length - 1] as any).time || 0 : 0;
  const btcLastTime = btcCandles15m.length ? (btcCandles15m[btcCandles15m.length - 1] as any).time || 0 : 0;

  // Probe BTC Leader trigger
  const btcProbe = evaluateBtcLeaderToHighBetaTrigger({
    btcCandles: btcCandles15m,
    btcPrice,
    btcAtrPct,
    targetSymbol: symbol,
    targetCandles: candles15m,
    targetPrice: price,
    targetRsi15m: rsi15m,
    issuedAt: now,
    ttlMs: effectiveTtlMs,
    now,
  });

  const sweepSignalTag =
    sweepInfo.sweepType !== 'NONE'
      ? sweepInfo.sweepType
      : sweepInfo.isSfpLong
      ? 'SFP_LONG'
      : sweepInfo.isSfpShort
      ? 'SFP_SHORT'
      : !isLeaderBtc && btcProbe.leaderSweepType !== 'NONE'
      ? `BTC_${btcProbe.leaderSweepType}`
      : 'NONE';

  const sweepKey = `${sweepSignalTag}:${last15mTime}:${btcLastTime}`;
  const signalIssuedAt =
    sweepSignalTag !== 'NONE' && trackedSweepKey === sweepKey && trackedIssuedAt
      ? trackedIssuedAt
      : now;
  const signalExpiresAt = signalIssuedAt + effectiveTtlMs;
  const ttlRemainingMs = Math.max(0, signalExpiresAt - now);
  const isExpired = sweepSignalTag !== 'NONE' && now > signalExpiresAt;

  // Motor 1: Barridas & SFP + BTC Líder
  const btcLeaderLong = !isLeaderBtc && btcProbe.leaderSweepType === 'SSL_LONG' && !isExpired;
  const btcLeaderShort = !isLeaderBtc && btcProbe.leaderSweepType === 'BSL_SHORT' && !isExpired;
  const isSslConfirmed = sweepInfo.sweepType === 'SSL_LONG' || sweepInfo.isSfpLong || btcLeaderLong;
  const isBslConfirmed = sweepInfo.sweepType === 'BSL_SHORT' || sweepInfo.isSfpShort || btcLeaderShort;

  const votes: EngineVote[] = [];
  let bullW = 0;
  let bearW = 0;

  if (isSslConfirmed) {
    votes.push('LONG');
    bullW += 28;
  } else if (isBslConfirmed) {
    votes.push('SHORT');
    bearW += 28;
  } else {
    votes.push('NEUTRAL');
  }

  // Motor 2: SMC (Order Block + FVG + BOS)
  if (candles15m.length >= 5) {
    const c1 = candles15m[candles15m.length - 3];
    const c3 = candles15m[candles15m.length - 1];
    const recentMove = c3.close - c1.open;
    const hasFvg = c3.low > c1.high || c3.high < c1.low;
    const pts = 18 + (hasFvg ? 4 : 0);
    if (recentMove > 0) {
      votes.push('LONG');
      bullW += pts;
    } else if (recentMove < 0) {
      votes.push('SHORT');
      bearW += pts;
    } else {
      votes.push('NEUTRAL');
    }
  } else {
    votes.push('NEUTRAL');
  }

  // Motor 3: Wyckoff & RSI 15m
  if (rsi15m <= 46) {
    votes.push('LONG');
    bullW += 18;
  } else if (rsi15m >= 54) {
    votes.push('SHORT');
    bearW += 18;
  } else {
    votes.push('NEUTRAL');
  }

  // Motor 4: Order Flow L2 Imbalance & Candle Delta Proxy
  const lastCandle = candles15m[candles15m.length - 1];
  const prevCandle = candles15m[candles15m.length - 2];
  const bodyRatio =
    lastCandle && lastCandle.high > lastCandle.low
      ? (lastCandle.close - lastCandle.open) / (lastCandle.high - lastCandle.low)
      : 0;
  const deltaProxy = lastCandle && prevCandle ? lastCandle.close - prevCandle.open : 0;
  if ((orderbookImbalance >= 4 && deltaProxy >= 0) || (orderbookImbalance >= 0 && bodyRatio > 0.32)) {
    votes.push('LONG');
    bullW += 18;
  } else if ((orderbookImbalance <= -4 && deltaProxy <= 0) || (orderbookImbalance <= 0 && bodyRatio < -0.32)) {
    votes.push('SHORT');
    bearW += 18;
  } else {
    votes.push('NEUTRAL');
  }

  // Motor 5: ICT Killzone & Memoria Adaptativa
  const utcHour = new Date(now).getUTCHours();
  const inKillzone = (utcHour >= 2 && utcHour < 5) || (utcHour >= 12 && utcHour < 15) || (utcHour >= 18 && utcHour < 20);
  const candSide: 'LONG' | 'SHORT' = bullW >= bearW ? 'LONG' : 'SHORT';
  const symSideKey = `${symbol} ${candSide}`;
  const isReinf = reinforcedPatterns.includes(symSideKey);
  const isPenal = penalizedPatterns.includes(symSideKey);
  let ictVote: EngineVote = candSide;
  if (isPenal && sweepInfo.volumeRatio < 1.8) ictVote = 'NEUTRAL';
  else if (bullW === bearW && !inKillzone && !isReinf) ictVote = 'NEUTRAL';
  votes.push(ictVote);

  const consensus = computeFiveEngineConsensus(votes);
  const dominantSide: 'LONG' | 'SHORT' = consensus.action !== 'HOLD' ? consensus.action : candSide;

  const oracleGate = evaluateDirectionalOracle({
    btc1hChangePct,
    dataStale,
    hasConfirmedSslSweep: isSslConfirmed,
    hasConfirmedBslSweep: isBslConfirmed,
  });

  const antiTop = evaluateAntiTopFilter({
    side: dominantSide,
    candles: candles15m,
    currentPrice: price,
    rsi15m,
  });

  const rawAtr = price * atrPctFrac;
  const wickBufferFrac = Math.max(0.002, Math.min(0.005, atrPctFrac * 0.28));
  const minSlDist = price * 0.006;
  const maxSlDist = price * (ARES_RISK_CONFIG.maxSlDistancePct * 0.96);
  const atrSlDist = price > 0 ? Math.min(maxSlDist, Math.max(price * 0.008, rawAtr * 0.72)) : 0;

  let rawSlPrice = 0;
  if (price > 0) {
    if (dominantSide === 'LONG') {
      const hasWick = sweepInfo.sweepWickLow > 0 && sweepInfo.sweepWickLow < price;
      const behindWick = hasWick ? sweepInfo.sweepWickLow * (1 - wickBufferFrac) : price - atrSlDist;
      const clampedDist = Math.min(maxSlDist, Math.max(minSlDist, price - behindWick));
      rawSlPrice = price - clampedDist;
    } else {
      const hasWick = sweepInfo.sweepWickHigh > 0 && sweepInfo.sweepWickHigh > price;
      const behindWick = hasWick ? sweepInfo.sweepWickHigh * (1 + wickBufferFrac) : price + atrSlDist;
      const clampedDist = Math.min(maxSlDist, Math.max(minSlDist, behindWick - price));
      rawSlPrice = price + clampedDist;
    }
  }

  const stopLoss = roundHyperliquidTickPrice(rawSlPrice, szDecimals);
  const slDist = price > 0 ? Math.abs(price - stopLoss) : 0;
  const takeProfit2 =
    price > 0
      ? roundHyperliquidTickPrice(
          dominantSide === 'LONG' ? price + slDist * 2.5 : price - slDist * 2.5,
          szDecimals
        )
      : 0;
  const sweptLevelRounded =
    sweepInfo.sweptLevel > 0 ? roundHyperliquidTickPrice(sweepInfo.sweptLevel, szDecimals) : undefined;

  let blockReason = '';
  if (!liquidity.passed) blockReason = liquidity.reason;
  else if (hasOpenPosition) blockReason = `Posición abierta en ${coin}`;
  else if (isLocked) blockReason = `Orden en curso / lock en ${coin}`;
  else if (candles15m.length < 22) blockReason = `Sincronizando velas 15m (${candles15m.length}/22)`;
  else if (!oracleGate.allowLong && !oracleGate.allowShort) blockReason = oracleGate.reason;
  else if (!volRegime.entryAuthorized) blockReason = volRegime.reason;
  else if (isExpired) blockReason = `EXPIRED_TTL (> ${(effectiveTtlMs / 1000).toFixed(0)}s)`;
  else if (!antiTop.passed) blockReason = antiTop.reason;
  else if (sweepInfo.blockedByInducement) blockReason = `Inducement detectado (${sweepInfo.nearestDistPct}%)`;
  else if (consensus.action === 'HOLD' || consensus.alignedCount < 3) {
    blockReason = `Consenso ${consensus.alignedCount}/5 (< 3/5)`;
  } else if (dominantSide === 'LONG' && !oracleGate.allowLong) blockReason = oracleGate.reason;
  else if (dominantSide === 'SHORT' && !oracleGate.allowShort) blockReason = oracleGate.reason;
  else if (dominantSide === 'LONG' && rsi15m > 74) blockReason = `RSI sobrecompra (${rsi15m})`;
  else if (dominantSide === 'SHORT' && rsi15m < 26) blockReason = `RSI sobreventa (${rsi15m})`;

  const authorized = !blockReason;
  const action: 'LONG' | 'SHORT' | 'HOLD' = authorized ? dominantSide : 'HOLD';

  const sweepBonus =
    sweepInfo.sweepType !== 'NONE'
      ? Math.round(sweepInfo.wickRatio * 20 + Math.min(15, sweepInfo.volumeRatio * 4))
      : sweepInfo.isSfpLong || sweepInfo.isSfpShort
      ? 18
      : btcLeaderLong || btcLeaderShort
      ? 12
      : 0;

  const spreadPenalty = liquidity.spreadPct > 0 ? Math.min(15, liquidity.spreadPct * 25) : 0;
  const liqBonus = dayNtlVlm >= 50_000_000 ? 8 : dayNtlVlm >= 10_000_000 ? 4 : 0;
  const sweepQualityScore = Number(
    (
      consensus.score +
      sweepBonus +
      liqBonus +
      (authorized ? 20 : 0) +
      (volRegime.regime === 'EXPANSION_OPTIMAL' ? 8 : 0) -
      (sweepInfo.blockedByInducement ? 25 : 0) -
      spreadPenalty
    ).toFixed(1)
  );

  const status: GlobalCandidateStatus = !liquidity.passed
    ? 'ILIQUIDO'
    : hasOpenPosition
    ? 'EN_POSICION'
    : isLocked
    ? 'LOCKED'
    : authorized
    ? 'DISPARANDO'
    : 'ESPERA';

  const reason = authorized
    ? `CONSENSO ${action} ${consensus.alignedCount}/5 (${consensus.score}%) · ${sweepSignalTag} · ${liquidity.reason}`
    : blockReason;

  return {
    candidate: {
      coin,
      symbol,
      assetIndex,
      szDecimals,
      price: roundedPrice,
      change24hPct,
      dayNtlVlm: Math.round(dayNtlVlm),
      openInterestUsd: Math.round(openInterestUsd),
      maxLeverage: Math.min(ARES_RISK_CONFIG.maxLeverage, Math.max(1, maxLeverage)),
      action,
      authorized,
      unifiedScore: consensus.score,
      alignedPillarsCount: consensus.alignedCount,
      sweepType: sweepSignalTag,
      sweptLevel: sweptLevelRounded,
      wickRatio: sweepInfo.wickRatio,
      atrPct: volRegime.atrPct,
      sweepQualityScore,
      spreadPct: liquidity.spreadPct,
      l2DepthUsd: liquidity.l2DepthUsd,
      liquidityPassed: liquidity.passed,
      liquidityReason: liquidity.reason,
      status,
      reason,
      updatedAt: now,
      ttlRemainingMs,
    },
    stopLoss,
    takeProfit2,
    atrPct: volRegime.atrPct,
    slDist,
    signalIssuedAt,
    signalExpiresAt,
    ttlMs: effectiveTtlMs,
    sweepKey,
  };
}


export interface GlobalEngineEvaluation {
  coin: string;
  symbol: string;
  action: 'LONG' | 'SHORT' | 'HOLD';
  dominantSide: 'LONG' | 'SHORT';
  authorized: boolean;
  unifiedScore: number;
  alignedPillarsCount: number;
  sweepType: 'SSL_SWEEP_BULLISH' | 'BSL_SWEEP_BEARISH' | 'FALSE_BREAKOUT_BEAR_TRAP' | 'FALSE_BREAKOUT_BULL_TRAP' | 'BTC_LEADER_SSL' | 'BTC_LEADER_BSL' | 'NONE';
  sweptLevel: number;
  sweepQualityScore: number;
  wickRatio: number;
  volumeMultiplier: number;
  atrPct: number;
  slDist: number;
  volatilityRegime: VolatilityRegimeResult;
  antiTop: AntiTopCheckResult;
  rsi15m: number;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  reason: string;
}

/**
 * Evaluador puro de los 5 Motores Técnicos + Oráculo 1H para escaneo global multi-mercado
 * (cero dependencias del DOM para correr idéntico en Node 22 server y navegador).
 */
export function evaluateGlobalFiveEngineSignal(params: {
  coin: string;
  price: number;
  szDecimals?: number;
  candles15m: Candle[];
  btcCandles15m: Candle[];
  btcPrice: number;
  btc1hChangePct: number;
  dataStale: boolean;
  orderbookImbalance?: number;
  cvdProxy?: number;
  reinforcedPatterns?: string[];
  penalizedPatterns?: string[];
}): GlobalEngineEvaluation {
  const {
    coin,
    price,
    szDecimals,
    candles15m,
    btcCandles15m,
    btcPrice,
    btc1hChangePct,
    dataStale,
    orderbookImbalance = 0,
    cvdProxy,
    reinforcedPatterns = [],
    penalizedPatterns = [],
  } = params;

  const symbol = `${coin}-PERP`;
  const volatilityRegime = detectVolatilityRegime({
    candles: candles15m,
    currentPrice: price,
    symbol,
  });

  // Calculate RSI 14
  let rsi15m = 50;
  if (candles15m.length >= 15) {
    const changes: number[] = [];
    for (let i = 1; i < candles15m.length; i++) {
      changes.push(candles15m[i].close - candles15m[i - 1].close);
    }
    let avgGain = changes.slice(0, 14).reduce((a, b) => a + (b > 0 ? b : 0), 0) / 14;
    let avgLoss = changes.slice(0, 14).reduce((a, b) => a + (b < 0 ? Math.abs(b) : 0), 0) / 14;
    for (let i = 14; i < changes.length; i++) {
      const c = changes[i];
      avgGain = (avgGain * 13 + (c > 0 ? c : 0)) / 14;
      avgLoss = (avgLoss * 13 + (c < 0 ? Math.abs(c) : 0)) / 14;
    }
    if (avgLoss === 0) rsi15m = 100;
    else rsi15m = Number((100 - 100 / (1 + avgGain / avgLoss)).toFixed(2));
  }

  if (candles15m.length < 22 || price <= 0) {
    return {
      coin,
      symbol,
      action: 'HOLD',
      dominantSide: 'LONG',
      authorized: false,
      unifiedScore: 0,
      alignedPillarsCount: 0,
      sweepType: 'NONE',
      sweptLevel: 0,
      sweepQualityScore: 0,
      wickRatio: 0,
      volumeMultiplier: 1,
      atrPct: volatilityRegime.atrPct || 0,
      slDist: 0,
      volatilityRegime,
      antiTop: { passed: true, rangePositionPct: 50, extensionFromExtremePct: 0, reason: 'Sin velas suficientes' },
      rsi15m,
      entryPrice: roundHyperliquidTickPrice(price, szDecimals),
      stopLoss: 0,
      takeProfit1: 0,
      takeProfit2: 0,
      reason: 'Hidratando velas 15m...',
    };
  }

  const last = candles15m[candles15m.length - 1];
  const prev20 = candles15m.slice(-21, -1);
  const swingHigh = Math.max(...prev20.map((c) => c.high));
  const swingLow = Math.min(...prev20.map((c) => c.low));
  const smaVol20 = prev20.reduce((s, c) => s + c.volume, 0) / Math.max(1, prev20.length) || 1;
  const recent15 = candles15m.slice(-15);
  const minorLow = Math.min(...recent15.slice(-4).map((c) => c.low));
  const majorLow = Math.min(...recent15.map((c) => c.low));
  const minorHigh = Math.max(...recent15.slice(-4).map((c) => c.high));
  const majorHigh = Math.max(...recent15.map((c) => c.high));
  const lowDistPct = minorLow > 0 ? ((minorLow - majorLow) / minorLow) * 100 : 99;
  const highDistPct = minorHigh > 0 ? ((majorHigh - minorHigh) / minorHigh) * 100 : 99;
  const isShortCand = last.high > swingHigh && last.close < swingHigh;
  const nearestMacroPoolDistPct = isShortCand
    ? (highDistPct > 0.15 ? highDistPct : 99)
    : (lowDistPct > 0.15 ? lowDistPct : 99);

  const sweep = detectSweepAndInducement({
    symbol,
    candle: last,
    swingLow,
    swingHigh,
    smaVol20,
    atrPct: (volatilityRegime.atrPct || 1) / 100,
    nearestMacroPoolDistPct,
  });

  // SFP check (last vs prev window)
  const prev1 = candles15m[candles15m.length - 2];
  const recent10 = candles15m.slice(-10);
  const sfpMaxHigh = Math.max(...recent10.slice(0, 8).map((c) => c.high));
  const sfpMinLow = Math.min(...recent10.slice(0, 8).map((c) => c.low));
  const isBullTrap = prev1.high > sfpMaxHigh && last.close < sfpMaxHigh;
  const isBearTrap = prev1.low < sfpMinLow && last.close > sfpMinLow;

  // BTC Leader correlation (all altcoins benefit when BTC confirms a clean institutional sweep)
  const isAltcoin = coin !== 'BTC';
  const btcTrig = evaluateBtcLeaderToHighBetaTrigger({
    btcCandles: btcCandles15m.length >= 22 ? btcCandles15m : candles15m,
    btcPrice: btcPrice > 0 ? btcPrice : price,
    btcAtrPct: 0.01,
    targetSymbol: symbol,
    targetCandles: candles15m,
    targetPrice: price,
    targetRsi15m: rsi15m,
    issuedAt: Date.now(),
  });

  const isSslConfirmed =
    sweep.type === 'SSL_LONG' ||
    isBearTrap ||
    (isAltcoin && btcTrig.leaderSweepType === 'SSL_LONG');
  const isBslConfirmed =
    sweep.type === 'BSL_SHORT' ||
    isBullTrap ||
    (isAltcoin && btcTrig.leaderSweepType === 'BSL_SHORT');

  const votes: EngineVote[] = [];
  let bullWeight = 0;
  let bearWeight = 0;

  // Motor 1: Barridas & SFP
  if (isSslConfirmed && !isBslConfirmed) {
    bullWeight += 28;
    votes.push('LONG');
  } else if (isBslConfirmed && !isSslConfirmed) {
    bearWeight += 28;
    votes.push('SHORT');
  } else {
    votes.push('NEUTRAL');
  }

  // Motor 2: Estructura SMC (Order Block + BOS + FVG proxy)
  const last4 = candles15m.slice(-4);
  const obLow = Math.min(...last4.map((c) => c.low));
  const obHigh = Math.max(...last4.map((c) => c.high));
  const nearBullOb = price >= obLow && price <= obLow + (obHigh - obLow) * 0.42 && last.close >= last.open;
  const nearBearOb = price <= obHigh && price >= obHigh - (obHigh - obLow) * 0.42 && last.close <= last.open;
  const bullishBos = last.close > Math.max(...candles15m.slice(-12, -2).map((c) => c.high)) * 0.998;
  const bearishBos = last.close < Math.min(...candles15m.slice(-12, -2).map((c) => c.low)) * 1.002;
  if (nearBullOb || bullishBos) {
    bullWeight += 20;
    votes.push('LONG');
  } else if (nearBearOb || bearishBos) {
    bearWeight += 20;
    votes.push('SHORT');
  } else {
    votes.push('NEUTRAL');
  }

  // Motor 3: Wyckoff & RSI 15m
  if (rsi15m >= 25 && rsi15m <= 46) {
    bullWeight += 18;
    votes.push('LONG');
  } else if (rsi15m >= 54 && rsi15m <= 75) {
    bearWeight += 18;
    votes.push('SHORT');
  } else {
    votes.push('NEUTRAL');
  }

  // Motor 4: Order Flow L2 / CVD Proxy
  const effectiveCvd =
    cvdProxy !== undefined
      ? cvdProxy
      : candles15m
          .slice(-4)
          .reduce((acc, c) => acc + (c.close >= c.open ? c.volume : -c.volume), 0);
  if (effectiveCvd > 0 && orderbookImbalance >= 3) {
    bullWeight += 18;
    votes.push('LONG');
  } else if (effectiveCvd < 0 && orderbookImbalance <= -3) {
    bearWeight += 18;
    votes.push('SHORT');
  } else if (orderbookImbalance >= 8) {
    bullWeight += 14;
    votes.push('LONG');
  } else if (orderbookImbalance <= -8) {
    bearWeight += 14;
    votes.push('SHORT');
  } else {
    votes.push('NEUTRAL');
  }

  // Motor 5: ICT Killzone & Memoria Adaptativa
  const utcHour = new Date().getUTCHours();
  const inKillzone = (utcHour >= 7 && utcHour <= 11) || (utcHour >= 12 && utcHour <= 16);
  const candidatePre: 'LONG' | 'SHORT' = bullWeight >= bearWeight ? 'LONG' : 'SHORT';
  const sweepLabel =
    sweep.type === 'SSL_LONG'
      ? 'SSL_SWEEP_BULLISH'
      : sweep.type === 'BSL_SHORT'
      ? 'BSL_SWEEP_BEARISH'
      : isBearTrap
      ? 'FALSE_BREAKOUT_BEAR_TRAP'
      : isBullTrap
      ? 'FALSE_BREAKOUT_BULL_TRAP'
      : isAltcoin && btcTrig.leaderSweepType === 'SSL_LONG'
      ? 'BTC_LEADER_SSL'
      : isAltcoin && btcTrig.leaderSweepType === 'BSL_SHORT'
      ? 'BTC_LEADER_BSL'
      : 'NONE';

  const symbolSideKey = `${symbol} ${candidatePre}`;
  const isPenalized =
    penalizedPatterns.includes(sweepLabel) || penalizedPatterns.includes(symbolSideKey);
  const isReinforced =
    reinforcedPatterns.includes(sweepLabel) || reinforcedPatterns.includes(symbolSideKey);

  let ictVote: EngineVote = candidatePre;
  if (isPenalized && sweep.volumeRatio < 1.8) ictVote = 'NEUTRAL';
  else if (bullWeight === bearWeight && !inKillzone && !isReinforced) ictVote = 'NEUTRAL';
  if (ictVote === 'LONG') bullWeight += 10;
  if (ictVote === 'SHORT') bearWeight += 10;
  votes.push(ictVote);

  const consensus = computeFiveEngineConsensus(votes);
  const dominantSide: 'LONG' | 'SHORT' =
    consensus.action !== 'HOLD' ? consensus.action : bullWeight >= bearWeight ? 'LONG' : 'SHORT';

  const oracleGate = evaluateDirectionalOracle({
    btc1hChangePct,
    dataStale,
    hasConfirmedSslSweep: isSslConfirmed,
    hasConfirmedBslSweep: isBslConfirmed,
  });

  const antiTop = evaluateAntiTopFilter({
    side: dominantSide,
    candles: candles15m,
    currentPrice: price,
    rsi15m,
  });

  const entryPrice = roundAdaptivePrice(price);
  const atrDollar = price * ((volatilityRegime.atrPct || 1.2) / 100);
  const stopDist = Math.min(
    entryPrice * (ARES_RISK_CONFIG.maxSlDistancePct * 0.92),
    Math.max(entryPrice * 0.008, atrDollar * 0.72)
  );
  const stopLoss = roundAdaptivePrice(
    dominantSide === 'LONG' ? entryPrice - stopDist : entryPrice + stopDist
  );
  const takeProfit1 = roundAdaptivePrice(
    dominantSide === 'LONG' ? entryPrice + stopDist * 1.5 : entryPrice - stopDist * 1.5
  );
  const takeProfit2 = roundAdaptivePrice(
    dominantSide === 'LONG' ? entryPrice + stopDist * 2.5 : entryPrice - stopDist * 2.5
  );

  const sweepQualityScore =
    sweep.type !== 'NONE'
      ? Math.min(98, Math.round(58 + sweep.wickRatio * 30 + Math.min(20, sweep.volumeRatio * 7)))
      : isBearTrap || isBullTrap
      ? 78
      : isAltcoin && btcTrig.leaderSweepType !== 'NONE'
      ? 70
      : Math.round(Math.min(55, 25 + sweep.volumeRatio * 10));

  let blockedReason: string | undefined;
  if (!oracleGate.allowLong && !oracleGate.allowShort) blockedReason = oracleGate.reason;
  else if (!volatilityRegime.entryAuthorized) blockedReason = volatilityRegime.reason;
  else if (!antiTop.passed) blockedReason = antiTop.reason;
  else if (sweep.blockedByInducement) blockedReason = sweep.reason;
  else if (consensus.action === 'HOLD' || consensus.alignedCount < 3) {
    blockedReason = `Consenso ${consensus.alignedCount}/5 (< 3/5)`;
  } else if (dominantSide === 'LONG' && !oracleGate.allowLong) blockedReason = oracleGate.reason;
  else if (dominantSide === 'SHORT' && !oracleGate.allowShort) blockedReason = oracleGate.reason;
  else if (dominantSide === 'LONG' && rsi15m > 74) blockedReason = `Sobrecompra RSI ${rsi15m}`;
  else if (dominantSide === 'SHORT' && rsi15m < 26) blockedReason = `Sobreventa RSI ${rsi15m}`;

  const authorized = !blockedReason;
  return {
    coin,
    symbol,
    action: authorized ? dominantSide : 'HOLD',
    dominantSide,
    authorized,
    unifiedScore: consensus.score,
    alignedPillarsCount: consensus.alignedCount,
    sweepType: sweepLabel,
    sweptLevel: dominantSide === 'LONG' ? (sweep.type === 'SSL_LONG' ? swingLow : last.low) : (sweep.type === 'BSL_SHORT' ? swingHigh : last.high),
    sweepQualityScore,
    wickRatio: sweep.wickRatio,
    volumeMultiplier: sweep.volumeRatio,
    atrPct: volatilityRegime.atrPct || 1.2,
    slDist: stopDist,
    volatilityRegime,
    antiTop,
    rsi15m,
    entryPrice,
    stopLoss,
    takeProfit1,
    takeProfit2,
    reason: authorized
      ? `${consensus.alignedCount}/5 motores ${dominantSide} · ${sweepLabel} · ATR ${volatilityRegime.atrPct}%`
      : blockedReason || 'Esperando confluencia',
  };
}
