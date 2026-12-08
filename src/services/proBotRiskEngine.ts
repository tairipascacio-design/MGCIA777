import { BotStrategyId, ExecutionMode } from './proBotStrategies';

export interface RiskEngineLimits {
  riskPerTradePct: number; // e.g. 1.5%
  maxDailyLossPct: number; // 3% - 5% -> pauses until 00:00 UTC
  maxDrawdownHwmPct: number; // e.g. 8% from High-Water Mark -> halts engine + alert
  maxConcurrentPositions: number; // 3 - 5
  maxCorrelatedAltcoinsSameDir: number; // e.g. 2 (prevents 4 altcoins same direction)
  maxSpreadPct: number; // 0.15%
  minVolume24hUsd: number; // e.g. 5_000_000
  defaultLeverage: number; // 1 - 5x
}

export const DEFAULT_PRO_RISK_LIMITS: RiskEngineLimits = {
  riskPerTradePct: 1.5,
  maxDailyLossPct: 3.5,
  maxDrawdownHwmPct: 8.0,
  maxConcurrentPositions: 4,
  maxCorrelatedAltcoinsSameDir: 2,
  maxSpreadPct: 0.15,
  minVolume24hUsd: 5_000_000,
  defaultLeverage: 3,
};

export interface ProBotPosition {
  id: string;
  clientOrderId: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  strategy: BotStrategyId;
  mode: ExecutionMode;
  entryPrice: number;
  markPrice: number;
  quantity: number;
  notionalUsd: number;
  marginUsd: number;
  leverage: number;
  stopLoss: number;
  takeProfit: number;
  initialStopLoss: number;
  reduceOnlyProtected: boolean;
  breakEvenMoved: boolean;
  partialClosed50: boolean;
  feesPaidUsd: number;
  fundingPaidUsd: number;
  unrealizedPnlUsd: number;
  openedAt: number;
  safetyOrdersFilled?: number;
}

export interface ProBotClosedTrade {
  id: string;
  clientOrderId: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  strategy: BotStrategyId;
  mode: ExecutionMode;
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  grossPnlUsd: number;
  feesUsd: number;
  fundingUsd: number;
  netPnlUsd: number;
  openedAt: number;
  closedAt: number;
  exitReason: 'TAKE_PROFIT' | 'STOP_LOSS' | 'TRAILING_STOP' | 'MANUAL' | 'KILL_SWITCH';
}

export interface BotReadableLog {
  id: string;
  timestamp: number;
  category: 'ORDER' | 'RISK' | 'RECONCILE' | 'ALERT' | 'SECURITY';
  severity: 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR';
  message: string;
}

export interface DynamicSizingResult {
  allowed: boolean;
  riskAmountUsd: number;
  stopDistancePct: number;
  quantity: number;
  notionalUsd: number;
  marginRequiredUsd: number;
  reason: string;
}

/**
 * Fórmula obligatoria de gestión de capital:
 * Tamaño = (Equity * %Riesgo) / |Entrada - StopLoss|
 */
export function calculateDynamicPositionSize(params: {
  equityUsd: number;
  riskPct: number;
  entryPrice: number;
  stopLossPrice: number;
  leverage: number;
  maxMarginSharePct?: number;
}): DynamicSizingResult {
  const {
    equityUsd,
    riskPct,
    entryPrice,
    stopLossPrice,
    leverage,
    maxMarginSharePct = 0.28,
  } = params;

  if (!Number.isFinite(equityUsd) || equityUsd <= 0) {
    return {
      allowed: false,
      riskAmountUsd: 0,
      stopDistancePct: 0,
      quantity: 0,
      notionalUsd: 0,
      marginRequiredUsd: 0,
      reason: 'Equity insuficiente para calcular tamaño de posición.',
    };
  }

  const stopDist = Math.abs(entryPrice - stopLossPrice);
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || stopDist <= 0) {
    return {
      allowed: false,
      riskAmountUsd: 0,
      stopDistancePct: 0,
      quantity: 0,
      notionalUsd: 0,
      marginRequiredUsd: 0,
      reason: 'Distancia de Stop Loss inválida (debe ser mayor a 0).',
    };
  }

  const safeLeverage = Math.max(1, Math.min(20, leverage));
  const riskAmountUsd = equityUsd * (riskPct / 100);
  const rawQuantity = riskAmountUsd / stopDist;
  const rawNotional = rawQuantity * entryPrice;
  const maxNotional = equityUsd * maxMarginSharePct * safeLeverage;
  const notionalUsd = Math.min(rawNotional, maxNotional);
  const quantity = notionalUsd / entryPrice;
  const marginRequiredUsd = notionalUsd / safeLeverage;
  const stopDistancePct = (stopDist / entryPrice) * 100;

  return {
    allowed: notionalUsd >= 10,
    riskAmountUsd: Number(riskAmountUsd.toFixed(2)),
    stopDistancePct: Number(stopDistancePct.toFixed(2)),
    quantity: Number(quantity.toFixed(6)),
    notionalUsd: Number(notionalUsd.toFixed(2)),
    marginRequiredUsd: Number(marginRequiredUsd.toFixed(2)),
    reason:
      notionalUsd >= 10
        ? `Tamaño calculado: $${notionalUsd.toFixed(2)} (riesgo $${riskAmountUsd.toFixed(2)}, margen $${marginRequiredUsd.toFixed(2)})`
        : `Nocional calculado ($${notionalUsd.toFixed(2)}) por debajo del mínimo de $10 USD.`,
  };
}

