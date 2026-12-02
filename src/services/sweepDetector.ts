import { CandleData } from '../types/trading';
import { detectSweepAndInducement, roundAdaptivePrice, formatAdaptivePrice } from '../config/aresRiskConfig';

export type SweepType = 'BSL_SWEEP_BEARISH' | 'SSL_SWEEP_BULLISH' | 'NONE';
export type BreakoutStatus =
  | 'CONFIRMED_BREAKOUT'
  | 'FALSE_BREAKOUT_BULL_TRAP'
  | 'FALSE_BREAKOUT_BEAR_TRAP'
  | 'NONE';
export type FakeSweepStatus = 'BARRIDA_FALSA_INDUCEMENT' | 'BARRIDA_GENUINA' | 'NORMAL';

export interface SweepSignal {
  type: SweepType;
  levelPrice: number;
  sweepPrice: number;
  wickRatio: number;
  volumeMultiplier: number;
  confidenceScore: number;
  recommendedAction: 'BUY_LONG' | 'SELL_SHORT' | 'HOLD';
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  description: string;
  mathExplanation: string;
}

export interface FalseBreakoutSignal {
  status: BreakoutStatus;
  keyLevel: number;
  maxPenetrationPrice: number;
  penetrationPct: number;
  deltaDivergenceDetected: boolean;
  confidenceScore: number;
  recommendedAction: 'SHORT_FAKEOUT' | 'LONG_FAKEOUT' | 'HOLD';
  entryPrice: number;
  stopLoss: number;
  targetPrice: number;
  description: string;
  mathExplanation: string;
}

export interface FakeSweepSignal {
  status: FakeSweepStatus;
  isTrap: boolean;
  minorLevel: number;
  majorPoolPrice: number;
  distanceToMajorPoolPct: number;
  inducementThresholdPct: number;
  actionWarning: string;
  description: string;
  mathExplanation: string;
}

function estimateCandleAtrPct(candles: CandleData[], currentPrice: number): number {
  if (candles.length < 3 || currentPrice <= 0) return 0.01;
  const slice = candles.slice(-14);
  const trs: number[] = [];
  for (let i = 1; i < slice.length; i++) {
    const h = slice[i].high;
    const l = slice[i].low;
    const prevC = slice[i - 1].close;
    trs.push(Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC)));
  }
  const avgTr = trs.length ? trs.reduce((a, b) => a + b, 0) / trs.length : currentPrice * 0.01;
  return avgTr / currentPrice;
}

