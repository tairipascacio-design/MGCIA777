import { CandleData } from '../types/trading';
import {
  ARES_RISK_CONFIG,
  OracleGate,
  evaluateDirectionalOracle,
} from '../config/aresRiskConfig';

export type OracleVerdictType = 'BLOQUEADO' | 'ESPERAR' | 'LONG' | 'SHORT';

export interface SwingLevel {
  price: number;
  time: number;
  distancePct: number; // Percentage distance from current price
  candleIndex: number;
}

export interface BtcOracleData {
  timestamp: number;
  dataStatus: 'LIVE_HYPERLIQUID' | 'CACHED' | 'DATA_STALE';
  price: number;
  // 1. Tendencia 1H
  trend1h: {
    color: 'VERDE' | 'ROJA' | 'NEUTRAL';
    open: number;
    close: number;
    variationPct: number;
    isBlocked: boolean; // True SOLO cuando tanto LONG como SHORT están bloqueados (ej. DATA_STALE)
    thresholdPct: number;
  };
  // Compuerta direccional del Oráculo
  gate: OracleGate;
  // 2. Tendencia 15M
  trend15m: {
    color: 'VERDE' | 'ROJA' | 'NEUTRAL';
    open: number;
    close: number;
    variationPct: number;
  };
  // 3. RSI 15M (Wilder 14)
  rsi15m: {
    value: number;
    interpretation: 'Sobreventa' | 'Debilidad' | 'Neutral' | 'Fortaleza' | 'Sobrecompra';
  };
  // 4. ATR 1H (Wilder 14)
  atr1h: {
    value: number;
    breakoutZoneOffset: number; // 0.5 * ATR
    upperBreakoutZone: number;
    lowerBreakoutZone: number;
  };
  // 5. PDH / PDL (Previous Day UTC)
  priors: {
    pdh: number;
    pdl: number;
    distanceToPdhPct: number;
    distanceToPdlPct: number;
  };
  // 6. Swings (5 closest highs and 5 closest lows)
  swings: {
    swingHighs: SwingLevel[];
    swingLows: SwingLevel[];
  };
  // 7. Consolidación
  consolidation: {
    isPossible: boolean;
    range4h: number;
    atr1hValue: number;
  };
  // 8. Barridas
  sweeps: {
    lowerSweepDetected: boolean;
    upperSweepDetected: boolean;
    detectedLevel: number | null;
    message: string;
  };
  // 9. Veredicto Final
  verdict: {
    type: OracleVerdictType;
    explanation: string;
    rulePassed: boolean;
  };
}

export class BtcOracleEngine {
  /**
   * Wilder Smoothing calculation:
   * S_t = S_{t-1} + (X_t - S_{t-1}) / N  <=> (S_{t-1} * (N - 1) + X_t) / N
   */
  public static calculateWilderSmoothing(values: number[], period: number = 14): number[] {
    if (values.length < period) return values;
    const smoothed: number[] = [];
    let sum = 0;
    for (let i = 0; i < period; i++) {
      sum += values[i];
    }
    let current = sum / period;
    smoothed.push(current);

    for (let i = period; i < values.length; i++) {
      current = (current * (period - 1) + values[i]) / period;
      smoothed.push(current);
    }
    return smoothed;
  }

  /**
   * RSI 14 con suavizado Wilder
   */
  public static calculateRsi14(candles: CandleData[]): number {
    if (candles.length < 15) return 50.0;
    const changes: number[] = [];
    for (let i = 1; i < candles.length; i++) {
      changes.push(candles[i].close - candles[i - 1].close);
    }

    const gains = changes.map((c) => (c > 0 ? c : 0));
    const losses = changes.map((c) => (c < 0 ? Math.abs(c) : 0));

    let avgGain = gains.slice(0, 14).reduce((a, b) => a + b, 0) / 14;
    let avgLoss = losses.slice(0, 14).reduce((a, b) => a + b, 0) / 14;

    for (let i = 14; i < changes.length; i++) {
      avgGain = (avgGain * 13 + gains[i]) / 14;
      avgLoss = (avgLoss * 13 + losses[i]) / 14;
    }

    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    const rsi = 100 - 100 / (1 + rs);
    return Number(rsi.toFixed(2));
  }

