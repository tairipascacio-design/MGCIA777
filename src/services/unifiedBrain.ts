import { CandleData, OrderSide } from '../types/trading';
import { BtcOracleData } from './btcOracleEngine';
import {
  SweepDetectorEngine,
  SweepSignal,
  FalseBreakoutSignal,
  FakeSweepSignal,
} from './sweepDetector';
import { InstitutionalAnalysisEngine } from './institutionalAnalysis';
import { AdaptiveLearningProfile } from '../types/sweepHunter';
import {
  ARES_RISK_CONFIG,
  EngineVote,
  computeFiveEngineConsensus,
  computePositionSizing,
  evaluateDirectionalOracle,
  detectVolatilityRegime,
  evaluateAntiTopFilter,
  evaluateBtcLeaderToHighBetaTrigger,
  clampSignalTtlMs,
  roundAdaptivePrice,
  SizingOutput,
  VolatilityRegimeResult,
  AntiTopCheckResult,
  BtcLeaderSweepTrigger,
} from '../config/aresRiskConfig';

export interface UnifiedPillarVote {
  pillar: string;
  vote: 'LONG' | 'SHORT' | 'NEUTRAL';
  weight: number;
  summary: string;
}

export interface UnifiedBrainVerdict {
  action: 'LONG' | 'SHORT' | 'HOLD';
  authorized: boolean;
  unifiedScore: number; // 0 - 100 (consenso estricto de los 5 motores de señal)
  winProbabilityPct: number;
  expectedValueR: number;
  alignedPillarsCount: number;
  totalDirectionalPillars: number; // Siempre 5 (el Oráculo NO entra en el denominador)
  recommendedLeverage: number; // Topado a ARES_RISK_CONFIG.maxLeverage (5x)
  recommendedMarginUsdc: number;
  sizing: SizingOutput;
  allowLong: boolean;
  allowShort: boolean;
  oracleGateReason: string;
  entryPrice: number;
  stopLoss: number;
  takeProfit1: number;
  takeProfit2: number;
  riskRewardRatio: string;
  unifiedReasoning: string;
  voiceBrief: string;
  blockedReason?: string;
  pillarVotes: UnifiedPillarVote[];
  sweepSignal: SweepSignal;
  falseBreakout: FalseBreakoutSignal;
  fakeSweep: FakeSweepSignal;
  volatilityRegime: VolatilityRegimeResult;
  antiTop: AntiTopCheckResult;
  btcLeaderTrigger: BtcLeaderSweepTrigger;
  signalIssuedAt: number;
  signalTtlMs: number;
  signalExpiresAt: number;
  sweepQualityScore: number;
}