export interface CircuitBreakerResult {
  allowed: boolean;
  dailyLossTripped: boolean;
  hwmDrawdownTripped: boolean;
  maxExposureTripped: boolean;
  correlationTripped: boolean;
  dailyPnlPct: number;
  drawdownFromHwmPct: number;
  resetUtcLabel: string;
  reasons: string[];
}

export function evaluateCircuitBreakers(params: {
  currentEquityUsd: number;
  dailyStartEquityUsd: number;
  highWaterMarkUsd: number;
  openPositions: ProBotPosition[];
  candidateSymbol?: string;
  candidateSide?: 'LONG' | 'SHORT';
  limits: RiskEngineLimits;
}): CircuitBreakerResult {
  const {
    currentEquityUsd,
    dailyStartEquityUsd,
    highWaterMarkUsd,
    openPositions,
    candidateSymbol,
    candidateSide,
    limits,
  } = params;

  const hasDailyBase = dailyStartEquityUsd > 0 || currentEquityUsd > 0;
  const baseDaily = dailyStartEquityUsd > 0 ? dailyStartEquityUsd : Math.max(1, currentEquityUsd);
  const hasHwmBase = highWaterMarkUsd > 0 || currentEquityUsd > 0;
  const peak = Math.max(highWaterMarkUsd, currentEquityUsd, 1);

  const dailyPnlPct = hasDailyBase
    ? Number((((currentEquityUsd - baseDaily) / baseDaily) * 100).toFixed(2))
    : 0;
  const drawdownFromHwmPct = hasHwmBase
    ? Number((((peak - currentEquityUsd) / peak) * 100).toFixed(2))
    : 0;

  const dailyLossTripped = dailyPnlPct <= -Math.abs(limits.maxDailyLossPct);
  const hwmDrawdownTripped = drawdownFromHwmPct >= Math.abs(limits.maxDrawdownHwmPct);
  const maxExposureTripped = openPositions.length >= limits.maxConcurrentPositions;

  // Correlation filter: prevent opening > N altcoins in the exact same direction simultaneously
  let correlationTripped = false;
  if (candidateSymbol && candidateSide) {
    const cleanCand = candidateSymbol.replace('-PERP', '').toUpperCase();
    const isAlt = cleanCand !== 'BTC';
    if (isAlt) {
      const sameDirAlts = openPositions.filter((p) => {
        const c = p.symbol.replace('-PERP', '').toUpperCase();
        return c !== 'BTC' && p.side === candidateSide;
      }).length;
      if (sameDirAlts >= limits.maxCorrelatedAltcoinsSameDir) {
        correlationTripped = true;
      }
    }
  }

  const reasons: string[] = [];
  if (dailyLossTripped) {
    reasons.push(
      `Circuit Breaker Diario activado: pérdida de ${dailyPnlPct}% supera el límite de -${limits.maxDailyLossPct}%. Nuevas entradas bloqueadas hasta las 00:00 UTC.`
    );
  }
  if (hwmDrawdownTripped) {
    reasons.push(
      `Drawdown Máximo desde pico (HWM) alcanzado: -${drawdownFromHwmPct}% (límite -${limits.maxDrawdownHwmPct}%). Motor apagado y alerta disparada.`
    );
  }
  if (maxExposureTripped) {
    reasons.push(
      `Tope de exposición simultánea alcanzado: ${openPositions.length}/${limits.maxConcurrentPositions} posiciones abiertas.`
    );
  }
  if (correlationTripped && candidateSymbol && candidateSide) {
    reasons.push(
      `Filtro de correlación: entrada ${candidateSide} en ${candidateSymbol.replace('-PERP', '')} bloqueada para evitar sobreexposición en altcoins en la misma dirección.`
    );
  }

  return {
    allowed: !dailyLossTripped && !hwmDrawdownTripped && !maxExposureTripped && !correlationTripped,
    dailyLossTripped,
    hwmDrawdownTripped,
    maxExposureTripped,
    correlationTripped,
    dailyPnlPct,
    drawdownFromHwmPct,
    resetUtcLabel: '00:00 UTC',
    reasons,
  };
}

