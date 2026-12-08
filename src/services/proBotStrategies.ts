export type BotStrategyId = 'DYNAMIC_GRID' | 'SMART_DCA' | 'BREAKOUT_MOMENTUM';
export type RiskPresetId = 'CONSERVADOR' | 'MODERADO' | 'AGRESIVO';
export type ExecutionMode = 'LIVE';

export interface OhlcvCandle {
  time?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface GridStrategyParams {
  rangeMethod: 'BOLLINGER' | 'ATR_2X';
  gridLevels: number; // 10 - 30 Maker Post-Only
  adxPauseThreshold: number; // 25 - 30
  globalStopLossPct: number; // e.g. 3.5%
  orderAllocationPct: number;
}

export interface DcaStrategyParams {
  rsiOversoldThreshold: number; // < 30
  maxSafetyOrders: number; // 3 - 5
  stepDistancesPct: number[]; // e.g. [1.5, 3.5, 7.0]
  volumeMultiplier: number; // 1.2 - 1.5 (never unbounded 2x)
  takeProfitPct: number; // 1.5 - 2.5
  trailingTpPct: number; // 0.3
}

export interface BreakoutStrategyParams {
  donchianPeriod: number; // 20
  volumeMultiplier: number; // 1.5x SMA20
  htfEmaPeriod: number; // 50
  partialCloseR: number; // 1.5R (50% close + BE)
  trailingAtrMultiplier: number; // 2x ATR
}

export interface StrategyConfigBundle {
  preset: RiskPresetId;
  activeStrategy: BotStrategyId;
  grid: GridStrategyParams;
  dca: DcaStrategyParams;
  breakout: BreakoutStrategyParams;
}

export interface GridOrderLevel {
  index: number;
  side: 'BUY' | 'SELL';
  price: number;
  postOnly: true;
  status: 'ACTIVE' | 'PAUSED_BY_ADX';
}

export interface DynamicGridEvaluation {
  strategy: 'DYNAMIC_GRID';
  lowerBound: number;
  upperBound: number;
  midPrice: number;
  atr14: number;
  adx14: number;
  trendPaused: boolean;
  breakoutVolumeDetected: boolean;
  globalStopLoss: number;
  levels: GridOrderLevel[];
  signal: 'LONG' | 'SHORT' | 'HOLD';
  suggestedEntry: number;
  suggestedStopLoss: number;
  suggestedTakeProfit: number;
  summary: string;
}

export interface DcaSafetyOrderPlan {
  orderNumber: number;
  dropPct: number;
  triggerPrice: number;
  volumeScale: number;
  orderNotionalUsd: number;
  projectedAvgEntry: number;
}

export interface SmartDcaEvaluation {
  strategy: 'SMART_DCA';
  rsi14: number;
  bbLower: number;
  bbMiddle: number;
  bbUpper: number;
  oversoldTriggered: boolean;
  lowerBandTouched: boolean;
  signal: 'LONG' | 'HOLD';
  safetyOrders: DcaSafetyOrderPlan[];
  weightedAvgEntry: number;
  dynamicTakeProfit: number;
  trailingTpDeviationPct: number;
  suggestedStopLoss: number;
  summary: string;
}

export interface BreakoutMomentumEvaluation {
  strategy: 'BREAKOUT_MOMENTUM';
  donchianHigh20: number;
  donchianLow20: number;
  volumeSma20: number;
  volumeRatio: number;
  volumeConfirmed: boolean;
  htfEma50: number;
  atr14: number;
  trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  signal: 'LONG' | 'SHORT' | 'HOLD';
  suggestedEntry: number;
  suggestedStopLoss: number;
  partialTpPrice: number; // 50% at 1.5R + move SL to BE
  finalTpPrice: number;
  trailingStopDistance: number; // 2x ATR
  summary: string;
}

export const STRATEGY_PRESETS: Record<RiskPresetId, Omit<StrategyConfigBundle, 'preset' | 'activeStrategy'>> = {
  CONSERVADOR: {
    grid: {
      rangeMethod: 'BOLLINGER',
      gridLevels: 12,
      adxPauseThreshold: 25,
      globalStopLossPct: 2.5,
      orderAllocationPct: 5,
    },
    dca: {
      rsiOversoldThreshold: 28,
      maxSafetyOrders: 3,
      stepDistancesPct: [1.5, 3.5, 7.0],
      volumeMultiplier: 1.2,
      takeProfitPct: 1.5,
      trailingTpPct: 0.3,
    },
    breakout: {
      donchianPeriod: 20,
      volumeMultiplier: 1.65,
      htfEmaPeriod: 50,
      partialCloseR: 1.5,
      trailingAtrMultiplier: 2.0,
    },
  },
  MODERADO: {
    grid: {
      rangeMethod: 'ATR_2X',
      gridLevels: 18,
      adxPauseThreshold: 27,
      globalStopLossPct: 3.5,
      orderAllocationPct: 8,
    },
    dca: {
      rsiOversoldThreshold: 30,
      maxSafetyOrders: 4,
      stepDistancesPct: [1.5, 3.5, 7.0, 11.0],
      volumeMultiplier: 1.35,
      takeProfitPct: 2.0,
      trailingTpPct: 0.3,
    },
    breakout: {
      donchianPeriod: 20,
      volumeMultiplier: 1.5,
      htfEmaPeriod: 50,
      partialCloseR: 1.5,
      trailingAtrMultiplier: 2.0,
    },
  },
  AGRESIVO: {
    grid: {
      rangeMethod: 'ATR_2X',
      gridLevels: 28,
      adxPauseThreshold: 30,
      globalStopLossPct: 4.8,
      orderAllocationPct: 12,
    },
    dca: {
      rsiOversoldThreshold: 32,
      maxSafetyOrders: 5,
      stepDistancesPct: [1.2, 2.8, 5.2, 8.5, 12.5],
      volumeMultiplier: 1.5,
      takeProfitPct: 2.5,
      trailingTpPct: 0.3,
    },
    breakout: {
      donchianPeriod: 20,
      volumeMultiplier: 1.5,
      htfEmaPeriod: 50,
      partialCloseR: 1.5,
      trailingAtrMultiplier: 1.8,
    },
  },
};

export function createPresetBundle(
  preset: RiskPresetId,
  activeStrategy: BotStrategyId = 'DYNAMIC_GRID'
): StrategyConfigBundle {
  const base = STRATEGY_PRESETS[preset];
  return {
    preset,
    activeStrategy,
    grid: { ...base.grid },
    dca: { ...base.dca, stepDistancesPct: [...base.dca.stepDistancesPct] },
    breakout: { ...base.breakout },
  };
}

export function roundPrice(price: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  if (price >= 1000) return Number(price.toFixed(2));
  if (price >= 10) return Number(price.toFixed(3));
  if (price >= 1) return Number(price.toFixed(4));
  return Number(price.toPrecision(5));
}

export function calculateEMA(values: number[], period: number): number {
  if (!values.length) return 0;
  const k = 2 / (period + 1);
  let ema = values[0];
  for (let i = 1; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
  }
  return ema;
}

export function calculateRSI(candles: OhlcvCandle[], period = 14): number {
  if (candles.length <= period) return 50;
  let avgGain = 0;
  let avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const delta = candles[i].close - candles[i - 1].close;
    if (delta > 0) avgGain += delta;
    else avgLoss += Math.abs(delta);
  }
  avgGain /= period;
  avgLoss /= period;