export class SweepDetectorEngine {
  /**
   * 1. DETECTOR SIMÉTRICO DE BARRIDAS SSL (LONG) & BSL (SHORT)
   * Requiere: mecha >= 40% del rango y Volume[t] > 1.5 * SMA(Volume, 20)
   */
  public static detectLiquiditySweep(
    candles: CandleData[],
    lookback: number = 20,
    symbol: string = 'BTC-PERP',
    atrPctOverride?: number
  ): SweepSignal {
    if (candles.length < lookback + 2) {
      return {
        type: 'NONE',
        levelPrice: 0,
        sweepPrice: 0,
        wickRatio: 0,
        volumeMultiplier: 1,
        confidenceScore: 0,
        recommendedAction: 'HOLD',
        entryPrice: 0,
        stopLoss: 0,
        takeProfit1: 0,
        takeProfit2: 0,
        description: 'Velas insuficientes para cálculo de swings.',
        mathExplanation: 'Lookback mínimo: 20 velas.',
      };
    }

    const currentCandle = candles[candles.length - 1];
    const prevCandles = candles.slice(candles.length - 1 - lookback, candles.length - 1);

    const swingHigh = Math.max(...prevCandles.map((c) => c.high));
    const swingLow = Math.min(...prevCandles.map((c) => c.low));

    const smaVol20 = prevCandles.reduce((acc, c) => acc + c.volume, 0) / prevCandles.length || 1;
    const volMult = Number((currentCandle.volume / smaVol20).toFixed(2));
    const atrPct = atrPctOverride ?? estimateCandleAtrPct(candles, currentCandle.close);

    // Calcular distancia real al pool macro no purgado en ventana de inducement
    const recent15 = candles.slice(-15);
    const minorLow = Math.min(...recent15.slice(-4).map((c) => c.low));
    const majorLow = Math.min(...recent15.map((c) => c.low));
    const minorHigh = Math.max(...recent15.slice(-4).map((c) => c.high));
    const majorHigh = Math.max(...recent15.map((c) => c.high));

    const lowDistPct = minorLow > 0 ? ((minorLow - majorLow) / minorLow) * 100 : 99;
    const highDistPct = minorHigh > 0 ? ((majorHigh - minorHigh) / minorHigh) * 100 : 99;
    const isShortCandidate = currentCandle.high > swingHigh && currentCandle.close < swingHigh;
    const nearestMacroPoolDistPct = isShortCandidate
      ? (highDistPct > 0.15 ? highDistPct : 99)
      : (lowDistPct > 0.15 ? lowDistPct : 99);

    const unifiedSweep = detectSweepAndInducement({
      symbol,
      candle: currentCandle,
      swingLow,
      swingHigh,
      smaVol20,
      atrPct,
      nearestMacroPoolDistPct,
    });

    if (unifiedSweep.type === 'SSL_LONG') {
      const confidence = Math.min(
        98,
        Math.round(58 + unifiedSweep.wickRatio * 30 + Math.min(20, unifiedSweep.volumeRatio * 7))
      );
      const entryPrice = currentCandle.close;
      const stopLoss = roundAdaptivePrice(Math.max(entryPrice * 0.972, currentCandle.low * 0.997));
      const distance = Math.max(entryPrice - stopLoss, entryPrice * 0.005);
      const takeProfit1 = roundAdaptivePrice(entryPrice + distance * 1.8);
      const takeProfit2 = roundAdaptivePrice(entryPrice + distance * 2.8);

      return {
        type: 'SSL_SWEEP_BULLISH',
        levelPrice: swingLow,
        sweepPrice: currentCandle.low,
        wickRatio: unifiedSweep.wickRatio,
        volumeMultiplier: unifiedSweep.volumeRatio,
        confidenceScore: confidence,
        recommendedAction: 'BUY_LONG',
        entryPrice,
        stopLoss,
        takeProfit1,
        takeProfit2,
        description: `BARRIDA SSL CONFIRMADA (${symbol}): Perforó $${formatAdaptivePrice(swingLow)} y recuperó con ${Math.round(unifiedSweep.wickRatio * 100)}% de mecha inferior y volumen ${unifiedSweep.volumeRatio}x SMA20 (> 1.5x).`,
        mathExplanation: `Low[t] ($${currentCandle.low}) < SwingLow ($${swingLow}) && Close[t] > SwingLow · Mecha ${Math.round(unifiedSweep.wickRatio * 100)}% >= 40% · Vol ${unifiedSweep.volumeRatio}x > 1.5x.`,
      };
    }

    // Wait - preserve exact enum values 'SSL_SWEEP_BULLISH' | 'BSL_SWEEP_BEARISH' | 'NONE' while exposing unified logic
    if (unifiedSweep.type === 'BSL_SHORT') {
      const confidence = Math.min(
        98,
        Math.round(58 + unifiedSweep.wickRatio * 30 + Math.min(20, unifiedSweep.volumeRatio * 7))
      );
      const entryPrice = currentCandle.close;
      const stopLoss = roundAdaptivePrice(Math.min(entryPrice * 1.028, currentCandle.high * 1.003));
      const distance = Math.max(stopLoss - entryPrice, entryPrice * 0.005);
      const takeProfit1 = roundAdaptivePrice(entryPrice - distance * 1.8);
      const takeProfit2 = roundAdaptivePrice(entryPrice - distance * 2.8);

      return {
        type: 'BSL_SWEEP_BEARISH',
        levelPrice: swingHigh,
        sweepPrice: currentCandle.high,
        wickRatio: unifiedSweep.wickRatio,
        volumeMultiplier: unifiedSweep.volumeRatio,
        confidenceScore: confidence,
        recommendedAction: 'SELL_SHORT',
        entryPrice,
        stopLoss,
        takeProfit1,
        takeProfit2,
        description: `BARRIDA BSL CONFIRMADA (${symbol}): Cazó compras sobre $${formatAdaptivePrice(swingHigh)} y rechazó con ${Math.round(unifiedSweep.wickRatio * 100)}% de mecha superior y volumen ${unifiedSweep.volumeRatio}x SMA20 (> 1.5x).`,
        mathExplanation: `High[t] ($${currentCandle.high}) > SwingHigh ($${swingHigh}) && Close[t] < SwingHigh · Mecha ${Math.round(unifiedSweep.wickRatio * 100)}% >= 40% · Vol ${unifiedSweep.volumeRatio}x > 1.5x.`,
      };
    }

    return {
      type: 'NONE',
      levelPrice: (swingHigh + swingLow) / 2,
      sweepPrice: currentCandle.close,
      wickRatio: unifiedSweep.wickRatio || 0.2,
      volumeMultiplier: volMult,
      confidenceScore: 45,
      recommendedAction: 'HOLD',
      entryPrice: currentCandle.close,
      stopLoss: roundAdaptivePrice(currentCandle.close * 0.985),
      takeProfit1: roundAdaptivePrice(currentCandle.close * 1.025),
      takeProfit2: roundAdaptivePrice(currentCandle.close * 1.045),
      description: unifiedSweep.blockedByInducement
        ? unifiedSweep.reason
        : 'Sin barrida activa con volumen > 1.5x SMA20 y mecha >= 40%.',
      mathExplanation: `SwingHigh=$${swingHigh} | SwingLow=$${swingLow} | Vol=${volMult}x SMA20 | Umbral Inducement=${unifiedSweep.inducementThresholdPct}%.`,
    };
  }