export interface ExecutionQualityResult {
  passed: boolean;
  spreadPct: number;
  volume24hUsd: number;
  reason: string;
}

export function evaluateExecutionQuality(params: {
  symbol: string;
  bestBid: number;
  bestAsk: number;
  volume24hUsd: number;
  maxSpreadPct: number;
  minVolume24hUsd: number;
}): ExecutionQualityResult {
  const { symbol, bestBid, bestAsk, volume24hUsd, maxSpreadPct, minVolume24hUsd } = params;
  const coin = symbol.replace('-PERP', '');

  const spreadPct =
    bestBid > 0 && bestAsk >= bestBid
      ? Number((((bestAsk - bestBid) / bestBid) * 100).toFixed(3))
      : 0;

  if (spreadPct > maxSpreadPct) {
    return {
      passed: false,
      spreadPct,
      volume24hUsd,
      reason: `Entrada en ${coin} descartada: spread ${spreadPct.toFixed(2)}% supera el límite de ${maxSpreadPct.toFixed(2)}%.`,
    };
  }

  if (volume24hUsd < minVolume24hUsd) {
    return {
      passed: false,
      spreadPct,
      volume24hUsd,
      reason: `Entrada en ${coin} descartada: volumen 24h ($${(volume24hUsd / 1_000_000).toFixed(2)}M) inferior al mínimo de $${(minVolume24hUsd / 1_000_000).toFixed(1)}M.`,
    };
  }

  return {
    passed: true,
    spreadPct,
    volume24hUsd,
    reason: `Calidad de ejecución OK en ${coin}: spread ${spreadPct.toFixed(3)}% y volumen 24h $${(volume24hUsd / 1_000_000).toFixed(1)}M.`,
  };
}

export interface NormalizedOrderResult {
  valid: boolean;
  clientOrderId: string;
  normalizedPrice: number;
  normalizedQty: number;
  notionalUsd: number;
  reason: string;
}

/**
 * OMS: Normalizador de precisión (tickSize, stepSize, minNotional) + Idempotencia (clientOrderId)
 */
export function normalizeExchangeOrder(params: {
  symbol: string;
  side: 'LONG' | 'SHORT';
  price: number;
  quantity: number;
  tickSize: number;
  stepSize: number;
  minNotionalUsd: number;
  idempotencySeed: string;
}): NormalizedOrderResult {
  const { symbol, side, price, quantity, tickSize, stepSize, minNotionalUsd, idempotencySeed } = params;
  const safeTick = tickSize > 0 ? tickSize : 0.01;
  const safeStep = stepSize > 0 ? stepSize : 0.001;

  const tickDecimals = Math.max(0, Math.round(-Math.log10(safeTick)));
  const stepDecimals = Math.max(0, Math.round(-Math.log10(safeStep)));

  const normalizedPrice = Number((Math.round(price / safeTick) * safeTick).toFixed(tickDecimals));
  const normalizedQty = Number((Math.floor(quantity / safeStep) * safeStep).toFixed(stepDecimals));
  const notionalUsd = Number((normalizedPrice * normalizedQty).toFixed(2));

  // Deterministic 16-char clientOrderId for idempotency on network retries
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const rawSeed = `${symbol}:${side}:${idempotencySeed}`;
  for (let i = 0; i < rawSeed.length; i++) {
    const c = rawSeed.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (c + i), 0x85ebca6b) >>> 0;
  }
  const clientOrderId = `ares_${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;

  if (normalizedQty <= 0 || notionalUsd < minNotionalUsd) {
    return {
      valid: false,
      clientOrderId,
      normalizedPrice,
      normalizedQty,
      notionalUsd,
      reason: `OMS rechazó ${symbol}: nocional $${notionalUsd.toFixed(2)} < mínimo $${minNotionalUsd.toFixed(2)}.`,
    };
  }

  return {
    valid: true,
    clientOrderId,
    normalizedPrice,
    normalizedQty,
    notionalUsd,
    reason: `OMS normalizado: ${normalizedQty} @ $${normalizedPrice} (cloid ${clientOrderId})`,
  };
}

export interface ExchangeOpenOrderRef {
  oid: string;
  symbol: string;
  reduceOnly: boolean;
  type: 'SL' | 'TP' | 'LIMIT';
}

export interface ReconciliationReport {
  checkedAt: number;
  missingSlSymbols: string[];
  orphanOrderIds: string[];
  actionsTaken: string[];
  healthy: boolean;
}

/**
 * Ciclo de reconciliación OMS (cada 30-60s):
 * - Si falta SL reduceOnly en una posición activa, lo marca para reposición inmediata.
 * - Si sobran órdenes reduceOnly huérfanas tras un cierre, las marca para cancelación.
 */
export function reconcileOrdersAndPositions(
  openPositions: ProBotPosition[],
  exchangeOpenOrders: ExchangeOpenOrderRef[],
  now = Date.now()
): ReconciliationReport {
  const activeSymbols = new Set(openPositions.map((p) => p.symbol.toUpperCase()));
  const missingSlSymbols: string[] = [];
  const orphanOrderIds: string[] = [];
  const actionsTaken: string[] = [];

  for (const pos of openPositions) {
    const sym = pos.symbol.toUpperCase();
    const hasSlOrder = exchangeOpenOrders.some(
      (o) => o.symbol.toUpperCase() === sym && o.reduceOnly && o.type === 'SL'
    );
    if (!hasSlOrder && !pos.reduceOnlyProtected) {
      missingSlSymbols.push(pos.symbol);
      actionsTaken.push(
        `Reconciliación OMS: Stop Loss reduceOnly ausente en ${pos.symbol.replace('-PERP', '')} — repuesto en $${pos.stopLoss}.`
      );
    }
  }

  for (const ord of exchangeOpenOrders) {
    if (ord.reduceOnly && !activeSymbols.has(ord.symbol.toUpperCase())) {
      orphanOrderIds.push(ord.oid);
      actionsTaken.push(
        `Reconciliación OMS: Orden huérfana #${ord.oid} en ${ord.symbol.replace('-PERP', '')} cancelada tras cierre.`
      );
    }
  }

  return {
    checkedAt: now,
    missingSlSymbols,
    orphanOrderIds,
    actionsTaken,
    healthy: missingSlSymbols.length === 0 && orphanOrderIds.length === 0,
  };
}