  for (let i = period + 1; i < candles.length; i++) {
    const delta = candles[i].close - candles[i - 1].close;
    avgGain = (avgGain * (period - 1) + (delta > 0 ? delta : 0)) / period;
    avgLoss = (avgLoss * (period - 1) + (delta < 0 ? Math.abs(delta) : 0)) / period;
  }

  if (avgLoss === 0) return 100;
  const rs = avgGain / avgLoss;
  return Number((100 - 100 / (1 + rs)).toFixed(2));
}

export function calculateATR(candles: OhlcvCandle[], period = 14): number {
  if (candles.length < 2) {
    return candles[0] ? Math.max(candles[0].high - candles[0].low, candles[0].close * 0.005) : 0;
  }
  const trs: number[] = [];
  for (let i = 1; i < candles.length; i++) {
    const curr = candles[i];
    const prev = candles[i - 1];
    trs.push(
      Math.max(
        curr.high - curr.low,
        Math.abs(curr.high - prev.close),
        Math.abs(curr.low - prev.close)
      )
    );
  }
  const slice = trs.slice(-period);
  return slice.reduce((acc, v) => acc + v, 0) / Math.max(1, slice.length);
}

export function calculateADX(candles: OhlcvCandle[], period = 14): number {
  if (candles.length < period + 2) return 18;
  const plusDMs: number[] = [];
  const minusDMs: number[] = [];
  const trs: number[] = [];

  for (let i = 1; i < candles.length; i++) {
    const upMove = candles[i].high - candles[i - 1].high;
    const downMove = candles[i - 1].low - candles[i].low;
    plusDMs.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDMs.push(downMove > upMove && downMove > 0 ? downMove : 0);
    trs.push(
      Math.max(
        candles[i].high - candles[i].low,
        Math.abs(candles[i].high - candles[i - 1].close),
        Math.abs(candles[i].low - candles[i - 1].close)
      )
    );
  }

  const dxList: number[] = [];
  for (let end = period; end <= trs.length; end++) {
    const trSum = trs.slice(end - period, end).reduce((a, b) => a + b, 0);
    const pSum = plusDMs.slice(end - period, end).reduce((a, b) => a + b, 0);
    const mSum = minusDMs.slice(end - period, end).reduce((a, b) => a + b, 0);
    if (trSum <= 0) {
      dxList.push(0);
      continue;
    }
    const plusDI = (pSum / trSum) * 100;
    const minusDI = (mSum / trSum) * 100;
    const denom = plusDI + minusDI;
    dxList.push(denom > 0 ? (Math.abs(plusDI - minusDI) / denom) * 100 : 0);
  }

  const recentDx = dxList.slice(-period);
  const adx = recentDx.reduce((a, b) => a + b, 0) / Math.max(1, recentDx.length);
  return Number(Math.min(100, Math.max(0, adx)).toFixed(2));
}