  /**
   * ATR 14 con suavizado Wilder
   */
  public static calculateAtr14(candles: CandleData[]): number {
    if (candles.length < 15) {
      const last = candles[candles.length - 1];
      return Number(((last?.high - last?.low) || 450).toFixed(2));
    }

    const trs: number[] = [];
    for (let i = 1; i < candles.length; i++) {
      const h = candles[i].high;
      const l = candles[i].low;
      const prevC = candles[i - 1].close;
      const tr = Math.max(h - l, Math.abs(h - prevC), Math.abs(l - prevC));
      trs.push(tr);
    }

    let atr = trs.slice(0, 14).reduce((a, b) => a + b, 0) / 14;
    for (let i = 14; i < trs.length; i++) {
      atr = (atr * 13 + trs[i]) / 14;
    }
    return Number(atr.toFixed(2));
  }

  /**
   * Identificar Swings de 1H confirmados (regla de 5 velas)
   */
  public static identifySwings(
    candles: CandleData[],
    currentPrice: number
  ): { swingHighs: SwingLevel[]; swingLows: SwingLevel[] } {
    const swingHighs: SwingLevel[] = [];
    const swingLows: SwingLevel[] = [];

    const safePrice = currentPrice > 0 ? currentPrice : 1;

    for (let i = 2; i < candles.length - 2; i++) {
      const c = candles[i];
      const prev1 = candles[i - 1];
      const prev2 = candles[i - 2];
      const next1 = candles[i + 1];
      const next2 = candles[i + 2];

      if (
        c.high > prev1.high &&
        c.high > prev2.high &&
        c.high > next1.high &&
        c.high > next2.high
      ) {
        const dist =
          currentPrice > 0
            ? Number((((c.high - currentPrice) / safePrice) * 100).toFixed(2))
            : 0;
        swingHighs.push({
          price: c.high,
          time: c.time,
          distancePct: dist,
          candleIndex: i,
        });
      }

      if (
        c.low < prev1.low &&
        c.low < prev2.low &&
        c.low < next1.low &&
        c.low < next2.low
      ) {
        const dist =
          currentPrice > 0
            ? Number((((currentPrice - c.low) / safePrice) * 100).toFixed(2))
            : 0;
        swingLows.push({
          price: c.low,
          time: c.time,
          distancePct: dist,
          candleIndex: i,
        });
      }
    }

    const sortedHighs = [...swingHighs]
      .sort((a, b) => Math.abs(a.price - currentPrice) - Math.abs(b.price - currentPrice))
      .slice(0, 5);

    const sortedLows = [...swingLows]
      .sort((a, b) => Math.abs(a.price - currentPrice) - Math.abs(b.price - currentPrice))
      .slice(0, 5);

    return { swingHighs: sortedHighs, swingLows: sortedLows };
  }