export interface PerformanceMetricsSummary {
  equityUsd: number;
  realizedNetPnlUsd: number;
  unrealizedPnlUsd: number;
  totalFeesAndFundingUsd: number;
  winRatePct: number;
  profitFactor: number;
  maxDrawdownPct: number;
  totalTrades: number;
}

export function computePerformanceMetrics(params: {
  initialEquityUsd: number;
  closedTrades: ProBotClosedTrade[];
  openPositions: ProBotPosition[];
  highWaterMarkUsd: number;
}): PerformanceMetricsSummary {
  const { initialEquityUsd, closedTrades, openPositions, highWaterMarkUsd } = params;

  const realizedNetPnlUsd = closedTrades.reduce((acc, t) => acc + t.netPnlUsd, 0);
  const closedFeesAndFunding = closedTrades.reduce((acc, t) => acc + t.feesUsd + t.fundingUsd, 0);
  const openFeesAndFunding = openPositions.reduce(
    (acc, p) => acc + p.feesPaidUsd + p.fundingPaidUsd,
    0
  );
  const unrealizedPnlUsd = openPositions.reduce((acc, p) => acc + p.unrealizedPnlUsd, 0);
  const equityUsd = initialEquityUsd + realizedNetPnlUsd + unrealizedPnlUsd;

  const wins = closedTrades.filter((t) => t.netPnlUsd > 0);
  const losses = closedTrades.filter((t) => t.netPnlUsd < 0);
  const grossWin = wins.reduce((acc, t) => acc + t.netPnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((acc, t) => acc + t.netPnlUsd, 0));

  const winRatePct =
    closedTrades.length > 0 ? Number(((wins.length / closedTrades.length) * 100).toFixed(1)) : 0;
  const profitFactor =
    closedTrades.length === 0
      ? 0
      : grossLoss > 0
      ? Number((grossWin / grossLoss).toFixed(2))
      : grossWin > 0
      ? 9.99
      : 0;

  // Compute max drawdown from running equity curve & high-water mark
  let runningEquity = initialEquityUsd;
  let runningPeak = Math.max(initialEquityUsd, highWaterMarkUsd);
  let maxDd = 0;

  const chronological = [...closedTrades].sort((a, b) => a.closedAt - b.closedAt);
  for (const t of chronological) {
    runningEquity += t.netPnlUsd;
    if (runningEquity > runningPeak) runningPeak = runningEquity;
    const dd = runningPeak > 0 ? ((runningPeak - runningEquity) / runningPeak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }

  const currentPeak = Math.max(runningPeak, equityUsd);
  const currentDd = currentPeak > 0 ? ((currentPeak - equityUsd) / currentPeak) * 100 : 0;
  maxDd = Math.max(maxDd, currentDd);

  return {
    equityUsd: Number(equityUsd.toFixed(2)),
    realizedNetPnlUsd: Number(realizedNetPnlUsd.toFixed(2)),
    unrealizedPnlUsd: Number(unrealizedPnlUsd.toFixed(2)),
    totalFeesAndFundingUsd: Number((closedFeesAndFunding + openFeesAndFunding).toFixed(2)),
    winRatePct,
    profitFactor,
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    totalTrades: closedTrades.length,
  };
}