export function calculateBollingerBands(
  candles: OhlcvCandle[],
  period = 20,
  stdDevMult = 2
): { upper: number; middle: number; lower: number; stdDev: number } {
  const slice = candles.slice(-period);
  if (!slice.length) return { upper: 0, middle: 0, lower: 0, stdDev: 0 };
  const closes = slice.map((c) => c.close);
  const middle = closes.reduce((a, b) => a + b, 0) / closes.length;
  const variance = closes.reduce((acc, v) => acc + Math.pow(v - middle, 2), 0) / closes.length;
  const stdDev = Math.sqrt(variance);
  return {
    upper: middle + stdDev * stdDevMult,
    middle,
    lower: Math.max(0.0001, middle - stdDev * stdDevMult),
    stdDev,
  };
}

export function calculateDonchianChannel(
  candles: OhlcvCandle[],
  period = 20
): { high: number; low: number; mid: number } {
  // Exclude current candle when checking breakout of previous N candles
  const lookback = candles.length > period ? candles.slice(-(period + 1), -1) : candles.slice(-period);
  if (!lookback.length) return { high: 0, low: 0, mid: 0 };
  const high = Math.max(...lookback.map((c) => c.high));
  const low = Math.min(...lookback.map((c) => c.low));
  return { high, low, mid: (high + low) / 2 };
}

/**
 * 1. GRID DINÁMICO (Maker Post-Only + Filtro ADX(14) + Stop Loss Global)
 */