  /**
   * 2. DETECCIÓN DE RUPTURAS FALSAS (FALSE BREAKOUTS / SFP)
   */
  public static detectFalseBreakout(candles: CandleData[], cvdDelta: number = 0): FalseBreakoutSignal {
    if (candles.length < 10) {
      return {
        status: 'NONE',
        keyLevel: 0,
        maxPenetrationPrice: 0,
        penetrationPct: 0,
        deltaDivergenceDetected: false,
        confidenceScore: 0,
        recommendedAction: 'HOLD',
        entryPrice: 0,
        stopLoss: 0,
        targetPrice: 0,
        description: 'Datos insuficientes para análisis de ruptura.',
        mathExplanation: 'Requiere al menos 10 velas históricas.',
      };
    }

    const recent = candles.slice(candles.length - 10);
    const last = recent[recent.length - 1];
    const prev = recent[recent.length - 2];

    const maxHigh = Math.max(...recent.slice(0, 8).map((c) => c.high));
    const minLow = Math.min(...recent.slice(0, 8).map((c) => c.low));

    // Bull Trap (Short)
    if (prev.high > maxHigh && last.close < maxHigh) {
      const penetrationPct = Number((((prev.high - maxHigh) / maxHigh) * 100).toFixed(2));
      const deltaDivergence = cvdDelta < 0;
      const confidence = Math.min(
        96,
        Math.round(70 + (deltaDivergence ? 15 : 5) + Math.min(10, penetrationPct * 5))
      );

      return {
        status: 'FALSE_BREAKOUT_BULL_TRAP',
        keyLevel: maxHigh,
        maxPenetrationPrice: prev.high,
        penetrationPct,
        deltaDivergenceDetected: deltaDivergence,
        confidenceScore: confidence,
        recommendedAction: 'SHORT_FAKEOUT',
        entryPrice: last.close,
        stopLoss: roundAdaptivePrice(Math.min(last.close * 1.028, prev.high * 1.002)),
        targetPrice: roundAdaptivePrice(minLow * 1.005),
        description: `RUPTURA FALSA ALCISTA (BULL TRAP / SFP): Ruptura de resistencia en $${formatAdaptivePrice(maxHigh)} (+${penetrationPct}%) sin continuidad. Reingreso al rango${deltaDivergence ? ' con divergencia CVD negativa' : ''}.`,
        mathExplanation: `High[t-1] ($${prev.high}) > Resistencia ($${maxHigh}) && Close[t] ($${last.close}) < Resistencia. CVD=${cvdDelta}.`,
      };
    }

    // Bear Trap (Long)
    if (prev.low < minLow && last.close > minLow) {
      const penetrationPct = Number((((minLow - prev.low) / minLow) * 100).toFixed(2));
      const deltaDivergence = cvdDelta > 0;
      const confidence = Math.min(
        96,
        Math.round(70 + (deltaDivergence ? 15 : 5) + Math.min(10, penetrationPct * 5))
      );

      return {
        status: 'FALSE_BREAKOUT_BEAR_TRAP',
        keyLevel: minLow,
        maxPenetrationPrice: prev.low,
        penetrationPct,
        deltaDivergenceDetected: deltaDivergence,
        confidenceScore: confidence,
        recommendedAction: 'LONG_FAKEOUT',
        entryPrice: last.close,
        stopLoss: roundAdaptivePrice(Math.max(last.close * 0.972, prev.low * 0.998)),
        targetPrice: roundAdaptivePrice(maxHigh * 0.995),
        description: `RUPTURA FALSA BAJISTA (BEAR TRAP / SFP): Rechazo bajo soporte $${formatAdaptivePrice(minLow)} (-${penetrationPct}%). El precio recuperó el soporte${deltaDivergence ? ' con absorción en CVD' : ''}.`,
        mathExplanation: `Low[t-1] ($${prev.low}) < Soporte ($${minLow}) && Close[t] ($${last.close}) > Soporte. CVD=${cvdDelta}.`,
      };
    }

    return {
      status: 'NONE',
      keyLevel: maxHigh,
      maxPenetrationPrice: last.high,
      penetrationPct: 0,
      deltaDivergenceDetected: false,
      confidenceScore: 30,
      recommendedAction: 'HOLD',
      entryPrice: last.close,
      stopLoss: roundAdaptivePrice(last.close * 0.985),
      targetPrice: roundAdaptivePrice(last.close * 1.03),
      description: 'No se detecta trampa SFP en la ventana actual.',
      mathExplanation: `Rango: $${formatAdaptivePrice(minLow)} - $${formatAdaptivePrice(maxHigh)}.`,
    };
  }