  /**
   * Cálculo Maestro Cuantitativo del Oráculo BTC Direccional (±0.30%)
   */
  public static evaluateOracle(
    btcPrice: number,
    candles1h: CandleData[],
    candles15m: CandleData[],
    dataStatus: BtcOracleData['dataStatus'] = 'LIVE_HYPERLIQUID',
    sweepContext?: {
      hasConfirmedSslSweep?: boolean;
      hasConfirmedBslSweep?: boolean;
    }
  ): BtcOracleData {
    const timestamp = Date.now();
    const currentPrice = Number.isFinite(btcPrice) && btcPrice > 0 ? btcPrice : 0;
    const safePrice = currentPrice > 0 ? currentPrice : 1;

    // 1. Tendencia 1H (usa la vela 1H real de BTC cuando está disponible)
    const rawLast1h = candles1h[candles1h.length - 1];
    const last1h = rawLast1h
      ? {
          ...rawLast1h,
          close: currentPrice > 0 ? currentPrice : rawLast1h.close,
        }
      : {
          open: currentPrice,
          close: currentPrice,
          high: currentPrice,
          low: currentPrice,
          volume: 0,
          time: timestamp,
        };
    const diff1h = last1h.close - last1h.open;
    const var1h = last1h.open > 0 ? Number(((diff1h / last1h.open) * 100).toFixed(2)) : 0;
    const trend1hColor: 'VERDE' | 'ROJA' | 'NEUTRAL' =
      var1h > 0 ? 'VERDE' : var1h < 0 ? 'ROJA' : 'NEUTRAL';

    // 2. Tendencia 15M
    const last15m = candles15m[candles15m.length - 1] || last1h;
    const diff15m = last15m.close - last15m.open;
    const var15m = last15m.open > 0 ? Number(((diff15m / last15m.open) * 100).toFixed(2)) : 0;
    const trend15mColor: 'VERDE' | 'ROJA' | 'NEUTRAL' =
      var15m > 0 ? 'VERDE' : var15m < 0 ? 'ROJA' : 'NEUTRAL';

    // 3. RSI 15M (Wilder 14)
    const rsiVal = this.calculateRsi14(candles15m);
    let rsiInterpretation: BtcOracleData['rsi15m']['interpretation'] = 'Neutral';
    if (rsiVal < 30) rsiInterpretation = 'Sobreventa';
    else if (rsiVal <= 45) rsiInterpretation = 'Debilidad';
    else if (rsiVal <= 55) rsiInterpretation = 'Neutral';
    else if (rsiVal <= 70) rsiInterpretation = 'Fortaleza';
    else rsiInterpretation = 'Sobrecompra';

    // 4. ATR 1H (Wilder 14) & Zona de Ruptura (±0.5 * ATR)
    const atrVal = this.calculateAtr14(candles1h);
    const breakoutZoneOffset = Number((0.5 * atrVal).toFixed(2));
    const upperBreakoutZone = Number((currentPrice + breakoutZoneOffset).toFixed(2));
    const lowerBreakoutZone = Number((currentPrice - breakoutZoneOffset).toFixed(2));

    // 5. PDH / PDL reales sobre ventana 24H si hay velas suficientes
    const window24h = candles1h.slice(-24);
    const pdh =
      window24h.length >= 6
        ? Number(Math.max(...window24h.map((c) => c.high)).toFixed(2))
        : Number((currentPrice * 1.018).toFixed(2));
    const pdl =
      window24h.length >= 6
        ? Number(Math.min(...window24h.map((c) => c.low)).toFixed(2))
        : Number((currentPrice * 0.978).toFixed(2));
    const distanceToPdhPct =
      currentPrice > 0 ? Number((((pdh - currentPrice) / safePrice) * 100).toFixed(2)) : 0;
    const distanceToPdlPct =
      currentPrice > 0 ? Number((((currentPrice - pdl) / safePrice) * 100).toFixed(2)) : 0;

    // 6. Swings (5 superiores y 5 inferiores confirmados)
    const { swingHighs, swingLows } = this.identifySwings(candles1h, currentPrice);

    // 7. Consolidación Posible
    const recent4h = candles1h.slice(-4);
    const max4h = Math.max(...recent4h.map((c) => c.high), currentPrice);
    const min4h = Math.min(...recent4h.map((c) => c.low), currentPrice);
    const range4h = Number((max4h - min4h).toFixed(2));
    const isConsolidation = recent4h.length >= 4 && range4h < atrVal;

    // 8. Detección de posibles barridas con swings confirmados
    let lowerSweepDetected = false;
    let upperSweepDetected = false;
    let sweepLevel: number | null = null;
    let sweepMessage = 'Sin posibles barridas activas.';

    if (swingLows.length > 0) {
      const closestLow = swingLows[0].price;
      if (last1h.low < closestLow && last1h.close > closestLow) {
        lowerSweepDetected = true;
        sweepLevel = closestLow;
        sweepMessage = `POSIBLE BARRIDA INFERIOR: Vela 1H atravesó Swing Low ($${closestLow}) y recuperó ($${last1h.close}).`;
      }
    }

    if (swingHighs.length > 0) {
      const closestHigh = swingHighs[0].price;
      if (last1h.high > closestHigh && last1h.close < closestHigh) {
        upperSweepDetected = true;
        sweepLevel = closestHigh;
        sweepMessage = `POSIBLE BARRIDA SUPERIOR: Vela 1H superó Swing High ($${closestHigh}) y cerró por debajo ($${last1h.close}).`;
      }
    }

    // 9. Compuerta Direccional del Oráculo (umbral real 0.30% + candado DATA_STALE)
    const hasConfirmedSslSweep = Boolean(sweepContext?.hasConfirmedSslSweep || lowerSweepDetected);
    const hasConfirmedBslSweep = Boolean(sweepContext?.hasConfirmedBslSweep || upperSweepDetected);
    const gate = evaluateDirectionalOracle({
      btc1hChangePct: var1h,
      dataStale: dataStatus === 'DATA_STALE',
      hasConfirmedSslSweep,
      hasConfirmedBslSweep,
    });

    const isTotalBlock = !gate.allowLong && !gate.allowShort;

    let verdictType: OracleVerdictType = 'ESPERAR';
    let explanation = '';
    let rulePassed = !isTotalBlock;

    if (isTotalBlock) {
      verdictType = 'BLOQUEADO';
      explanation = `${gate.reason}. Todas las nuevas órdenes quedan congeladas hasta restaurar enlace L1.`;
      rulePassed = false;
    } else if (
      lowerSweepDetected &&
      gate.allowLong &&
      (rsiInterpretation === 'Sobreventa' ||
        rsiInterpretation === 'Debilidad' ||
        rsiInterpretation === 'Neutral')
    ) {
      verdictType = 'LONG';
      explanation = `AUTORIZADO LONG: BTC 1H ${var1h >= 0 ? '+' : ''}${var1h}% | ${gate.reason}. Barrida inferior en $${sweepLevel} con RSI 15M ${rsiVal}.`;
    } else if (
      upperSweepDetected &&
      gate.allowShort &&
      (rsiInterpretation === 'Sobrecompra' ||
        rsiInterpretation === 'Fortaleza' ||
        rsiInterpretation === 'Neutral')
    ) {
      verdictType = 'SHORT';
      explanation = `AUTORIZADO SHORT: BTC 1H ${var1h >= 0 ? '+' : ''}${var1h}% | ${gate.reason}. Barrida superior en $${sweepLevel} con rechazo bajista y RSI 15M ${rsiVal}.`;
    } else if (!gate.allowLong && gate.allowShort) {
      verdictType = 'ESPERAR';
      explanation = `${gate.reason}. Ruido alcista filtrado; cazando oportunidades SHORT confirmadas.`;
    } else if (gate.allowLong && !gate.allowShort) {
      verdictType = 'ESPERAR';
      explanation = `${gate.reason}. Cortos pausados; cazando oportunidades LONG confirmadas.`;
    } else if (isConsolidation) {
      verdictType = 'ESPERAR';
      explanation = `ORÁCULO NEUTRAL (${var1h >= 0 ? '+' : ''}${var1h}% dentro de ±${ARES_RISK_CONFIG.btc1hBlockThresholdPct}%): Compresión 4H ($${range4h} < ATR $${atrVal}). Esperando ruptura o barrida.`;
    } else {
      verdictType = 'ESPERAR';
      explanation = `ORÁCULO NEUTRAL (${var1h >= 0 ? '+' : ''}${var1h}% · LONG y SHORT habilitados): Sin bloqueo direccional; esperando barrida de liquidez o confluencia ≥ 3/5 motores.`;
    }

    return {
      timestamp,
      dataStatus,
      price: currentPrice,
      trend1h: {
        color: trend1hColor,
        open: last1h.open,
        close: last1h.close,
        variationPct: var1h,
        isBlocked: isTotalBlock,
        thresholdPct: ARES_RISK_CONFIG.btc1hBlockThresholdPct,
      },
      gate,
      trend15m: {
        color: trend15mColor,
        open: last15m.open,
        close: last15m.close,
        variationPct: var15m,
      },
      rsi15m: {
        value: rsiVal,
        interpretation: rsiInterpretation,
      },
      atr1h: {
        value: atrVal,
        breakoutZoneOffset,
        upperBreakoutZone,
        lowerBreakoutZone,
      },
      priors: {
        pdh,
        pdl,
        distanceToPdhPct,
        distanceToPdlPct,
      },
      swings: {
        swingHighs,
        swingLows,
      },
      consolidation: {
        isPossible: isConsolidation,
        range4h,
        atr1hValue: atrVal,
      },
      sweeps: {
        lowerSweepDetected,
        upperSweepDetected,
        detectedLevel: sweepLevel,
        message: sweepMessage,
      },
      verdict: {
        type: verdictType,
        explanation,
        rulePassed,
      },
    };
  }
}