export function evaluateDynamicGridStrategy(
  candles: OhlcvCandle[],
  currentPrice: number,
  params: GridStrategyParams
): DynamicGridEvaluation {
  const safePrice = currentPrice > 0 ? currentPrice : candles[candles.length - 1]?.close || 100;
  const atr14 = calculateATR(candles, 14) || safePrice * 0.012;
  const adx14 = calculateADX(candles, 14);
  const bb = calculateBollingerBands(candles, 20, 2);

  const clampedLevels = Math.min(30, Math.max(10, Math.round(params.gridLevels)));
  const rawLower =
    params.rangeMethod === 'BOLLINGER' && bb.lower > 0 ? bb.lower : safePrice - atr14 * 2;
  const rawUpper =
    params.rangeMethod === 'BOLLINGER' && bb.upper > 0 ? bb.upper : safePrice + atr14 * 2;

  const lowerBound = roundPrice(Math.min(rawLower, safePrice * 0.992));
  const upperBound = roundPrice(Math.max(rawUpper, safePrice * 1.008));
  const midPrice = roundPrice((lowerBound + upperBound) / 2);

  const lastCandle = candles[candles.length - 1];
  const prevVols = candles.slice(-21, -1).map((c) => c.volume);
  const avgVol = prevVols.length ? prevVols.reduce((a, b) => a + b, 0) / prevVols.length : 1;
  const breakoutVolumeDetected = Boolean(
    lastCandle &&
      avgVol > 0 &&
      lastCandle.volume > avgVol * 1.5 &&
      (safePrice < lowerBound || safePrice > upperBound)
  );

  const trendPaused = adx14 >= params.adxPauseThreshold || breakoutVolumeDetected;
  const globalStopLoss = roundPrice(lowerBound * (1 - params.globalStopLossPct / 100));

  const step = (upperBound - lowerBound) / Math.max(1, clampedLevels - 1);
  const levels: GridOrderLevel[] = [];
  for (let i = 0; i < clampedLevels; i++) {
    const px = roundPrice(lowerBound + step * i);
    const side: 'BUY' | 'SELL' = px <= safePrice ? 'BUY' : 'SELL';
    const isPausedBuy = trendPaused && side === 'BUY';
    levels.push({
      index: i + 1,
      side,
      price: px,
      postOnly: true,
      status: isPausedBuy ? 'PAUSED_BY_ADX' : 'ACTIVE',
    });
  }

  let signal: 'LONG' | 'SHORT' | 'HOLD' = 'HOLD';
  if (!trendPaused) {
    if (safePrice <= lowerBound + (upperBound - lowerBound) * 0.35) {
      signal = 'LONG';
    } else if (safePrice >= upperBound - (upperBound - lowerBound) * 0.35) {
      signal = 'SHORT';
    }
  }

  const suggestedTakeProfit =
    signal === 'SHORT' ? roundPrice(midPrice) : roundPrice(Math.max(midPrice, safePrice + step * 2));
  const suggestedStopLoss =
    signal === 'SHORT'
      ? roundPrice(upperBound * (1 + params.globalStopLossPct / 100))
      : globalStopLoss;

  const summary = trendPaused
    ? `Grid en protección: ADX(14)=${adx14} (umbral ${params.adxPauseThreshold})${
        breakoutVolumeDetected ? ' + ruptura con volumen' : ''
      }. Compras contra-tendencia pausadas y SL global en $${globalStopLoss}.`
    : `Grid Dinámico activo (${clampedLevels} órdenes Maker Post-Only) entre $${lowerBound} y $${upperBound} · ADX(14)=${adx14} en rango lateral.`;

  return {
    strategy: 'DYNAMIC_GRID',
    lowerBound,
    upperBound,
    midPrice,
    atr14: roundPrice(atr14),
    adx14,
    trendPaused,
    breakoutVolumeDetected,
    globalStopLoss,
    levels,
    signal,
    suggestedEntry: roundPrice(safePrice),
    suggestedStopLoss,
    suggestedTakeProfit,
    summary,
  };
}