  /**
   * 3. DETECCIÓN SIMÉTRICA DE INDUCEMENT DINÁMICA POR VOLATILIDAD
   * - BTC / ETH (majors): umbral 1.2%
   * - Altcoins (SOL, HYPE, etc.): Math.max(2.0, atrPct * 100 * 1.5)%
   */
  public static detectFakeSweep(
    candles: CandleData[],
    currentPrice: number,
    symbol: string = 'BTC-PERP',
    atrValue?: number
  ): FakeSweepSignal {
    const upperSym = symbol.toUpperCase();
    const isMajor = upperSym.startsWith('BTC') || upperSym.startsWith('ETH');
    const atrPct =
      atrValue && currentPrice > 0
        ? atrValue / currentPrice
        : estimateCandleAtrPct(candles, currentPrice);
    const dynamicThresholdPct = Number(
      (isMajor ? 1.2 : Math.max(2.0, atrPct * 100 * 1.5)).toFixed(2)
    );

    if (candles.length < 15) {
      return {
        status: 'NORMAL',
        isTrap: false,
        minorLevel: currentPrice,
        majorPoolPrice: currentPrice,
        distanceToMajorPoolPct: 0,
        inducementThresholdPct: dynamicThresholdPct,
        actionWarning: 'Datos insuficientes',
        description: 'Requiere más velas para triangular pools mayores de liquidez.',
        mathExplanation: 'Lookback insuficiente.',
      };
    }

    const recent = candles.slice(candles.length - 15);
    const avgVol = recent.reduce((a, c) => a + c.volume, 0) / recent.length || 1;
    const lastCandle = recent[recent.length - 1];
    const isWeakVolume = lastCandle.volume < avgVol * 1.05;

    // Pool inferior (para LONG)
    const minorLow = Math.min(...recent.slice(-4).map((c) => c.low));
    const majorLow = Math.min(...recent.map((c) => c.low));
    const lowDistancePct = minorLow > 0 ? Number((((minorLow - majorLow) / minorLow) * 100).toFixed(2)) : 0;

    // Pool superior (espejo simétrico para SHORT)
    const minorHigh = Math.max(...recent.slice(-4).map((c) => c.high));
    const majorHigh = Math.max(...recent.map((c) => c.high));
    const highDistancePct = minorHigh > 0 ? Number((((majorHigh - minorHigh) / minorHigh) * 100).toFixed(2)) : 0;

    if (lowDistancePct > 0.15 && lowDistancePct < dynamicThresholdPct && isWeakVolume) {
      return {
        status: 'BARRIDA_FALSA_INDUCEMENT',
        isTrap: true,
        minorLevel: minorLow,
        majorPoolPrice: majorLow,
        distanceToMajorPoolPct: lowDistancePct,
        inducementThresholdPct: dynamicThresholdPct,
        actionWarning: `INDUCEMENT (${symbol}): Pool macro inferior en $${formatAdaptivePrice(majorLow)} (${lowDistancePct}% < ${dynamicThresholdPct}%).`,
        description: `BARRIDA FALSA INFERIOR (${symbol}): Pool macro en $${formatAdaptivePrice(majorLow)} a ${lowDistancePct}% (< umbral dinámico ${dynamicThresholdPct}%) con volumen débil.`,
        mathExplanation: `Dist=${lowDistancePct}% < Umbral=${dynamicThresholdPct}% (ATR ${(atrPct * 100).toFixed(2)}%).`,
      };
    }

    if (highDistancePct > 0.15 && highDistancePct < dynamicThresholdPct && isWeakVolume) {
      return {
        status: 'BARRIDA_FALSA_INDUCEMENT',
        isTrap: true,
        minorLevel: minorHigh,
        majorPoolPrice: majorHigh,
        distanceToMajorPoolPct: highDistancePct,
        inducementThresholdPct: dynamicThresholdPct,
        actionWarning: `INDUCEMENT (${symbol}): Pool macro superior en $${formatAdaptivePrice(majorHigh)} (${highDistancePct}% < ${dynamicThresholdPct}%).`,
        description: `BARRIDA FALSA SUPERIOR (${symbol}): Pool macro en $${formatAdaptivePrice(majorHigh)} a ${highDistancePct}% (< umbral dinámico ${dynamicThresholdPct}%) con volumen débil.`,
        mathExplanation: `Dist=${highDistancePct}% < Umbral=${dynamicThresholdPct}% (ATR ${(atrPct * 100).toFixed(2)}%).`,
      };
    }

    const bestDist = lowDistancePct > 0.15 ? lowDistancePct : highDistancePct;
    return {
      status: 'BARRIDA_GENUINA',
      isTrap: false,
      minorLevel: minorLow,
      majorPoolPrice: majorLow,
      distanceToMajorPoolPct: bestDist,
      inducementThresholdPct: dynamicThresholdPct,
      actionWarning: `Condiciones limpias (umbral anti-inducement ${symbol}: ${dynamicThresholdPct}%).`,
      description: `Estructura limpia en ${symbol}. Distancia a pools macro dentro de rango seguro (umbral ${dynamicThresholdPct}%).`,
      mathExplanation: `Distancia estructural: ${bestDist}% | Umbral ${symbol}: ${dynamicThresholdPct}%.`,
    };
  }
}