export class UnifiedBrainEngine {
  /**
   * CEREBRO ÚNICO ARES-X:
   * Evalúa estrictamente los 5 motores de señal (con mínimo 3/5 = 60%),
   * aplica por separado la Compuerta Direccional del Oráculo BTC (±0.30% + DATA_STALE),
   * y dimensiona con Kelly 1/2 (< 20 trades) + 5x ISOLATED + minNotional $11.50 + Escudo Verde Plus (+1.0R BE).
   */
  public static synthesize(params: {
    symbol: string;
    price: number;
    candles: CandleData[];
    cvdDelta: number;
    orderbookImbalance: number;
    oracleData: BtcOracleData;
    usdcBalance: number;
    maxAssetLeverage: number;
    learningProfile: AdaptiveLearningProfile;
    btcCandles?: CandleData[];
    btcPrice?: number;
    signalIssuedAt?: number;
    signalTtlMs?: number;
    now?: number;
  }): UnifiedBrainVerdict {
    const {
      symbol,
      price,
      candles,
      cvdDelta,
      orderbookImbalance,
      oracleData,
      usdcBalance,
      maxAssetLeverage,
      learningProfile,
      btcCandles = [],
      btcPrice = oracleData.price,
      signalIssuedAt = Date.now(),
      signalTtlMs = ARES_RISK_CONFIG.signalTtlDefaultMs,
      now = Date.now(),
    } = params;

    const rawAtr = oracleData.atr1h.value || price * 0.012;
    const atrPct = price > 0 ? rawAtr / price : 0.01;
    const clampedTtlMs = clampSignalTtlMs(signalTtlMs);

    // 1. Ejecutar motores matemáticos con umbrales dinámicos por símbolo/volatilidad
    const sweepSignal = SweepDetectorEngine.detectLiquiditySweep(candles, 20, symbol, atrPct);
    const falseBreakout = SweepDetectorEngine.detectFalseBreakout(candles, cvdDelta);
    const fakeSweep = SweepDetectorEngine.detectFakeSweep(candles, price, symbol, rawAtr);
    const smc = InstitutionalAnalysisEngine.runSmcAnalysis(candles, price);
    const ict = InstitutionalAnalysisEngine.runIctAnalysis(price);
    const wyckoff = InstitutionalAnalysisEngine.runWyckoffAnalysis(candles, oracleData.rsi15m.value);

    // 1b. Régimen de volatilidad + Disparador BTC Líder hacia alta beta (ej. ZEC-PERP)
    const volatilityRegime = detectVolatilityRegime({
      candles,
      currentPrice: price,
      symbol,
    });
    const btcLeaderTrigger = evaluateBtcLeaderToHighBetaTrigger({
      btcCandles: btcCandles.length >= 22 ? btcCandles : candles,
      btcPrice: btcPrice > 0 ? btcPrice : oracleData.price,
      btcAtrPct: oracleData.price > 0 ? (oracleData.atr1h.value || oracleData.price * 0.01) / oracleData.price : 0.01,
      targetSymbol: symbol,
      targetCandles: candles,
      targetPrice: price,
      targetRsi15m: oracleData.rsi15m.value,
      issuedAt: signalIssuedAt,
      ttlMs: clampedTtlMs,
      now,
    });

    const votes: UnifiedPillarVote[] = [];
    const engineVotes: EngineVote[] = [];
    let bullWeight = 0;
    let bearWeight = 0;

    // MOTOR 1: Barridas & SFP (simétrico SSL Long / BSL Short + BTC Líder -> Alta Beta)
    const minWick = Math.max(0.40, learningProfile.adaptiveMinWickRatio);
    const upperSym = symbol.toUpperCase();
    const isLeaderBtc = upperSym.startsWith('BTC');
    const isAltBeta = !isLeaderBtc;
    const btcLeaderLong =
      isAltBeta && btcLeaderTrigger.leaderSweepType === 'SSL_LONG' && !btcLeaderTrigger.isExpired;
    const btcLeaderShort =
      isAltBeta && btcLeaderTrigger.leaderSweepType === 'BSL_SHORT' && !btcLeaderTrigger.isExpired;

    const isSslConfirmed =
      (sweepSignal.type === 'SSL_SWEEP_BULLISH' && sweepSignal.wickRatio >= minWick) ||
      falseBreakout.status === 'FALSE_BREAKOUT_BEAR_TRAP' ||
      btcLeaderLong;
    const isBslConfirmed =
      (sweepSignal.type === 'BSL_SWEEP_BEARISH' && sweepSignal.wickRatio >= minWick) ||
      falseBreakout.status === 'FALSE_BREAKOUT_BULL_TRAP' ||
      btcLeaderShort;

    if (isSslConfirmed) {
      bullWeight += 28;
      engineVotes.push('LONG');
      votes.push({
        pillar: 'Barridas & SFP',
        vote: 'LONG',
        weight: 28,
        summary:
          sweepSignal.type === 'SSL_SWEEP_BULLISH'
            ? `SSL Sweep (${Math.round(sweepSignal.wickRatio * 100)}% mecha)`
            : btcLeaderLong
            ? `BTC Líder SSL -> ${symbol} (Beta ${btcLeaderTrigger.betaRatio}x)`
            : 'Bear Trap SFP',
      });
    } else if (isBslConfirmed) {
      bearWeight += 28;
      engineVotes.push('SHORT');
      votes.push({
        pillar: 'Barridas & SFP',
        vote: 'SHORT',
        weight: 28,
        summary:
          sweepSignal.type === 'BSL_SWEEP_BEARISH'
            ? `BSL Sweep (${Math.round(sweepSignal.wickRatio * 100)}% mecha)`
            : btcLeaderShort
            ? `BTC Líder BSL -> ${symbol} (Beta ${btcLeaderTrigger.betaRatio}x)`
            : 'Bull Trap SFP',
      });
    } else {
      engineVotes.push('NEUTRAL');
      votes.push({
        pillar: 'Barridas & SFP',
        vote: 'NEUTRAL',
        weight: 0,
        summary: 'Sin barrida SSL/BSL con vol > 1.5x',
      });
    }

    // MOTOR 2: Estructura SMC (Order Block + FVG + BOS)
    const smcBonus = smc.hasFvg ? 4 : 0;
    if (smc.orderBlockType === 'BULLISH_OB' || smc.marketStructure === 'BULLISH_BOS') {
      bullWeight += 18 + smcBonus;
      engineVotes.push('LONG');
      votes.push({
        pillar: 'Estructura SMC',
        vote: 'LONG',
        weight: 18 + smcBonus,
        summary: `Order Block Comprador${smc.hasFvg ? ' + FVG' : ''}`,
      });
    } else if (smc.orderBlockType === 'BEARISH_OB' || smc.marketStructure === 'BEARISH_BOS') {
      bearWeight += 18 + smcBonus;
      engineVotes.push('SHORT');
      votes.push({
        pillar: 'Estructura SMC',
        vote: 'SHORT',
        weight: 18 + smcBonus,
        summary: `Order Block Vendedor${smc.hasFvg ? ' + FVG' : ''}`,
      });
    } else {
      engineVotes.push('NEUTRAL');
      votes.push({
        pillar: 'Estructura SMC',
        vote: 'NEUTRAL',
        weight: 0,
        summary: 'Estructura en rango neutral',
      });
    }

    // MOTOR 3: Wyckoff & RSI 15m
    const rsi = oracleData.rsi15m.value;
    if (wyckoff.signal === 'SPRING_BUY' || (rsi >= 25 && rsi <= 46)) {
      bullWeight += 18;
      engineVotes.push('LONG');
      votes.push({
        pillar: 'Wyckoff & RSI 15m',
        vote: 'LONG',
        weight: 18,
        summary: `RSI ${rsi} zona descuento / Spring`,
      });
    } else if (wyckoff.signal === 'UTAD_SELL' || (rsi >= 54 && rsi <= 75)) {
      bearWeight += 18;
      engineVotes.push('SHORT');
      votes.push({
        pillar: 'Wyckoff & RSI 15m',
        vote: 'SHORT',
        weight: 18,
        summary: `RSI ${rsi} zona distribución / UTAD`,
      });
    } else {
      engineVotes.push('NEUTRAL');
      votes.push({
        pillar: 'Wyckoff & RSI 15m',
        vote: 'NEUTRAL',
        weight: 0,
        summary: `RSI ${rsi} en equilibrio`,
      });
    }

    // MOTOR 4: Order Flow L2/CVD
    if (cvdDelta > 0 && orderbookImbalance >= 3) {
      bullWeight += 18;
      engineVotes.push('LONG');
      votes.push({
        pillar: 'Order Flow L2/CVD',
        vote: 'LONG',
        weight: 18,
        summary: `CVD +${Math.round(cvdDelta)} & Bids +${orderbookImbalance}%`,
      });
    } else if (cvdDelta < 0 && orderbookImbalance <= -3) {
      bearWeight += 18;
      engineVotes.push('SHORT');
      votes.push({
        pillar: 'Order Flow L2/CVD',
        vote: 'SHORT',
        weight: 18,
        summary: `CVD ${Math.round(cvdDelta)} & Asks ${orderbookImbalance}%`,
      });
    } else {
      engineVotes.push('NEUTRAL');
      votes.push({
        pillar: 'Order Flow L2/CVD',
        vote: 'NEUTRAL',
        weight: 0,
        summary: `Flujo neutral (Imb ${orderbookImbalance}%)`,
      });
    }

    // MOTOR 5: ICT & Memoria Adaptativa IA
    const candidatePreMemory: OrderSide = bullWeight >= bearWeight ? 'LONG' : 'SHORT';
    const inKillzone = ict.currentKillzone !== 'OUTSIDE_KILLZONE';
    const symbolSideKey = `${symbol} ${candidatePreMemory}`;
    const isReinforced =
      learningProfile.reinforcedPatterns.includes(sweepSignal.type) ||
      learningProfile.reinforcedPatterns.includes(symbolSideKey);
    const isPenalized =
      learningProfile.penalizedPatterns.includes(sweepSignal.type) ||
      learningProfile.penalizedPatterns.includes(symbolSideKey);

    let ictVote: EngineVote = candidatePreMemory;
    if (isPenalized && sweepSignal.volumeMultiplier < 1.8) {
      ictVote = 'NEUTRAL';
    } else if (bullWeight === bearWeight && !inKillzone && !isReinforced) {
      ictVote = 'NEUTRAL';
    }

    const memoryPts = (inKillzone ? 10 : 6) + (isReinforced ? 10 : 0) - (isPenalized ? 15 : 0);
    if (ictVote === 'LONG') bullWeight += Math.max(0, memoryPts);
    if (ictVote === 'SHORT') bearWeight += Math.max(0, memoryPts);

    engineVotes.push(ictVote);
    votes.push({
      pillar: 'ICT & Memoria IA',
      vote: ictVote,
      weight: ictVote === 'NEUTRAL' ? 0 : Math.max(0, memoryPts),
      summary: `${ict.currentKillzone.replace('_', ' ')} · ${
        isReinforced ? 'Reforzado (+peso)' : isPenalized ? 'Penalizado' : 'Kelly 1/2 Calibrado'
      }`,
    });

    // Consenso estricto de los 5 motores (Oráculo separado del denominador)
    const consensus = computeFiveEngineConsensus(engineVotes);
    const dominantCandidate: OrderSide =
      consensus.action !== 'HOLD'
        ? consensus.action
        : bullWeight >= bearWeight
        ? 'LONG'
        : 'SHORT';

    // Compuerta Direccional del Oráculo BTC (±0.30% + DATA_STALE + excepción barrida confirmada)
    const oracleGate = evaluateDirectionalOracle({
      btc1hChangePct: oracleData.trend1h.variationPct,
      dataStale: oracleData.dataStatus === 'DATA_STALE',
      hasConfirmedSslSweep: isSslConfirmed,
      hasConfirmedBslSweep: isBslConfirmed,
    });

    // Geometría de Stop Loss (topada a maxSlDistancePct = 3%) y Targets (+EV) con precisión adaptativa
    const entryPrice = roundAdaptivePrice(price);
    const clampedStopDistance =
      entryPrice > 0
        ? Math.min(
            entryPrice * (ARES_RISK_CONFIG.maxSlDistancePct * 0.92),
            Math.max(entryPrice * 0.008, rawAtr * 0.72)
          )
        : 0;
    const stopLoss =
      entryPrice > 0
        ? roundAdaptivePrice(
            dominantCandidate === 'LONG'
              ? entryPrice - clampedStopDistance
              : entryPrice + clampedStopDistance
          )
        : 0;
    const takeProfit1 =
      entryPrice > 0
        ? roundAdaptivePrice(
            dominantCandidate === 'LONG'
              ? entryPrice + clampedStopDistance * 1.5
              : entryPrice - clampedStopDistance * 1.5
          )
        : 0;
    const takeProfit2 =
      entryPrice > 0
        ? roundAdaptivePrice(
            dominantCandidate === 'LONG'
              ? entryPrice + clampedStopDistance * 2.5
              : entryPrice - clampedStopDistance * 2.5
          )
        : 0;

    // Dimensionamiento unificado: 5x ISOLATED, Kelly 0.5 (< 20 trades), máx 30% balance, mínimo nocional $11.50
    const sizing = computePositionSizing({
      equityUsd: usdcBalance,
      entryPrice,
      stopLossPrice: stopLoss,
      learnedTrades: learningProfile.closedTradesCount,
      calibratedKellyPct: learningProfile.kellyScaleFactor,
    });

    const recommendedLeverage = Math.min(
      ARES_RISK_CONFIG.maxLeverage,
      Math.max(1, maxAssetLeverage || ARES_RISK_CONFIG.maxLeverage),
      Math.max(1, learningProfile.adaptiveLeverageCap || ARES_RISK_CONFIG.maxLeverage)
    );
    const recommendedMarginUsdc = sizing.allowed ? sizing.marginUsd : 0;

    const unifiedScore = consensus.score;
    const winProbabilityPct = Math.max(
      40,
      Math.min(86, Math.round(35 + unifiedScore * 0.5))
    );
    const winP = winProbabilityPct / 100;
    const expectedValueR = Number((winP * 2.5 - (1 - winP) * 1.0).toFixed(2));

    // Filtro Anti-Top / Anti-Bottom sobre dirección dominante
    const antiTop = evaluateAntiTopFilter({
      side: dominantCandidate,
      candles,
      currentPrice: entryPrice,
      rsi15m: oracleData.rsi15m.value,
    });

    const isSignalExpired = now - signalIssuedAt > clampedTtlMs;

    // Filtros deterministas finales
    let blockedReason: string | undefined;
    if (!oracleGate.allowLong && !oracleGate.allowShort) {
      blockedReason = oracleGate.reason;
    } else if (!volatilityRegime.entryAuthorized) {
      blockedReason = volatilityRegime.reason;
    } else if (isSignalExpired) {
      blockedReason = `EXPIRED_TTL: Señal caducada fuera de ventana ${(clampedTtlMs / 1000).toFixed(0)}s (5-10s).`;
    } else if (!antiTop.passed) {
      blockedReason = antiTop.reason;
    } else if (fakeSweep.isTrap) {
      blockedReason = `Filtro Anti-Inducement (${symbol}): Pool macro a ${fakeSweep.distanceToMajorPoolPct}% (< ${fakeSweep.inducementThresholdPct}%).`;
    } else if (consensus.action === 'HOLD' || consensus.alignedCount < 3) {
      blockedReason = `Consenso insuficiente (${consensus.alignedCount}/5 motores alineados; mínimo 3/5 = 60%).`;
    } else if (dominantCandidate === 'LONG' && !oracleGate.allowLong) {
      blockedReason = `${oracleGate.reason} (LONG pausado).`;
    } else if (dominantCandidate === 'SHORT' && !oracleGate.allowShort) {
      blockedReason = `${oracleGate.reason} (SHORT pausado).`;
    } else if (dominantCandidate === 'LONG' && rsi > 74) {
      blockedReason = `Sobrecompra extrema (RSI ${rsi}): compra bloqueada.`;
    } else if (dominantCandidate === 'SHORT' && rsi < 26) {
      blockedReason = `Sobreventa extrema (RSI ${rsi}): venta bloqueada.`;
    } else if (!sizing.allowed) {
      blockedReason = sizing.reason;
    }

    const authorized = !blockedReason;
    const action: 'LONG' | 'SHORT' | 'HOLD' = authorized ? dominantCandidate : 'HOLD';

    const alignedLabels = votes
      .filter((v) => v.vote === dominantCandidate)
      .map((v) => v.pillar)
      .join(' + ');

    const btcLeaderNote =
      isAltBeta && btcLeaderTrigger.leaderSweepType !== 'NONE'
        ? ` | BTC Líder ${btcLeaderTrigger.leaderSweepType} -> ${symbol} (Beta ${btcLeaderTrigger.betaRatio}x)`
        : '';

    const sweepBonus =
      sweepSignal.type !== 'NONE'
        ? Math.round(sweepSignal.wickRatio * 20 + Math.min(15, sweepSignal.volumeMultiplier * 4))
        : falseBreakout.status !== 'NONE'
        ? 18
        : btcLeaderLong || btcLeaderShort
        ? 12
        : 0;
    const sweepQualityScore = Number(
      (
        unifiedScore +
        sweepBonus +
        (authorized ? 20 : 0) +
        (volatilityRegime.regime === 'EXPANSION_OPTIMAL' ? 8 : 0) -
        (fakeSweep.isTrap ? 25 : 0)
      ).toFixed(1)
    );

    const unifiedReasoning = authorized
      ? `CONSENSO ${dominantCandidate} (${consensus.alignedCount}/5 motores · ${unifiedScore}% · +${expectedValueR}R EV${btcLeaderNote}): ${alignedLabels}. ${recommendedLeverage}x ${ARES_RISK_CONFIG.marginMode} Post-Only · Régimen ${volatilityRegime.regime} · ${antiTop.reason}.`
      : `${blockedReason} (${consensus.alignedCount}/5 motores en ${dominantCandidate}, ${unifiedScore}%).`;

    const voiceBrief = authorized
      ? `Cerebro único autoriza ${dominantCandidate} Post Only en ${symbol} a ${recommendedLeverage}x aislado con ${consensus.alignedCount} de 5 motores y Escudo Verde Plus.`
      : `Cerebro único filtrando ${symbol}: ${blockedReason || 'esperando consenso 3 de 5'}.`;

    return {
      action,
      authorized,
      unifiedScore,
      winProbabilityPct,
      expectedValueR,
      alignedPillarsCount: consensus.alignedCount,
      totalDirectionalPillars: consensus.total,
      recommendedLeverage,
      recommendedMarginUsdc,
      sizing,
      allowLong: oracleGate.allowLong,
      allowShort: oracleGate.allowShort,
      oracleGateReason: oracleGate.reason,
      entryPrice,
      stopLoss,
      takeProfit1,
      takeProfit2,
      riskRewardRatio: '1:2.5',
      unifiedReasoning,
      voiceBrief,
      blockedReason,
      pillarVotes: votes,
      sweepSignal,
      falseBreakout,
      fakeSweep,
      volatilityRegime,
      antiTop,
      btcLeaderTrigger,
      signalIssuedAt,
      signalTtlMs: clampedTtlMs,
      signalExpiresAt: signalIssuedAt + clampedTtlMs,
      sweepQualityScore,
    };
  }
}