/**
 * 2. DCA INTELIGENTE (Martingala controlada: RSI(14)<30 + Banda inferior BB + 3-5 Safety Orders + Trailing TP 0.3%)
 */
export function evaluateSmartDcaStrategy(
  candles15m: OhlcvCandle[],
  currentPrice: number,
  params: DcaStrategyParams,
  baseOrderUsd = 200
): SmartDcaEvaluation {
  const safePrice = currentPrice > 0 ? currentPrice : candles15m[candles15m.length - 1]?.close || 100;
  const rsi14 = calculateRSI(candles15m, 14);
  const bb = calculateBollingerBands(candles15m, 20, 2);
  const lastCandle = candles15m[candles15m.length - 1];

  const oversoldTriggered = rsi14 < params.rsiOversoldThreshold;
  const lowerBandTouched =
    bb.lower > 0 && (safePrice <= bb.lower * 1.003 || (lastCandle ? lastCandle.low <= bb.lower : false));
  const signal: 'LONG' | 'HOLD' = oversoldTriggered && lowerBandTouched ? 'LONG' : 'HOLD';

  const maxSO = Math.min(5, Math.max(3, Math.round(params.maxSafetyOrders)));
  const boundedMult = Math.min(1.5, Math.max(1.2, params.volumeMultiplier));
  const defaultSteps = [1.5, 3.5, 7.0, 11.0, 15.0];

  const safetyOrders: DcaSafetyOrderPlan[] = [];
  let totalCost = baseOrderUsd;
  let totalQty = baseOrderUsd / safePrice;

  for (let i = 0; i < maxSO; i++) {
    const dropPct = params.stepDistancesPct[i] ?? defaultSteps[i] ?? (i + 1) * 3;
    const triggerPrice = roundPrice(safePrice * (1 - dropPct / 100));
    const volumeScale = Number(Math.pow(boundedMult, i + 1).toFixed(2));
    const orderNotionalUsd = Number((baseOrderUsd * volumeScale).toFixed(2));
    totalCost += orderNotionalUsd;
    totalQty += orderNotionalUsd / Math.max(triggerPrice, 0.0001);
    const projectedAvgEntry = roundPrice(totalCost / totalQty);

    safetyOrders.push({
      orderNumber: i + 1,
      dropPct,
      triggerPrice,
      volumeScale,
      orderNotionalUsd,
      projectedAvgEntry,
    });
  }

  const weightedAvgEntry = roundPrice(safePrice);
  const dynamicTakeProfit = roundPrice(weightedAvgEntry * (1 + params.takeProfitPct / 100));
  const deepestSafetyPrice = safetyOrders[safetyOrders.length - 1]?.triggerPrice || safePrice * 0.92;
  const suggestedStopLoss = roundPrice(deepestSafetyPrice * 0.975);

  const summary =
    signal === 'LONG'
      ? `Entrada DCA confirmada: RSI(14)=${rsi14} (<${params.rsiOversoldThreshold}) y toque en banda inferior BB ($${roundPrice(bb.lower)}). Plan de ${maxSO} Safety Orders (mult ${boundedMult}x) y TP +${params.takeProfitPct}% con Trailing ${params.trailingTpPct}%.`
      : `DCA en vigilancia: RSI(14)=${rsi14} (requiere <${params.rsiOversoldThreshold}) y BB inferior en $${roundPrice(bb.lower)}. No compra al azar.`;

  return {
    strategy: 'SMART_DCA',
    rsi14,
    bbLower: roundPrice(bb.lower),
    bbMiddle: roundPrice(bb.middle),
    bbUpper: roundPrice(bb.upper),
    oversoldTriggered,
    lowerBandTouched,
    signal,
    safetyOrders,
    weightedAvgEntry,
    dynamicTakeProfit,
    trailingTpDeviationPct: params.trailingTpPct,
    suggestedStopLoss,
    summary,
  };
}

/**
 * 3. BREAKOUT / MOMENTUM CON CONFIRMACIÓN
 * Donchian 20 + Volumen > 1.5x SMA20 + Filtro EMA 50 HTF + Salida 50% en 1.5R (SL -> BE) + Trailing 2x ATR
 */
export function evaluateBreakoutMomentumStrategy(
  candles: OhlcvCandle[],
  htfCandles: OhlcvCandle[],
  currentPrice: number,
  params: BreakoutStrategyParams
): BreakoutMomentumEvaluation {
  const safePrice = currentPrice > 0 ? currentPrice : candles[candles.length - 1]?.close || 100;
  const donchian = calculateDonchianChannel(candles, params.donchianPeriod);
  const atr14 = calculateATR(candles, 14) || safePrice * 0.01;

  const prevVolumes = candles.slice(-(params.donchianPeriod + 1), -1).map((c) => c.volume);
  const volumeSma20 =
    prevVolumes.length > 0
      ? prevVolumes.reduce((acc, v) => acc + v, 0) / prevVolumes.length
      : 1;
  const currentVol = candles[candles.length - 1]?.volume || 0;
  const volumeRatio = Number((volumeSma20 > 0 ? currentVol / volumeSma20 : 0).toFixed(2));
  const volumeConfirmed = volumeRatio >= params.volumeMultiplier;

  const htfSource = htfCandles.length >= 10 ? htfCandles : candles;
  const htfEma50 = calculateEMA(
    htfSource.map((c) => c.close),
    params.htfEmaPeriod
  );
  const trendBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' =
    safePrice > htfEma50 ? 'BULLISH' : safePrice < htfEma50 ? 'BEARISH' : 'NEUTRAL';

  let signal: 'LONG' | 'SHORT' | 'HOLD' = 'HOLD';
  if (safePrice > donchian.high && volumeConfirmed && trendBias === 'BULLISH') {
    signal = 'LONG';
  } else if (safePrice < donchian.low && volumeConfirmed && trendBias === 'BEARISH') {
    signal = 'SHORT';
  }

  const stopDist = Math.max(atr14 * 1.5, safePrice * 0.008);
  const trailingStopDistance = roundPrice(atr14 * params.trailingAtrMultiplier);

  const suggestedStopLoss =
    signal === 'SHORT'
      ? roundPrice(safePrice + stopDist)
      : roundPrice(Math.max(0.0001, safePrice - stopDist));
  const partialTpPrice =
    signal === 'SHORT'
      ? roundPrice(safePrice - stopDist * params.partialCloseR)
      : roundPrice(safePrice + stopDist * params.partialCloseR);
  const finalTpPrice =
    signal === 'SHORT'
      ? roundPrice(safePrice - stopDist * 3.0)
      : roundPrice(safePrice + stopDist * 3.0);

  const summary =
    signal !== 'HOLD'
      ? `Ruptura Donchian(${params.donchianPeriod}) ${signal} confirmada con volumen ${volumeRatio}x SMA20 a favor de EMA50 ($${roundPrice(htfEma50)}). Cierre 50% en ${params.partialCloseR}R ($${partialTpPrice}) + BE y Trailing ${params.trailingAtrMultiplier}×ATR.`
      : `Sin ruptura confirmada: Canal Donchian [$${roundPrice(donchian.low)} – $${roundPrice(donchian.high)}] · Vol ${volumeRatio}x (req ${params.volumeMultiplier}x) · EMA50 HTF $${roundPrice(htfEma50)}.`;

  return {
    strategy: 'BREAKOUT_MOMENTUM',
    donchianHigh20: roundPrice(donchian.high),
    donchianLow20: roundPrice(donchian.low),
    volumeSma20: Number(volumeSma20.toFixed(2)),
    volumeRatio,
    volumeConfirmed,
    htfEma50: roundPrice(htfEma50),
    atr14: roundPrice(atr14),
    trendBias,
    signal,
    suggestedEntry: roundPrice(safePrice),
    suggestedStopLoss,
    partialTpPrice,
    finalTpPrice,
    trailingStopDistance,
    summary,
  };
}
