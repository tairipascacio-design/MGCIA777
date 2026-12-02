import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { CryptoAsset, CandleData, Position, OrderSide, MarginMode } from '../types/trading';
import { ProtocolId, Web3WalletState } from '../types/protocols';
import { BtcOracleData } from '../services/btcOracleEngine';
import {
  SweepSignal,
  FalseBreakoutSignal,
  FakeSweepSignal,
} from '../services/sweepDetector';
import { UnifiedBrainEngine, UnifiedBrainVerdict } from '../services/unifiedBrain';
import {
  AutonomousAiStatus,
  BotSessionStats,
  SweepHunterTradeLog,
  SweepHunterDecision,
  AdaptiveLearningProfile,
} from '../types/sweepHunter';
import { tacticalAudio } from '../utils/audio';
import { TacticalNotificationService } from '../utils/browserNotifications';
import { ProtocolEnginesService } from '../services/protocolEngines';
import { HyperliquidExchangeService } from '../utils/hyperliquidExchange';
import { safeReadJson } from '../utils/safeFetch';
import {
  ARES_RISK_CONFIG,
  evaluateEscudoVerdePlus,
  buildDeterministicCloid,
  clampSignalTtlMs,
  roundAdaptivePrice,
  GlobalMarketCandidate,
  GlobalCandidateStatus,
  evaluateLiquidityAndSpreadGuard,
  evaluateGlobalFiveEngineSignal,
} from '../config/aresRiskConfig';
import type { CloudTelemetryState, GlobalUniverseStats } from './useMarketStream';

export const DEFAULT_ADAPTIVE_LEARNING_PROFILE: AdaptiveLearningProfile = {
  totalTradesRecorded: 0,
  closedTradesCount: 0,
  wins: 0,
  losses: 0,
  winRatePct: 0,
  totalLearnedPnl: 0,
  profitFactor: 1.0,
  consecutiveLosses: 0,
  adaptiveMinWickRatio: 0.4,
  adaptiveMinConfidence: 60,
  adaptiveLeverageCap: ARES_RISK_CONFIG.maxLeverage,
  kellyScaleFactor: ARES_RISK_CONFIG.kellyFractionInitial,
  strategyStats: [],
  symbolSideStats: [],
  penalizedPatterns: [],
  reinforcedPatterns: [],
  learnedInsights: [
    'Calibración base activa: 5x ISOLATED + Kelly 1/2 (< 20 trades). Cada operación cerrada o fill real L1 recalibra la IA.',
  ],
  lastUpdatedAt: Date.now(),
};

interface UseSweepHunterAutonomousProps {
  assets: CryptoAsset[];
  activeAsset: CryptoAsset;
  isLivePriceSynced: boolean;
  candles: CandleData[];
  cvdDelta: number;
  oracleData: BtcOracleData;
  orderbookImbalance: number;
  selectedProtocol: ProtocolId;
  walletState: Web3WalletState;
  positions: Position[];
  onExecuteOrder: (order: {
    id?: string;
    symbol: string;
    side: OrderSide;
    margin: number;
    leverage: number;
    marginMode: MarginMode;
    takeProfit?: number;
    stopLoss?: number;
    initialStopLoss?: number;
    protocol: ProtocolId;
    txHash?: string;
    cloid?: string;
    entryPriceOverride?: number;
    source?: 'AUTONOMOUS_AI' | 'MANUAL_OPERATOR';
  }) => void;
  onClosePosition: (id: string, partial?: boolean) => void;
  onSetBreakEven: (id: string) => void;
  onUpdateStopLoss: (id: string, newStopLoss: number) => void;
  btcCandles15m?: CandleData[];
  btcPrice?: number;
  cloudTelemetry?: CloudTelemetryState;
  bestBid?: number;
  bestAsk?: number;
}

export function useSweepHunterAutonomous({
  assets,
  activeAsset,
  isLivePriceSynced,
  candles,
  cvdDelta,
  oracleData,
  orderbookImbalance,
  selectedProtocol,
  walletState,
  positions,
  onExecuteOrder,
  onClosePosition,
  onSetBreakEven,
  onUpdateStopLoss,
  btcCandles15m = [],
  btcPrice,
  cloudTelemetry,
  bestBid,
  bestAsk,
}: UseSweepHunterAutonomousProps) {
  // Autonomy switch state: ON / OFF (OFF NEVER closes open positions)
  const [isAiAutonomyEnabled, setIsAiAutonomyEnabled] = useState<boolean>(() => {
    try {
      if (typeof window === 'undefined') return false;
      return localStorage.getItem('ares_ai_autonomy_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [autonomousStatus, setAutonomousStatus] = useState<AutonomousAiStatus>(() => {
    try {
      if (typeof window !== 'undefined' && localStorage.getItem('ares_ai_autonomy_enabled') === 'true') {
        return 'MONITORING';
      }
    } catch {
      // Ignore storage error
    }
    return 'OFF';
  });

  // Optional Gemini Veto Filter (default OFF -> $0 Gemini API cost during live trading)
  const [geminiVetoEnabled, setGeminiVetoEnabled] = useState<boolean>(() => {
    try {
      if (typeof window === 'undefined') return false;
      return localStorage.getItem('ares_gemini_veto_enabled') === 'true';
    } catch {
      return false;
    }
  });

  // Persisted trade logs, decision history, adaptive learning profile, bot session stats, and shield activity
  const [tradeLogs, setTradeLogs] = useState<SweepHunterTradeLog[]>([]);
  const [decisionHistory, setDecisionHistory] = useState<SweepHunterDecision[]>([]);
  const [lastDecision, setLastDecision] = useState<SweepHunterDecision | null>(null);
  const [learningProfile, setLearningProfile] = useState<AdaptiveLearningProfile>(
    DEFAULT_ADAPTIVE_LEARNING_PROFILE
  );
  const [sessionStats, setSessionStats] = useState<BotSessionStats>(() => ({
    engineStartedAt: Date.now(),
    sessionStartedAt: Date.now(),
    closedTradesCount: 0,
    openTradesCount: 0,
    wins: 0,
    losses: 0,
    winRatePct: 0,
    netPnlUsd: 0,
    profitFactor: 1.0,
    botCloidsCount: 0,
  }));
  const [shieldStatusMessage, setShieldStatusMessage] = useState<string>(
    'ESCUDO VERDE PLUS ACTIVO: BE en +1.0R (+0.15% fees) · Trailing +1.5R (0.8R) · Parciales 50% solo si nocional ≥ $30'
  );

  // Global Multi-Market Radar ranked candidates ($0 Gemini API calls)
  const [clientRadar, setClientRadar] = useState<GlobalMarketCandidate[]>([]);

  // Timestamp & concurrency references
  const lastExecutionTimeRef = useRef<number>(0);
  const lastMultiScanTimeRef = useRef<number>(0);
  const isExecutingRef = useRef<boolean>(false);
  const closingPositionIdsRef = useRef<Set<string>>(new Set());
  const partialLockedIdsRef = useRef<Set<string>>(new Set());
  const feeBreakEvenIdsRef = useRef<Set<string>>(new Set());
  const initialSlMapRef = useRef<Map<string, number>>(new Map());
  const hlInitialSlMapRef = useRef<Map<string, number>>(new Map());
  const hlLastSlSentRef = useRef<Map<string, number>>(new Map());
  const hlPartialLockedRef = useRef<Set<string>>(new Set());
  const hlActionInFlightRef = useRef<Set<string>>(new Set());
  const clientLockCoinsRef = useRef<Set<string>>(new Set());
  const globalCandleCacheRef = useRef<Map<string, { candles: CandleData[]; fetchedAt: number }>>(new Map());
  const globalL2CacheRef = useRef<
    Map<string, { bestBid: number; bestAsk: number; bidDepthUsd: number; askDepthUsd: number; imbalance: number; fetchedAt: number }>
  >(new Map());
  const prevHlOpenMapRef = useRef<Map<string, { coin: string; unrealizedPnl: number }>>(new Map());
  const lastSyncedFillsSigRef = useRef<string>('');
  const lastNarratedVerdictRef = useRef<string>('');
  const lastNarratedSweepAtRef = useRef<number>(0);
  const tradeLogsRef = useRef<SweepHunterTradeLog[]>([]);

  useEffect(() => {
    tradeLogsRef.current = tradeLogs;
  }, [tradeLogs]);

  const [signalTtlMs, setSignalTtlMsState] = useState<number>(ARES_RISK_CONFIG.signalTtlDefaultMs);
  const [nowClock, setNowClock] = useState<number>(() => Date.now());
  const signalEpochRef = useRef<{ signature: string; issuedAt: number }>({
    signature: '',
    issuedAt: Date.now(),
  });

  const setSignalTtlMs = useCallback((nextTtlMs: number) => {
    setSignalTtlMsState(clampSignalTtlMs(nextTtlMs));
  }, []);

  // Stamp signalIssuedAt once per new BTC/asset 15m candle epoch so 5-10s TTL window counts down cleanly
  const activeCandleTime = candles.length ? candles[candles.length - 1]?.time || 0 : 0;
  const btcLeaderCandleTime = btcCandles15m.length ? btcCandles15m[btcCandles15m.length - 1]?.time || 0 : 0;
  const epochSignature = `${activeAsset.symbol}:${activeCandleTime}:${btcLeaderCandleTime}`;
  if (signalEpochRef.current.signature !== epochSignature) {
    signalEpochRef.current = { signature: epochSignature, issuedAt: Date.now() };
  }

  useEffect(() => {
    const timer = setInterval(() => setNowClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Parse numeric balance
  const numericUsdcBalance = parseFloat(walletState.usdcBalance.replace(/[^0-9.]/g, '')) || 0;

  // LIVE UNIFIED MASTER BRAIN SYNTHESIS (5 Signal Engines + BTC Líder -> Alta Beta + Volatilidad + TTL + Anti-Top + 5x Sizing)
  const unifiedVerdict: UnifiedBrainVerdict = useMemo(
    () =>
      UnifiedBrainEngine.synthesize({
        symbol: activeAsset.symbol,
        price: activeAsset.currentPrice,
        candles,
        cvdDelta,
        orderbookImbalance,
        oracleData,
        usdcBalance: numericUsdcBalance,
        maxAssetLeverage: Math.min(ARES_RISK_CONFIG.maxLeverage, activeAsset.maxLeverage),
        learningProfile,
        btcCandles: btcCandles15m,
        btcPrice: btcPrice || oracleData.price,
        signalIssuedAt: signalEpochRef.current.issuedAt,
        signalTtlMs,
        now: nowClock,
      }),
    [
      activeAsset.symbol,
      activeAsset.currentPrice,
      activeAsset.maxLeverage,
      candles,
      cvdDelta,
      orderbookImbalance,
      oracleData,
      numericUsdcBalance,
      learningProfile,
      btcCandles15m,
      btcPrice,
      signalTtlMs,
      nowClock,
    ]
  );

  // Hydrate persisted trade memory & adaptive learning on mount
  useEffect(() => {
    let active = true;
    fetch('/api/memory/state')
      .then((res) => (res.ok ? safeReadJson(res, 'Memoria Estado') : null))
      .then((data) => {
        if (!active || !data) return;
        if (Array.isArray(data.tradeHistory)) {
          setTradeLogs(data.tradeHistory);
        }
        if (Array.isArray(data.decisionHistory)) {
          setDecisionHistory(data.decisionHistory);
          if (data.decisionHistory.length > 0) {
            setLastDecision(data.decisionHistory[0]);
          }
        }
        if (data.learningProfile) {
          setLearningProfile(data.learningProfile);
        }
        if (data.sessionStats) {
          setSessionStats(data.sessionStats);
        }
        if (typeof data.isAiAutonomyEnabled === 'boolean') {
          const savedLocal = localStorage.getItem('ares_ai_autonomy_enabled');
          if (savedLocal === null) {
            setIsAiAutonomyEnabled(data.isAiAutonomyEnabled);
            localStorage.setItem('ares_ai_autonomy_enabled', String(data.isAiAutonomyEnabled));
            setAutonomousStatus(data.isAiAutonomyEnabled ? 'MONITORING' : 'OFF');
          }
        }
      })
      .catch((err) => console.warn('Could not hydrate AI memory:', err));

    return () => {
      active = false;
    };
  }, []);

  // Auto-hydrate Memoria & Aprendizaje from real Hyperliquid userFills whenever fills arrive/update
  useEffect(() => {
    const fills = walletState.hyperliquidState?.recentFills;
    if (!Array.isArray(fills) || fills.length === 0) return;

    const latestFill = fills[0] || {};
    const sig = `${fills.length}:${latestFill.tid || latestFill.hash || latestFill.time || ''}`;
    const prevSig = lastSyncedFillsSigRef.current;
    if (sig === prevSig) return;
    lastSyncedFillsSigRef.current = sig;

    // If a brand-new real Hyperliquid closing fill arrives after initial load, trigger cha-ching & voice report!
    if (prevSig) {
      const closedPnl = parseFloat(latestFill.closedPnl || '0') || 0;
      const fee = parseFloat(latestFill.fee || '0') || 0;
      const netPnl = closedPnl - fee;
      const fillCoin = String(latestFill.coin || '').toUpperCase();
      if (Math.abs(closedPnl) > 0.001 && fillCoin) {
        if (netPnl > 0) {
          tacticalAudio.playCashRegister();
          tacticalAudio.speakTacticalVoice(
            `¡Cachín! Trade positivo cerrado en ${fillCoin} con ganancia de más ${netPnl.toFixed(2)} dólares.`,
            { priority: 'high' }
          );
          TacticalNotificationService.notifyTakeProfit(`${fillCoin}-PERP`, netPnl);
        } else {
          tacticalAudio.playKlaxon();
          tacticalAudio.speakTacticalVoice(
            `Operación cerrada en ${fillCoin} con resultado de ${netPnl.toFixed(2)} dólares.`
          );
        }
      }
    }

    fetch('/api/memory/sync-fills', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fills }),
    })
      .then((res) => (res.ok ? safeReadJson(res, 'Sync Fills L1') : null))
      .then((data) => {
        if (!data) return;
        if (Array.isArray(data.tradeHistory)) {
          setTradeLogs(data.tradeHistory);
        }
        if (data.learningProfile) {
          setLearningProfile(data.learningProfile);
        }
        if (data.sessionStats) {
          setSessionStats(data.sessionStats);
        }
      })
      .catch(() => {});
  }, [walletState.hyperliquidState?.recentFills]);

  // Persist a trade open/close event and recompute AI adaptive weights on backend
  const recordTradeEvent = useCallback(async (trade: SweepHunterTradeLog) => {
    setTradeLogs((prev) => {
      const idx = prev.findIndex((t) => t.id === trade.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], ...trade };
        return next;
      }
      return [trade, ...prev.slice(0, 199)];
    });

    try {
      const res = await fetch('/api/memory/record-trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ trade }),
      });
      if (res.ok) {
        const data = await safeReadJson(res, 'Registro Trade');
        if (data.learningProfile) {
          setLearningProfile(data.learningProfile);
        }
        if (data.sessionStats) {
          setSessionStats(data.sessionStats);
        }
        if (Array.isArray(data.tradeHistory)) {
          setTradeLogs(data.tradeHistory);
        }
      }
    } catch (err) {
      console.warn('Could not persist trade event:', err);
    }
  }, []);

  // Persist a decision event to backend
  const recordDecisionEvent = useCallback(async (decision: SweepHunterDecision) => {
    setLastDecision(decision);
    setDecisionHistory((prev) => {
      const filtered = prev.filter((d) => d.id !== decision.id);
      return [decision, ...filtered.slice(0, 49)];
    });

    try {
      await fetch('/api/memory/record-decision', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
    } catch {
      // silent background sync
    }
  }, []);

  // Reset all learned AI memory
  const resetLearnedMemory = useCallback(async () => {
    try {
      const res = await fetch('/api/memory/reset', { method: 'POST' });
      if (res.ok) {
        const data = await safeReadJson(res, 'Reset Memoria');
        setTradeLogs(data.memory?.tradeHistory || []);
        setDecisionHistory(data.memory?.decisionHistory || []);
        setLastDecision(null);
        setLearningProfile(data.memory?.learningProfile || DEFAULT_ADAPTIVE_LEARNING_PROFILE);
        if (data.memory?.sessionStats) {
          setSessionStats(data.memory.sessionStats);
        }
        lastSyncedFillsSigRef.current = '';
        tacticalAudio.playClick();
      }
    } catch (err) {
      console.warn('Failed resetting memory:', err);
    }
  }, []);

  // Reset only bot session scoreboard boundary (ENGINE_START) while preserving adaptive learning
  const resetBotSession = useCallback(async () => {
    try {
      const res = await fetch('/api/memory/session-reset', { method: 'POST' });
      if (res.ok) {
        const data = await safeReadJson(res, 'Reset Sesión Bot');
        if (data.sessionStats) {
          setSessionStats(data.sessionStats);
        }
        tacticalAudio.playClick();
      }
    } catch (err) {
      console.warn('Failed resetting bot session:', err);
    }
  }, []);

  const toggleGeminiVeto = useCallback(() => {
    setGeminiVetoEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('ares_gemini_veto_enabled', String(next));
      } catch {
        // ignore storage error
      }
      tacticalAudio.playToggle(next);
      return next;
    });
  }, []);

  // Toggle autonomy switch ON / OFF (OFF NEVER closes open positions)
  const toggleAiAutonomy = useCallback(() => {
    setIsAiAutonomyEnabled((prev) => {
      const next = !prev;
      localStorage.setItem('ares_ai_autonomy_enabled', String(next));
      tacticalAudio.playToggle(next);
      if (next) {
        if (!oracleData.gate.allowLong && !oracleData.gate.allowShort) {
          setAutonomousStatus('BLOCKED_ORACLE_RED');
          tacticalAudio.speakTacticalVoice('Cerebro único armado en espera: enlace L1 degradado.', {
            priority: 'high',
          });
        } else {
          setAutonomousStatus('MONITORING');
          tacticalAudio.speakTacticalVoice(
            'Cerebro único armado en 5x aislado con Kelly un medio y Escudo Verde Plus.',
            { priority: 'high' }
          );
        }
      } else {
        setAutonomousStatus('OFF');
        tacticalAudio.speakTacticalVoice(
          'Autonomía pausada. Posiciones abiertas permanecen intactas bajo Escudo Verde Plus.',
          { priority: 'high' }
        );
      }
      return next;
    });
  }, [oracleData.gate.allowLong, oracleData.gate.allowShort]);

  // Narrate & play arcade sweep alert when Unified Brain detects an authorized actionable consensus
  useEffect(() => {
    if (!unifiedVerdict.authorized || unifiedVerdict.action === 'HOLD') return;
    const sig = `${activeAsset.symbol}:${unifiedVerdict.action}:${unifiedVerdict.alignedPillarsCount}`;
    const now = Date.now();
    if (sig === lastNarratedVerdictRef.current && now - lastNarratedSweepAtRef.current < 30_000) {
      return;
    }
    lastNarratedVerdictRef.current = sig;
    lastNarratedSweepAtRef.current = now;
    tacticalAudio.playSweepAlert();
    tacticalAudio.speakTacticalVoice(
      `Atención: consenso ${unifiedVerdict.action} en ${activeAsset.symbol} con ${unifiedVerdict.alignedPillarsCount} de 5 motores alineados.`
    );
  }, [
    activeAsset.symbol,
    unifiedVerdict.action,
    unifiedVerdict.alignedPillarsCount,
    unifiedVerdict.authorized,
  ]);

  // "ESCUDO VERDE PLUS": BE en +1.0R (+0.15% fees), Trailing +1.5R (0.8R), parcial 50% solo si nocional >= $30
  useEffect(() => {
    if (!isLivePriceSynced || !positions.length) return;
    const hlPositions = walletState.hyperliquidState?.positions || [];

    positions.forEach((pos) => {
      if (closingPositionIdsRef.current.has(pos.id)) return;
      const coin = pos.symbol.replace('-PERP', '').toUpperCase();
      // If Hyperliquid L1 is connected and already tracks this coin on-chain, the on-chain HL Escudo loop
      // below is the single source of truth (prevents duplicate BE + TP/Partial dispatches on the same asset).
      if (pos.protocol === 'HYPERLIQUID' && walletState.address) {
        const hasLiveOnChain = hlPositions.some(
          (item: any) =>
            String(item?.position?.coin || '').toUpperCase() === coin &&
            Math.abs(parseFloat(item?.position?.szi || '0')) > 0
        );
        if (hasLiveOnChain) {
          return;
        }
      }

      const assetLive = assets.find((a) => a.symbol === pos.symbol);
      const markPrice = assetLive ? assetLive.currentPrice : pos.markPrice;
      if (!markPrice || markPrice <= 0) return;

      let initialSl = initialSlMapRef.current.get(pos.id) || pos.initialStopLoss;
      if (!initialSl || initialSl <= 0) {
        const candidateSl =
          pos.stopLoss && pos.stopLoss > 0
            ? pos.stopLoss
            : roundAdaptivePrice(pos.side === 'LONG' ? pos.entryPrice * 0.985 : pos.entryPrice * 1.015);
        const isAlreadyAtBe =
          pos.side === 'LONG' ? candidateSl >= pos.entryPrice : candidateSl <= pos.entryPrice;
        initialSl = isAlreadyAtBe
          ? roundAdaptivePrice(pos.side === 'LONG' ? pos.entryPrice * 0.985 : pos.entryPrice * 1.015)
          : candidateSl;
        initialSlMapRef.current.set(pos.id, initialSl);
      }

      // 1. Take Profit hit check
      if (pos.takeProfit) {
        const isTpHit =
          pos.side === 'LONG' ? markPrice >= pos.takeProfit : markPrice <= pos.takeProfit;

        if (isTpHit) {
          closingPositionIdsRef.current.add(pos.id);
          tacticalAudio.playCashRegister();
          tacticalAudio.speakTacticalVoice(
            `¡Cachín! Take profit alcanzado en ${pos.symbol}. Ganancia positiva de más ${pos.pnl.toFixed(2)} dólares asegurada.`,
            { priority: 'high' }
          );
          TacticalNotificationService.notifyTakeProfit(pos.symbol, pos.pnl);
          onClosePosition(pos.id);

          const existing = tradeLogsRef.current.find(
            (t) => t.id === pos.id || (t.symbol === pos.symbol && t.status === 'OPEN')
          );

          const closedTrade: SweepHunterTradeLog = existing
            ? {
                ...existing,
                status: 'CLOSED_TP',
                exitPrice: markPrice,
                pnl: Number(pos.pnl.toFixed(2)),
                roe: Number(pos.roe.toFixed(2)),
                closedAt: Date.now(),
              }
            : {
                id: pos.id,
                timestamp: pos.openedAt,
                closedAt: Date.now(),
                symbol: pos.symbol,
                side: pos.side,
                entryPrice: pos.entryPrice,
                exitPrice: markPrice,
                margin: pos.margin,
                leverage: pos.leverage,
                takeProfit: pos.takeProfit,
                stopLoss: pos.stopLoss || 0,
                status: 'CLOSED_TP',
                pnl: Number(pos.pnl.toFixed(2)),
                roe: Number(pos.roe.toFixed(2)),
                strategyUsed: 'Cerebro Único · Take Profit',
                reason: 'Objetivo TP alcanzado bajo supervisión del Escudo Verde Plus.',
                protocol: (pos.protocol || selectedProtocol) as ProtocolId,
                txHash: `0x${pos.id}`,
                source: 'AUTONOMOUS_AI',
              };

          recordTradeEvent(closedTrade);
          setShieldStatusMessage(`TP COBRADO en ${pos.symbol}: +$${pos.pnl.toFixed(2)} USDC asegurados.`);
          return;
        }
      }

      // 2. Stop Loss (or Trailing Profit Stop!) hit check
      if (pos.stopLoss) {
        const isSlHit =
          pos.side === 'LONG' ? markPrice <= pos.stopLoss : markPrice >= pos.stopLoss;

        if (isSlHit) {
          closingPositionIdsRef.current.add(pos.id);
          const isProfitExit = pos.pnl > 0;
          if (isProfitExit) {
            tacticalAudio.playCashRegister();
            tacticalAudio.speakTacticalVoice(
              `¡Cachín! Trailing stop verde ejecutado en ${pos.symbol}. Saliendo en positivo con más ${pos.pnl.toFixed(2)} dólares.`,
              { priority: 'high' }
            );
            TacticalNotificationService.notifyTakeProfit(pos.symbol, pos.pnl);
          } else {
            tacticalAudio.playKlaxon();
            tacticalAudio.speakTacticalVoice(`Stop loss ejecutado en ${pos.symbol}. Capital defendido.`);
            TacticalNotificationService.notifyStopLoss(pos.symbol, pos.pnl);
          }
          onClosePosition(pos.id);

          const existing = tradeLogsRef.current.find(
            (t) => t.id === pos.id || (t.symbol === pos.symbol && t.status === 'OPEN')
          );

          const closedTrade: SweepHunterTradeLog = existing
            ? {
                ...existing,
                status: isProfitExit ? 'CLOSED_TP' : 'CLOSED_SL',
                exitPrice: markPrice,
                pnl: Number(pos.pnl.toFixed(2)),
                roe: Number(pos.roe.toFixed(2)),
                closedAt: Date.now(),
              }
            : {
                id: pos.id,
                timestamp: pos.openedAt,
                closedAt: Date.now(),
                symbol: pos.symbol,
                side: pos.side,
                entryPrice: pos.entryPrice,
                exitPrice: markPrice,
                margin: pos.margin,
                leverage: pos.leverage,
                takeProfit: pos.takeProfit || 0,
                stopLoss: pos.stopLoss,
                status: isProfitExit ? 'CLOSED_TP' : 'CLOSED_SL',
                pnl: Number(pos.pnl.toFixed(2)),
                roe: Number(pos.roe.toFixed(2)),
                strategyUsed: isProfitExit
                  ? 'Cerebro Único · Trailing Verde Asegurado'
                  : 'Cerebro Único · Stop Defensivo',
                reason: isProfitExit
                  ? 'Trailing stop del Escudo Verde Plus cerró la operación en ganancia neta.'
                  : 'Stop loss ejecutado; patrón registrado para calibración anti-pérdida.',
                protocol: (pos.protocol || selectedProtocol) as ProtocolId,
                txHash: `0x${pos.id}`,
                source: 'AUTONOMOUS_AI',
              };

          recordTradeEvent(closedTrade);
          return;
        }
      }

      // 3. Evaluate Escudo Verde Plus (+1.0R BE -> +0.15%, +1.5R Trailing 0.8R, partials >= $30 strictly)
      const notionalUsd = Math.min(pos.margin * pos.leverage, pos.size * markPrice);
      const escudo = evaluateEscudoVerdePlus({
        side: pos.side,
        entryPrice: pos.entryPrice,
        initialSl,
        markPrice,
        currentSl: pos.stopLoss || 0,
        notionalUsd,
        partialTaken: Boolean(pos.partialTaken) || partialLockedIdsRef.current.has(pos.id),
      });

      if (
        escudo.takePartial50 &&
        notionalUsd >= ARES_RISK_CONFIG.minNotionalForPartials &&
        !partialLockedIdsRef.current.has(pos.id)
      ) {
        partialLockedIdsRef.current.add(pos.id);
        onClosePosition(pos.id, true);
        tacticalAudio.playCashRegister();
        tacticalAudio.speakTacticalVoice(
          `¡Cachín! Escudo Verde Plus cobró 50 por ciento en ${pos.symbol}. Resto protegido.`,
          { priority: 'high' }
        );
        TacticalNotificationService.notifyEscudoVerde(pos.symbol, escudo.reason);
        setShieldStatusMessage(`ESCUDO VERDE PLUS (${pos.symbol}): ${escudo.reason}`);
        return; // Wait next tick with updated 50% size before touching SL
      }

      if (escudo.moveSlTo !== null) {
        onUpdateStopLoss(pos.id, escudo.moveSlTo);
        if (escudo.stage === 'BREAK_EVEN' && !feeBreakEvenIdsRef.current.has(pos.id)) {
          feeBreakEvenIdsRef.current.add(pos.id);
          tacticalAudio.playVictory();
          tacticalAudio.speakTacticalVoice(
            `Seguro Break Even en 1R activado en ${pos.symbol}. Comisiones L1 cubiertas.`
          );
          TacticalNotificationService.notifyEscudoVerde(pos.symbol, escudo.reason);
        }
        setShieldStatusMessage(`ESCUDO VERDE PLUS (${pos.symbol}): ${escudo.reason}`);
      }
    });
  }, [
    assets,
    isLivePriceSynced,
    positions,
    onClosePosition,
    onSetBreakEven,
    onUpdateStopLoss,
    recordTradeEvent,
    selectedProtocol,
    walletState.address,
    walletState.hyperliquidState?.positions,
  ]);

  // "SEGURO BREAK-EVEN & ESCUDO VERDE ON-CHAIN": Automatically protect ALL live Hyperliquid positions synced from L1
  useEffect(() => {
    if (!isLivePriceSynced) return;
    const agentPk = walletState.agentWallet?.privateKey;
    const hlPositions = walletState.hyperliquidState?.positions || [];
    const openOrders = walletState.hyperliquidState?.openOrders || [];

    // Detect if a previously tracked HL L1 position closed with positive PnL -> play cash register sound
    const nextOpenMap = new Map<string, { coin: string; unrealizedPnl: number }>();
    hlPositions.forEach((item: any) => {
      const p = item?.position;
      const coin = String(p?.coin || '').toUpperCase();
      const szi = parseFloat(p?.szi || '0');
      if (coin && Number.isFinite(szi) && Math.abs(szi) > 0) {
        const key = `${coin}:${szi > 0 ? 'LONG' : 'SHORT'}`;
        nextOpenMap.set(key, {
          coin,
          unrealizedPnl: parseFloat(p?.unrealizedPnl || '0') || 0,
        });
      }
    });

    prevHlOpenMapRef.current.forEach((prevVal, key) => {
      if (!nextOpenMap.has(key)) {
        const recentFills = walletState.hyperliquidState?.recentFills || [];
        const latestCoinFill = recentFills.find(
          (f: any) =>
            String(f?.coin || '').toUpperCase() === prevVal.coin &&
            Math.abs(parseFloat(f?.closedPnl || '0')) > 0
        );
        const closedPnl = latestCoinFill
          ? parseFloat(latestCoinFill.closedPnl || '0') - parseFloat(latestCoinFill.fee || '0')
          : prevVal.unrealizedPnl;
        if (closedPnl > 0) {
          tacticalAudio.playCashRegister();
          tacticalAudio.speakTacticalVoice(
            `¡Cachín! Posición positiva cerrada en ${prevVal.coin} con más ${closedPnl.toFixed(2)} dólares.`,
            { priority: 'high' }
          );
          TacticalNotificationService.notifyTakeProfit(`${prevVal.coin}-PERP`, closedPnl);
        }
      }
    });
    prevHlOpenMapRef.current = nextOpenMap;

    if (!agentPk || !hlPositions.length) return;

    hlPositions.forEach((item: any) => {
      const p = item?.position;
      if (!p) return;
      const coin = String(p.coin || '').toUpperCase();
      const szi = parseFloat(p.szi || '0');
      const entryPx = parseFloat(p.entryPx || '0');
      if (!coin || !Number.isFinite(szi) || Math.abs(szi) <= 0 || !Number.isFinite(entryPx) || entryPx <= 0) {
        return;
      }

      const posSide: OrderSide = szi > 0 ? 'LONG' : 'SHORT';
      const posKey = `${coin}:${posSide}:${roundAdaptivePrice(entryPx)}`;
      const assetLive = assets.find((a) => a.symbol === `${coin}-PERP`);
      const markPrice = assetLive && assetLive.currentPrice > 0 ? assetLive.currentPrice : entryPx;

      const existingOrders = openOrders.filter(
        (ord: any) => String(ord?.coin || '').toUpperCase() === coin && ord?.reduceOnly
      );

      // Find current protective SL order on-chain
      let currentOnChainSl = 0;
      existingOrders.forEach((ord: any) => {
        const trigPx = parseFloat(ord?.triggerPx || ord?.limitPx || '0');
        if (!trigPx) return;
        const isSlSide = posSide === 'LONG' ? trigPx < markPrice : trigPx > markPrice;
        if (isSlSide) {
          if (currentOnChainSl === 0) {
            currentOnChainSl = trigPx;
          } else {
            currentOnChainSl =
              posSide === 'LONG'
                ? Math.max(currentOnChainSl, trigPx)
                : Math.min(currentOnChainSl, trigPx);
          }
        }
      });

      let initialSl = hlInitialSlMapRef.current.get(posKey);
      if (!initialSl) {
        const isCurrentLossSl =
          currentOnChainSl > 0 &&
          (posSide === 'LONG' ? currentOnChainSl < entryPx : currentOnChainSl > entryPx);
        initialSl = isCurrentLossSl
          ? currentOnChainSl
          : roundAdaptivePrice(posSide === 'LONG' ? entryPx * 0.985 : entryPx * 1.015);
        hlInitialSlMapRef.current.set(posKey, initialSl);
      }

      const lastSentSl = hlLastSlSentRef.current.get(posKey) || currentOnChainSl || 0;
      const notionalUsd = Math.abs(szi) * markPrice;
      const escudo = evaluateEscudoVerdePlus({
        side: posSide,
        entryPrice: entryPx,
        initialSl,
        markPrice,
        currentSl: lastSentSl,
        notionalUsd,
        partialTaken: hlPartialLockedRef.current.has(posKey),
      });

      if (hlActionInFlightRef.current.has(coin)) return;

      // Partial 50% strictly if notionalUsd >= $30; NEVER fire partial + SL update on the same tick
      if (
        escudo.takePartial50 &&
        notionalUsd >= ARES_RISK_CONFIG.minNotionalForPartials &&
        !hlPartialLockedRef.current.has(posKey)
      ) {
        hlPartialLockedRef.current.add(posKey);
        hlActionInFlightRef.current.add(coin);
        HyperliquidExchangeService.placeOrder({
          symbol: `${coin}-PERP`,
          side: posSide === 'LONG' ? 'SHORT' : 'LONG',
          marginUsdc: 0,
          leverage: 1,
          marginMode: ARES_RISK_CONFIG.marginMode,
          price: markPrice,
          reduceOnly: true,
          exactCoinSize: Math.abs(szi) * 0.5,
          userAddress: walletState.address || undefined,
          agentPrivateKey: agentPk,
        })
          .then((res) => {
            if (!res.alreadyClosedOnChain) {
              tacticalAudio.playCashRegister();
              tacticalAudio.speakTacticalVoice(`Escudo Plus cobró 50 por ciento on-chain en ${coin}.`);
            }
            setShieldStatusMessage(`ESCUDO VERDE PLUS ON-CHAIN (${coin}): ${escudo.reason}`);
          })
          .catch(() => {
            hlPartialLockedRef.current.delete(posKey);
          })
          .finally(() => {
            hlActionInFlightRef.current.delete(coin);
          });
        return;
      }

      if (escudo.moveSlTo === null) return;
      const newSl = escudo.moveSlTo;

      const alreadyBetterOnChain =
        currentOnChainSl > 0 &&
        (posSide === 'LONG' ? currentOnChainSl >= newSl * 0.9999 : currentOnChainSl <= newSl * 1.0001);
      if (alreadyBetterOnChain) {
        hlLastSlSentRef.current.set(posKey, currentOnChainSl);
        return;
      }

      const staleSlOids = existingOrders
        .filter((ord: any) => {
          const trigPx = parseFloat(ord?.triggerPx || ord?.limitPx || '0');
          if (!trigPx) return false;
          return posSide === 'LONG' ? trigPx < newSl : trigPx > newSl;
        })
        .map((ord: any) => Number(ord.oid))
        .filter((oid: number) => Number.isFinite(oid) && oid > 0);

      hlLastSlSentRef.current.set(posKey, newSl);
      hlActionInFlightRef.current.add(coin);
      HyperliquidExchangeService.placeStopLossTrigger({
        coin,
        positionSide: posSide,
        coinSize: Math.abs(szi),
        stopPrice: newSl,
        userAddress: walletState.address || undefined,
        agentPrivateKey: agentPk,
        cancelOrderOids: staleSlOids,
      })
        .then((res) => {
          if (res.ok && escudo.stage === 'BREAK_EVEN') {
            tacticalAudio.playVictory();
            tacticalAudio.speakTacticalVoice(
              `Seguro Break Even +0.15% on-chain activado en ${coin}.`
            );
          }
          setShieldStatusMessage(res.message);
        })
        .catch(() => {
          hlLastSlSentRef.current.delete(posKey);
        })
        .finally(() => {
          hlActionInFlightRef.current.delete(coin);
        });
    });
  }, [assets, isLivePriceSynced, walletState.address, walletState.agentWallet?.privateKey, walletState.hyperliquidState]);

  // Execute a unified brain strike cleanly onto the REAL exchange (zero simulation)
  const executeUnifiedStrike = useCallback(
    async (
      verdict: UnifiedBrainVerdict,
      allowGeminiCheck = false,
      targetAssetOverride?: CryptoAsset,
      bookOverride?: { bestBid?: number; bestAsk?: number }
    ) => {
      const targetAsset = targetAssetOverride || activeAsset;
      const targetCoin = targetAsset.symbol.replace('-PERP', '').toUpperCase();
      if (!isLivePriceSynced) return false;
      if (!verdict.authorized || verdict.action === 'HOLD') return false;
      if (clientLockCoinsRef.current.has(targetCoin)) return false;

      // Enforce Directional Oracle + DATA_STALE + 5-10s TTL + Volatility Regime + Anti-Top
      if (!verdict.allowLong && !verdict.allowShort) return false;
      if (verdict.action === 'LONG' && !verdict.allowLong) return false;
      if (verdict.action === 'SHORT' && !verdict.allowShort) return false;
      if (verdict.signalExpiresAt && Date.now() > verdict.signalExpiresAt) {
        setAutonomousStatus('BLOCKED_SAFETY');
        setLastDecision({
          id: `ttl_${Date.now()}`,
          timestamp: Date.now(),
          action: 'HOLD',
          authorized: false,
          confidence: verdict.unifiedScore,
          strategy: `Cerebro Único · Caducidad TTL (${targetAsset.symbol})`,
          reasoning: `EXPIRED_TTL: La señal superó la ventana operativa de ${(verdict.signalTtlMs / 1000).toFixed(0)}s (5-10s). Entrada tardía descartada.`,
          oracleStatus: `BTC 1H ${oracleData.trend1h.variationPct}%`,
          sweepSignal: verdict.sweepSignal.type,
          riskEvaluation: `Anti-Top ${verdict.antiTop.rangePositionPct}% · Régimen ${verdict.volatilityRegime.regime}`,
          threatLevel: 'MEDIO',
          source: 'DETERMINISTIC_ENGINE',
        });
        return false;
      }

      // Enforce maxConcurrentPositions limit across local + live Hyperliquid positions
      const openCoinSet = new Set<string>();
      positionsRef.current.forEach((p) => openCoinSet.add(p.symbol.replace('-PERP', '').toUpperCase()));
      (hlPositionsRef.current || []).forEach((item: any) => {
        const c = String(item?.position?.coin || '').toUpperCase();
        if (c && Math.abs(parseFloat(item?.position?.szi || '0')) > 0) openCoinSet.add(c);
      });
      if (openCoinSet.has(targetCoin)) {
        return false;
      }
      if (openCoinSet.size >= ARES_RISK_CONFIG.maxConcurrentPositions) {
        setAutonomousStatus('MANAGING_POSITIONS');
        return false;
      }

      // Respect SKIP_MIN_NOTIONAL without fake fills
      if (!verdict.sizing.allowed || verdict.recommendedMarginUsdc <= 0) {
        setAutonomousStatus('BLOCKED_SAFETY');
        setLastDecision({
          id: `min_ntl_${Date.now()}`,
          timestamp: Date.now(),
          action: 'HOLD',
          authorized: false,
          confidence: verdict.unifiedScore,
          strategy: `Cerebro Único · ${targetAsset.symbol}`,
          reasoning: verdict.sizing.reason || `SKIP_MIN_NOTIONAL (< $${ARES_RISK_CONFIG.minNotionalUsd})`,
          oracleStatus: `BTC 1H ${oracleData.trend1h.variationPct}%`,
          sweepSignal: verdict.sweepSignal.type,
          riskEvaluation: `Balance $${numericUsdcBalance.toFixed(2)} USDC · 5x ISOLATED`,
          threatLevel: 'BAJO',
          source: 'DETERMINISTIC_ENGINE',
        });
        return false;
      }

      // Require real connected wallet & Agent private key
      if (!walletState.address || !walletState.agentWallet?.privateKey) {
        setAutonomousStatus('BLOCKED_SAFETY');
        setLastDecision({
          id: `auth_${Date.now()}`,
          timestamp: Date.now(),
          action: 'HOLD',
          authorized: false,
          confidence: verdict.unifiedScore,
          strategy: 'Cerebro Único · Enlace Agent L1 Requerido',
          reasoning: `Señal ${verdict.action} en ${targetAsset.symbol} lista (${verdict.unifiedScore}%), pero no hay Agent Wallet autorizada para firmar órdenes reales en ${selectedProtocol}. Abre la Bóveda Web3 -> AGENT WALLET L1.`,
          oracleStatus: `BTC 1H ${oracleData.trend1h.color}`,
          sweepSignal: verdict.sweepSignal.type,
          riskEvaluation: 'Sin firma Agent Wallet',
          threatLevel: 'MEDIO',
          source: 'DETERMINISTIC_ENGINE',
        });
        return false;
      }

      let finalLeverage = Math.min(ARES_RISK_CONFIG.maxLeverage, verdict.recommendedLeverage);
      let finalReasoning = verdict.unifiedReasoning;
      let finalConfidence = verdict.unifiedScore;
      let finalVoice = verdict.voiceBrief;

      const useGeminiVeto = Boolean(allowGeminiCheck && geminiVetoEnabled);
      if (useGeminiVeto) {
        try {
          const pillarSummary = verdict.pillarVotes
            .map((v) => `${v.pillar}: ${v.vote} (${v.summary})`)
            .join(' | ');

          const evalRes = await fetch('/api/ai/sweep-autonomous-eval', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              symbol: targetAsset.symbol,
              price: targetAsset.currentPrice,
              sweepType: verdict.sweepSignal.type,
              wickRatio: verdict.sweepSignal.wickRatio,
              volumeMultiplier: verdict.sweepSignal.volumeMultiplier,
              falseBreakoutStatus: verdict.falseBreakout.status,
              isTrap: verdict.fakeSweep.isTrap,
              oracleVerdict: oracleData.verdict.type,
              btc1hChangePct: oracleData.trend1h.variationPct,
              isDataStale: oracleData.dataStatus === 'DATA_STALE',
              hasConfirmedSslSweep: verdict.sweepSignal.type === 'SSL_SWEEP_BULLISH',
              hasConfirmedBslSweep: verdict.sweepSignal.type === 'BSL_SWEEP_BEARISH',
              rsi15m: oracleData.rsi15m.value,
              atr1h: oracleData.atr1h.value,
              cvdDelta,
              orderbookImbalance,
              protocol: selectedProtocol,
              unifiedAction: verdict.action,
              unifiedScore: verdict.unifiedScore,
              alignedPillarsCount: verdict.alignedPillarsCount,
              expectedValueR: verdict.expectedValueR,
              pillarSummary,
            }),
          });

          if (evalRes.ok) {
            const evalData = await safeReadJson(evalRes, 'Evaluación Gemini');
            if (!evalData.authorized || (evalData.action !== 'LONG' && evalData.action !== 'SHORT')) {
              await recordDecisionEvent({
                id: Math.random().toString(36).substring(2, 9),
                timestamp: Date.now(),
                action: 'HOLD',
                authorized: false,
                confidence: evalData.confidence || verdict.unifiedScore,
                strategy: 'Cerebro Único ARES-X (Veto Gemini)',
                reasoning: evalData.tacticalReasoning || verdict.unifiedReasoning,
                oracleStatus: `BTC 1H ${oracleData.trend1h.color}`,
                sweepSignal: verdict.sweepSignal.type,
                riskEvaluation: `EV +${verdict.expectedValueR}R | Consenso ${verdict.alignedPillarsCount}/5`,
                threatLevel: evalData.threatLevel || 'BAJO',
                source: 'GEMINI_AI',
              });
              return false;
            }
            finalLeverage = Math.min(
              ARES_RISK_CONFIG.maxLeverage,
              evalData.recommendedLeverage || verdict.recommendedLeverage,
              learningProfile.adaptiveLeverageCap,
              targetAsset.maxLeverage
            );
            finalReasoning = evalData.tacticalReasoning || verdict.unifiedReasoning;
            finalConfidence = evalData.confidence || verdict.unifiedScore;
            finalVoice = evalData.voiceRadio || verdict.voiceBrief;
          }
        } catch {
          // Deterministic unified consensus remains active if Gemini API is unavailable
        }
      }

      const side: OrderSide = verdict.action;
      const tradeId = `trd_${Math.random().toString(36).substring(2, 10)}`;
      const deterministicCloid = buildDeterministicCloid(
        `${targetAsset.symbol}:${side}:${verdict.signalIssuedAt}:${verdict.sweepSignal.type}`
      );

      clientLockCoinsRef.current.add(targetCoin);
      setAutonomousStatus('EXECUTING');
      lastExecutionTimeRef.current = Date.now();

      try {
        const dispatchResult = await ProtocolEnginesService.dispatchOrder(selectedProtocol, {
          symbol: targetAsset.symbol,
          side,
          margin: verdict.recommendedMarginUsdc,
          leverage: finalLeverage,
          marginMode: ARES_RISK_CONFIG.marginMode,
          price: targetAsset.currentPrice,
          takeProfit: verdict.takeProfit2,
          stopLoss: verdict.stopLoss,
          walletAddress: walletState.address,
          agentWalletAddress: walletState.agentWallet.address,
          agentPrivateKey: walletState.agentWallet.privateKey,
          postOnly: ARES_RISK_CONFIG.makerPostOnly,
          cloid: deterministicCloid,
          signalExpiresAt: verdict.signalExpiresAt,
          bestBid:
            bookOverride?.bestBid ??
            (targetAsset.symbol === activeAsset.symbol ? bestBid : undefined),
          bestAsk:
            bookOverride?.bestAsk ??
            (targetAsset.symbol === activeAsset.symbol ? bestAsk : undefined),
        });

        const fillPrice = dispatchResult.filledAvgPx || targetAsset.currentPrice;
        const usedCloid = (dispatchResult.cloid || deterministicCloid).toLowerCase();

        onExecuteOrder({
          id: tradeId,
          symbol: targetAsset.symbol,
          side,
          margin: verdict.recommendedMarginUsdc,
          leverage: finalLeverage,
          marginMode: ARES_RISK_CONFIG.marginMode,
          takeProfit: verdict.takeProfit2,
          stopLoss: verdict.stopLoss,
          initialStopLoss: verdict.stopLoss,
          protocol: selectedProtocol,
          txHash: dispatchResult.txHash,
          cloid: usedCloid,
          entryPriceOverride: fillPrice,
          source: 'AUTONOMOUS_AI',
        });

        TacticalNotificationService.notifyOrderExecution(
          targetAsset.symbol,
          side,
          finalLeverage,
          fillPrice
        );

        const execBadge = `${dispatchResult.executionMode || 'POST_ONLY_MAKER'} · cloid ${usedCloid.slice(0, 12)}`;
        const newTradeLog: SweepHunterTradeLog = {
          id: tradeId,
          timestamp: Date.now(),
          symbol: targetAsset.symbol,
          side,
          entryPrice: fillPrice,
          margin: verdict.recommendedMarginUsdc,
          leverage: finalLeverage,
          takeProfit: verdict.takeProfit2,
          stopLoss: verdict.stopLoss,
          status: 'OPEN',
          strategyUsed: `Cerebro Único (${verdict.alignedPillarsCount}/5 · +${verdict.expectedValueR}R · Maker Alo)`,
          reason: `${finalReasoning} | [${execBadge}] ${dispatchResult.protocolResponse}`,
          protocol: selectedProtocol,
          txHash: dispatchResult.txHash,
          cloid: usedCloid,
          oid: dispatchResult.oid,
          isBotSession: true,
          source: 'AUTONOMOUS_AI',
          sweepType:
            verdict.sweepSignal.type !== 'NONE'
              ? verdict.sweepSignal.type
              : `UNIFIED_${side}`,
          wickRatio: verdict.sweepSignal.wickRatio,
          volumeMultiplier: verdict.sweepSignal.volumeMultiplier,
          falseBreakoutStatus: verdict.falseBreakout.status,
          rsi15m: oracleData.rsi15m.value,
          atr1h: oracleData.atr1h.value,
          orderbookImbalance,
          cvdDelta,
        };

        await recordTradeEvent(newTradeLog);

        const decision: SweepHunterDecision = {
          id: tradeId,
          timestamp: Date.now(),
          action: side,
          authorized: true,
          confidence: finalConfidence,
          strategy: newTradeLog.strategyUsed,
          reasoning: `${finalReasoning} (${dispatchResult.txHash})`,
          oracleStatus: `BTC 1H ${oracleData.trend1h.color} (${oracleData.trend1h.variationPct >= 0 ? '+' : ''}${oracleData.trend1h.variationPct}%)`,
          sweepSignal: verdict.sweepSignal.type,
          riskEvaluation: `Margen $${verdict.recommendedMarginUsdc} USDC | ${finalLeverage}x ISOLATED | Nocional $${verdict.sizing.notionalUsd}`,
          threatLevel: 'MEDIO',
          source: useGeminiVeto ? 'GEMINI_AI' : 'DETERMINISTIC_ENGINE',
        };

        await recordDecisionEvent(decision);

        tacticalAudio.playStrikeLaunch(side);
        if (finalVoice) {
          tacticalAudio.speakTacticalVoice(finalVoice);
        }
        return true;
      } catch (execErr: any) {
        tacticalAudio.playKlaxon();
        setAutonomousStatus('BLOCKED_SAFETY');
        setLastDecision({
          id: `err_${Date.now()}`,
          timestamp: Date.now(),
          action: 'HOLD',
          authorized: false,
          confidence: verdict.unifiedScore,
          strategy: `Cerebro Único · Rechazo Real de Exchange (${targetAsset.symbol})`,
          reasoning: execErr?.message || 'Exchange rechazó la ejecución de la orden.',
          oracleStatus: `BTC 1H ${oracleData.trend1h.color}`,
          sweepSignal: verdict.sweepSignal.type,
          riskEvaluation: 'Orden no ejecutada en L1',
          threatLevel: 'ALTO',
          source: 'DETERMINISTIC_ENGINE',
        });
        return false;
      } finally {
        clientLockCoinsRef.current.delete(targetCoin);
      }
    },
    [
      activeAsset,
      bestAsk,
      bestBid,
      cvdDelta,
      geminiVetoEnabled,
      isLivePriceSynced,
      learningProfile.adaptiveLeverageCap,
      numericUsdcBalance,
      onExecuteOrder,
      oracleData,
      orderbookImbalance,
      recordDecisionEvent,
      recordTradeEvent,
      selectedProtocol,
      walletState.address,
      walletState.agentWallet,
    ]
  );

  // Refs keeping the continuous autonomous loop isolated from 1s market tick interval resets
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  const activeAssetRef = useRef(activeAsset);
  activeAssetRef.current = activeAsset;
  const positionsRef = useRef(positions);
  positionsRef.current = positions;
  const hlPositionsRef = useRef(walletState.hyperliquidState?.positions || []);
  hlPositionsRef.current = walletState.hyperliquidState?.positions || [];
  const oracleDataRef = useRef(oracleData);
  oracleDataRef.current = oracleData;
  const unifiedVerdictRef = useRef(unifiedVerdict);
  unifiedVerdictRef.current = unifiedVerdict;
  const executeUnifiedStrikeRef = useRef(executeUnifiedStrike);
  executeUnifiedStrikeRef.current = executeUnifiedStrike;
  const isLivePriceSyncedRef = useRef(isLivePriceSynced);
  isLivePriceSyncedRef.current = isLivePriceSynced;
  const learningProfileRef = useRef(learningProfile);
  learningProfileRef.current = learningProfile;
  const numericBalanceRef = useRef(numericUsdcBalance);
  numericBalanceRef.current = numericUsdcBalance;
  const cvdDeltaRef = useRef(cvdDelta);
  cvdDeltaRef.current = cvdDelta;
  const imbalanceRef = useRef(orderbookImbalance);
  imbalanceRef.current = orderbookImbalance;
  const btcCandles15mRef = useRef(btcCandles15m);
  btcCandles15mRef.current = btcCandles15m;
  const btcPriceRef = useRef(btcPrice || oracleData.price);
  btcPriceRef.current = btcPrice || oracleData.price;
  const cloudTelemetryRef = useRef(cloudTelemetry);
  cloudTelemetryRef.current = cloudTelemetry;
  const signalTtlMsRef = useRef(signalTtlMs);
  signalTtlMsRef.current = signalTtlMs;

  const hlOpenOrdersRef = useRef(walletState.hyperliquidState?.openOrders || []);
  hlOpenOrdersRef.current = walletState.hyperliquidState?.openOrders || [];

  // Main Continuous Hands-Free GLOBAL MULTI-MARKET Autonomous Evaluation Loop (ALL HL perpetuals, $0 Gemini API)
  useEffect(() => {
    if (!isAiAutonomyEnabled) {
      // OFF only halts new autonomous entries; open positions remain protected and NEVER closed
      setAutonomousStatus('OFF');
      return;
    }

    const fetchFreshL2ForCoin = async (coin: string) => {
      const nowTs = Date.now();
      const cached = globalL2CacheRef.current.get(coin);
      if (cached && nowTs - cached.fetchedAt < 10_000) return cached;
      try {
        const res = await fetch('/api/protocols/hyperliquid/info', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'l2Book', coin }),
        });
        if (!res.ok) return cached || null;
        const raw = await safeReadJson(res, `L2 ${coin}`);
        const hlBids = Array.isArray(raw?.levels?.[0]) ? raw.levels[0] : [];
        const hlAsks = Array.isArray(raw?.levels?.[1]) ? raw.levels[1] : [];
        const bestBid = parseFloat(hlBids[0]?.px || '0') || 0;
        const bestAsk = parseFloat(hlAsks[0]?.px || '0') || 0;
        let bidQty = 0;
        let bidDepthUsd = 0;
        for (const b of hlBids.slice(0, 5)) {
          const px = parseFloat(b?.px || '0') || 0;
          const sz = parseFloat(b?.sz || '0') || 0;
          bidQty += sz;
          bidDepthUsd += px * sz;
        }
        let askQty = 0;
        let askDepthUsd = 0;
        for (const a of hlAsks.slice(0, 5)) {
          const px = parseFloat(a?.px || '0') || 0;
          const sz = parseFloat(a?.sz || '0') || 0;
          askQty += sz;
          askDepthUsd += px * sz;
        }
        const imbalance = Math.round(((bidQty - askQty) / (bidQty + askQty || 1)) * 100);
        const entry = {
          bestBid,
          bestAsk,
          bidDepthUsd,
          askDepthUsd,
          imbalance,
          fetchedAt: Date.now(),
        };
        globalL2CacheRef.current.set(coin, entry);
        return entry;
      } catch {
        return cached || null;
      }
    };

    const evaluateCycle = async () => {
      const currentAsset = activeAssetRef.current;
      const currentOracle = oracleDataRef.current;
      const currentVerdict = unifiedVerdictRef.current;
      const openOrdersLive = hlOpenOrdersRef.current || [];

      const openCoinSet = new Set<string>();
      positionsRef.current.forEach((p) => openCoinSet.add(p.symbol.replace('-PERP', '').toUpperCase()));
      (hlPositionsRef.current || []).forEach((item: any) => {
        const c = String(item?.position?.coin || '').toUpperCase();
        if (c && Math.abs(parseFloat(item?.position?.szi || '0')) > 0) openCoinSet.add(c);
      });

      const hasOpenOrRestingOnCoin = (coin: string) => {
        const cUp = coin.replace('-PERP', '').toUpperCase();
        if (openCoinSet.has(cUp)) return true;
        return openOrdersLive.some(
          (ord: any) => String(ord?.coin || '').toUpperCase() === cUp && !Boolean(ord?.reduceOnly)
        );
      };

      if (!isLivePriceSyncedRef.current || currentOracle.dataStatus === 'DATA_STALE') {
        setAutonomousStatus('BLOCKED_ORACLE_RED');
        setLastDecision({
          id: 'sync_wait',
          timestamp: Date.now(),
          action: 'HOLD',
          authorized: false,
          confidence: 0,
          strategy: 'Cerebro Único · Candado DATA_STALE',
          reasoning: 'Feed L1 degradado o en sincronización (DATA_STALE). Nuevas entradas congeladas.',
          oracleStatus: 'DATA_STALE · CONGELADO',
          sweepSignal: 'SYNC_PENDING',
          riskEvaluation: 'Feed live requerido antes de disparar',
          threatLevel: 'ALTO',
          blockedReason: 'DATA_STALE',
          source: 'DETERMINISTIC_ENGINE',
        });
        return;
      }

      if (!currentOracle.gate.allowLong && !currentOracle.gate.allowShort) {
        setAutonomousStatus('BLOCKED_ORACLE_RED');
        setLastDecision({
          id: Math.random().toString(36).substring(2, 9),
          timestamp: Date.now(),
          action: 'HOLD',
          authorized: false,
          confidence: 0,
          strategy: 'Cerebro Único · Protección L1',
          reasoning: currentOracle.gate.reason,
          oracleStatus: 'BLOQUEO TOTAL',
          sweepSignal: currentVerdict.sweepSignal.type,
          riskEvaluation: 'Entradas congeladas',
          threatLevel: 'CRÍTICO',
          blockedReason: currentOracle.gate.reason,
          source: 'DETERMINISTIC_ENGINE',
        });
        TacticalNotificationService.notifyOracleBlocked(currentOracle.trend1h.variationPct);
        return;
      }

      setAutonomousStatus(openCoinSet.size > 0 ? 'MANAGING_POSITIONS' : 'MONITORING');

      const now = Date.now();
      // Global Multi-Market Scanner: runs every 4s over ALL liquid perpetuals on HL Mainnet ($0 API)
      if (now - lastMultiScanTimeRef.current >= 4000) {
        lastMultiScanTimeRef.current = now;

        const eligibleAssets = assetsRef.current.filter((a) => {
          if (a.currentPrice <= 0) return false;
          const coin = a.symbol.replace('-PERP', '').toUpperCase();
          const isWhitelist = (ARES_RISK_CONFIG.whitelist as readonly string[]).includes(coin);
          return (
            isWhitelist ||
            (a.volume24h >= ARES_RISK_CONFIG.minDayVolumeUsd &&
              a.openInterest >= ARES_RISK_CONFIG.minOpenInterestUsd)
          );
        });

        // Hydrate up to `scannerBatchSize` (8) assets per cycle that don't yet have recent 15m candles
        const toHydrate = eligibleAssets
          .filter((a) => {
            const coin = a.symbol.replace('-PERP', '').toUpperCase();
            if (a.symbol === currentAsset.symbol) return false;
            const cloudC = cloudTelemetryRef.current?.candles15mByCoin?.[coin];
            if (Array.isArray(cloudC) && cloudC.length >= 22) return false;
            const cached = globalCandleCacheRef.current.get(coin);
            return !cached || now - cached.fetchedAt > 45_000;
          })
          .sort((a, b) => b.volume24h - a.volume24h)
          .slice(0, ARES_RISK_CONFIG.scannerBatchSize);

        if (toHydrate.length > 0) {
          await Promise.allSettled(
            toHydrate.map(async (assetObj) => {
              const coin = assetObj.symbol.replace('-PERP', '').toUpperCase();
              const res = await fetch('/api/protocols/hyperliquid/info', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  type: 'candleSnapshot',
                  req: { coin, interval: '15m', startTime: now - 1000 * 60 * 60 * 9 },
                }),
              });
              if (!res.ok) return;
              const raw = await safeReadJson(res, `Scan ${coin} 15m`);
              if (Array.isArray(raw) && raw.length >= 22) {
                globalCandleCacheRef.current.set(coin, {
                  fetchedAt: Date.now(),
                  candles: raw.map((c: any) => ({
                    time: c.t,
                    open: parseFloat(c.o),
                    high: parseFloat(c.h),
                    low: parseFloat(c.l),
                    close: parseFloat(c.c),
                    volume: parseFloat(c.v),
                  })),
                });
              }
            })
          );
        }

        // Build ranked global opportunities across Cloud Radar + Client hydrated assets
        const byCoin = new Map<string, GlobalMarketCandidate>();
        const cloudRadarArr = cloudTelemetryRef.current?.globalRadar || [];
        for (const cr of cloudRadarArr) {
          const isOpen = hasOpenOrRestingOnCoin(cr.coin);
          const isLocked = clientLockCoinsRef.current.has(cr.coin) || cr.status === 'LOCKED';
          const status: GlobalCandidateStatus = !cr.liquidityPassed
            ? 'ILIQUIDO'
            : isLocked
            ? 'LOCKED'
            : isOpen
            ? 'EN_POSICION'
            : cr.authorized
            ? 'DISPARANDO'
            : 'ESPERA';
          byCoin.set(cr.coin, { ...cr, status });
        }

        const lp = learningProfileRef.current;
        for (let idx = 0; idx < eligibleAssets.length; idx++) {
          const assetObj = eligibleAssets[idx];
          const coin = assetObj.symbol.replace('-PERP', '').toUpperCase();
          const c15 =
            cloudTelemetryRef.current?.candles15mByCoin?.[coin] ||
            globalCandleCacheRef.current.get(coin)?.candles;
          if (!Array.isArray(c15) || c15.length < 22) continue;

          const cachedBook = globalL2CacheRef.current.get(coin);
          const liq = evaluateLiquidityAndSpreadGuard({
            coin,
            dayNtlVlm: assetObj.volume24h,
            openInterestUsd: assetObj.openInterest,
            bestBid: cachedBook?.bestBid,
            bestAsk: cachedBook?.bestAsk,
            bidDepthUsd: cachedBook?.bidDepthUsd,
            askDepthUsd: cachedBook?.askDepthUsd,
          });

          const localEval = evaluateGlobalFiveEngineSignal({
            coin,
            price: assetObj.currentPrice,
            candles15m: c15,
            btcCandles15m: btcCandles15mRef.current,
            btcPrice: btcPriceRef.current,
            btc1hChangePct: currentOracle.trend1h.variationPct,
            dataStale: !isLivePriceSyncedRef.current || (currentOracle.dataStatus as string) === 'DATA_STALE',
            orderbookImbalance: cachedBook?.imbalance || (assetObj.symbol === currentAsset.symbol ? imbalanceRef.current : 0),
            reinforcedPatterns: lp.reinforcedPatterns,
            penalizedPatterns: lp.penalizedPatterns,
          });

          const isOpen = hasOpenOrRestingOnCoin(coin);
          const isLocked = clientLockCoinsRef.current.has(coin);
          const existing = byCoin.get(coin);
          const authorized = localEval.authorized && liq.passed;
          const status: GlobalCandidateStatus = !liq.passed
            ? 'ILIQUIDO'
            : isLocked
            ? 'LOCKED'
            : isOpen
            ? 'EN_POSICION'
            : authorized
            ? 'DISPARANDO'
            : 'ESPERA';

          byCoin.set(coin, {
            coin,
            symbol: assetObj.symbol,
            assetIndex: existing?.assetIndex ?? idx,
            price: roundAdaptivePrice(assetObj.currentPrice),
            change24hPct: assetObj.change24h,
            dayNtlVlm: assetObj.volume24h,
            openInterestUsd: assetObj.openInterest,
            maxLeverage: assetObj.maxLeverage,
            action: localEval.action,
            authorized,
            unifiedScore: localEval.unifiedScore,
            alignedPillarsCount: localEval.alignedPillarsCount,
            sweepType: localEval.sweepType,
            sweepQualityScore: localEval.sweepQualityScore,
            spreadPct: existing?.spreadPct && existing.spreadPct > 0 ? existing.spreadPct : liq.spreadPct,
            l2DepthUsd: existing?.l2DepthUsd && existing.l2DepthUsd > 0 ? existing.l2DepthUsd : liq.l2DepthUsd,
            liquidityPassed: existing ? existing.liquidityPassed && liq.passed : liq.passed,
            liquidityReason: liq.reason,
            status,
            reason: !liq.passed ? liq.reason : localEval.reason,
            updatedAt: now,
            ttlRemainingMs: existing?.ttlRemainingMs ?? signalTtlMsRef.current,
          });
        }

        const ranked = Array.from(byCoin.values()).sort((a, b) => {
          const prio = (s: GlobalCandidateStatus) =>
            s === 'DISPARANDO' ? 5 : s === 'EN_POSICION' ? 4 : s === 'ESPERA' ? 3 : s === 'LOCKED' ? 2 : 1;
          const pDiff = prio(b.status) - prio(a.status);
          if (pDiff !== 0) return pDiff;
          if (b.unifiedScore !== a.unifiedScore) return b.unifiedScore - a.unifiedScore;
          if (b.sweepQualityScore !== a.sweepQualityScore) return b.sweepQualityScore - a.sweepQualityScore;
          if (a.spreadPct !== b.spreadPct) return a.spreadPct - b.spreadPct;
          return b.dayNtlVlm - a.dayNtlVlm;
        });
        setClientRadar(ranked.slice(0, 25));

        // Autonomous Execution: pick #1 ranked DISPARANDO winner across ENTIRE exchange (decoupled from active chart!)
        if (
          now - lastExecutionTimeRef.current >= 20_000 &&
          openCoinSet.size < ARES_RISK_CONFIG.maxConcurrentPositions &&
          !isExecutingRef.current
        ) {
          const winners = ranked.filter((c) => c.status === 'DISPARANDO' && c.authorized);
          for (const winCand of winners.slice(0, 3)) {
            if (hasOpenOrRestingOnCoin(winCand.coin) || clientLockCoinsRef.current.has(winCand.coin)) {
              continue;
            }
            const winAsset = assetsRef.current.find((a) => a.symbol === winCand.symbol);
            if (!winAsset || winAsset.currentPrice <= 0) continue;

            // Fresh L2 verification & spread guard BEFORE signing/firing
            const liveL2 = await fetchFreshL2ForCoin(winCand.coin);
            const liqCheck = evaluateLiquidityAndSpreadGuard({
              coin: winCand.coin,
              dayNtlVlm: winAsset.volume24h,
              openInterestUsd: winAsset.openInterest,
              bestBid: liveL2?.bestBid,
              bestAsk: liveL2?.bestAsk,
              bidDepthUsd: liveL2?.bidDepthUsd,
              askDepthUsd: liveL2?.askDepthUsd,
              orderNotionalUsd: Math.max(
                ARES_RISK_CONFIG.minNotionalUsd,
                numericBalanceRef.current * ARES_RISK_CONFIG.maxMarginSharePct * ARES_RISK_CONFIG.maxLeverage
              ),
            });
            if (!liveL2 || !liqCheck.passed) {
              continue;
            }

            let symCandles =
              cloudTelemetryRef.current?.candles15mByCoin?.[winCand.coin] ||
              globalCandleCacheRef.current.get(winCand.coin)?.candles ||
              [];
            if ((!Array.isArray(symCandles) || symCandles.length < 22) && winAsset.symbol === currentAsset.symbol) {
              symCandles = candles;
            }
            if (!Array.isArray(symCandles) || symCandles.length < 22) continue;

            const symTrigger = cloudTelemetryRef.current?.triggersByCoin?.[winCand.coin];
            const symIssuedAt =
              symTrigger && symTrigger.leaderSweepType !== 'NONE'
                ? symTrigger.issuedAt
                : Date.now();

            const symVerdict = UnifiedBrainEngine.synthesize({
              symbol: winAsset.symbol,
              price: winAsset.currentPrice,
              candles: symCandles,
              cvdDelta: winAsset.symbol === currentAsset.symbol ? cvdDeltaRef.current : 0,
              orderbookImbalance: liveL2.imbalance,
              oracleData: currentOracle,
              usdcBalance: numericBalanceRef.current,
              maxAssetLeverage: Math.min(ARES_RISK_CONFIG.maxLeverage, winAsset.maxLeverage),
              learningProfile: lp,
              btcCandles: btcCandles15mRef.current,
              btcPrice: btcPriceRef.current,
              signalIssuedAt: symIssuedAt,
              signalTtlMs: signalTtlMsRef.current,
              now: Date.now(),
            });

            if (symVerdict.authorized && symVerdict.action !== 'HOLD') {
              isExecutingRef.current = true;
              setAutonomousStatus('EVALUATING');
              try {
                const executed = await executeUnifiedStrikeRef.current(
                  symVerdict,
                  geminiVetoEnabled,
                  winAsset,
                  { bestBid: liveL2.bestBid, bestAsk: liveL2.bestAsk }
                );
                if (executed) return;
              } finally {
                isExecutingRef.current = false;
              }
            }
          }
        }

        const topSummary = ranked[0];
        setLastDecision({
          id: `glob_${Math.floor(now / 4000)}`,
          timestamp: Date.now(),
          action: 'HOLD',
          authorized: false,
          confidence: topSummary ? topSummary.unifiedScore : currentVerdict.unifiedScore,
          strategy: `Cerebro Único Global (${eligibleAssets.length} Perps HL · $0 API)`,
          reasoning: topSummary
            ? `Top Global: ${topSummary.symbol} (${topSummary.unifiedScore}% · ${topSummary.sweepType} · ${topSummary.reason})`
            : currentVerdict.unifiedReasoning,
          oracleStatus: `BTC 1H ${currentOracle.trend1h.variationPct >= 0 ? '+' : ''}${currentOracle.trend1h.variationPct}%`,
          sweepSignal: topSummary?.sweepType || currentVerdict.sweepSignal.type,
          riskEvaluation: `Slots ${openCoinSet.size}/${ARES_RISK_CONFIG.maxConcurrentPositions} · Máx ${ARES_RISK_CONFIG.maxLeverage}x ISOLATED`,
          threatLevel: currentVerdict.fakeSweep.isTrap ? 'ALTO' : 'BAJO',
          source: 'DETERMINISTIC_ENGINE',
        });
      }
    };

    evaluateCycle();
    const cycleInterval = setInterval(evaluateCycle, 2000);
    return () => clearInterval(cycleInterval);
  }, [candles, geminiVetoEnabled, isAiAutonomyEnabled]);

  // Arm / Disarm 24/7 Cloud Execution Engine (persistent WebSocket execution in backend RAM)
  const armCloudAutonomy = useCallback(
    async (customTtlMs?: number): Promise<{ ok: boolean; message: string }> => {
      if (!walletState.address || !walletState.agentWallet?.privateKey) {
        return {
          ok: false,
          message: 'Conecta tu wallet y autoriza la Agent Wallet L1 antes de armar el motor 24/7 en la nube.',
        };
      }
      const effectiveTtl = clampSignalTtlMs(customTtlMs ?? signalTtlMs);
      try {
        const res = await fetch('/api/cloud/arm', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userAddress: walletState.address,
            agentPrivateKey: walletState.agentWallet.privateKey,
            ttlMs: effectiveTtl,
            makerPostOnly: ARES_RISK_CONFIG.makerPostOnly,
            targetCoins: ['*'],
          }),
        });
        const data = await safeReadJson(res, 'Armar Motor Cloud 24/7');
        if (!res.ok || !data?.ok) {
          return { ok: false, message: data?.error || 'No se pudo armar el motor 24/7.' };
        }
        tacticalAudio.playVictory();
        return {
          ok: true,
          message: `Motor 24/7 armado en MODO GLOBAL (TODOS los perpetuos HL · TTL ${(effectiveTtl / 1000).toFixed(0)}s · Post-Only Alo).`,
        };
      } catch (err: any) {
        return { ok: false, message: err?.message || 'Error armando motor 24/7.' };
      }
    },
    [signalTtlMs, walletState.address, walletState.agentWallet?.privateKey]
  );

  const disarmCloudAutonomy = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    try {
      const res = await fetch('/api/cloud/disarm', { method: 'POST' });
      const data = await safeReadJson(res, 'Desarmar Motor Cloud 24/7');
      if (!res.ok) {
        return { ok: false, message: data?.error || 'No se pudo desarmar el motor 24/7.' };
      }
      tacticalAudio.playClick();
      return {
        ok: true,
        message: 'Motor 24/7 desarmado. Posiciones abiertas permanecen protegidas.',
      };
    } catch (err: any) {
      return { ok: false, message: err?.message || 'Error desarmando motor 24/7.' };
    }
  }, []);

  // Merged live Global Radar (prefers client-merged radar when autonomy active, otherwise Cloud WS Global Radar)
  const globalRadarTop = useMemo<GlobalMarketCandidate[]>(() => {
    const cloudList = cloudTelemetry?.globalRadar || [];
    const base = clientRadar.length > 0 ? clientRadar : cloudList;
    const openCoins = new Set<string>();
    positions.forEach((p) => openCoins.add(p.symbol.replace('-PERP', '').toUpperCase()));
    (walletState.hyperliquidState?.positions || []).forEach((item: any) => {
      const c = String(item?.position?.coin || '').toUpperCase();
      if (c && Math.abs(parseFloat(item?.position?.szi || '0')) > 0) openCoins.add(c);
    });
    return base.slice(0, 20).map((cand) => {
      const isOpen = openCoins.has(cand.coin);
      const isLocked = clientLockCoinsRef.current.has(cand.coin) || cand.status === 'LOCKED';
      const status: GlobalCandidateStatus = !cand.liquidityPassed
        ? 'ILIQUIDO'
        : isLocked
        ? 'LOCKED'
        : isOpen
        ? 'EN_POSICION'
        : cand.authorized
        ? 'DISPARANDO'
        : 'ESPERA';
      return { ...cand, status };
    });
  }, [clientRadar, cloudTelemetry?.globalRadar, positions, walletState.hyperliquidState?.positions]);

  const globalUniverseStats = useMemo<GlobalUniverseStats>(() => {
    const cloudStats = cloudTelemetry?.universeStats;
    const openCoins = new Set<string>();
    positions.forEach((p) => openCoins.add(p.symbol.replace('-PERP', '').toUpperCase()));
    (walletState.hyperliquidState?.positions || []).forEach((item: any) => {
      const c = String(item?.position?.coin || '').toUpperCase();
      if (c && Math.abs(parseFloat(item?.position?.szi || '0')) > 0) openCoins.add(c);
    });
    return {
      totalPerpsCount: cloudStats?.totalPerpsCount || assets.length,
      delistedFilteredCount: cloudStats?.delistedFilteredCount || 0,
      eligibleCount: cloudStats?.eligibleCount || assets.length,
      hydratedCount: Math.max(cloudStats?.hydratedCount || 0, globalRadarTop.length),
      maxConcurrentPositions: ARES_RISK_CONFIG.maxConcurrentPositions,
      openPositionsCount: Math.max(cloudStats?.openPositionsCount || 0, openCoins.size),
      lastGlobalScanAt: cloudStats?.lastGlobalScanAt || Date.now(),
    };
  }, [assets.length, cloudTelemetry?.universeStats, globalRadarTop.length, positions, walletState.hyperliquidState?.positions]);

  // Deprecated simulation helper stub preserved safely without fake execution
  const triggerManualTacticalSweep = useCallback((_forcedSide: OrderSide) => {}, []);

  // Compute bot-only session metrics strictly from ENGINE_START + ARES-X bot CLOIDs
  // (never drags pre-existing manual Hyperliquid fills/positions into Bot Session PnL)
  const botSessionTrades = tradeLogs.filter(
    (t) =>
      (t.isBotSession === true || (t.source === 'AUTONOMOUS_AI' && Boolean(t.cloid))) &&
      (t.closedAt || t.timestamp) >= (sessionStats?.sessionStartedAt || 0)
  );
  const botClosedSessionTrades = botSessionTrades.filter((t) => t.status !== 'OPEN');
  const botWinningSessionTrades = botClosedSessionTrades.filter((t) => (t.pnl || 0) > 0);
  const totalAutonomousPnl =
    sessionStats && sessionStats.closedTradesCount > 0
      ? sessionStats.netPnlUsd
      : Number(botClosedSessionTrades.reduce((acc, t) => acc + (t.pnl || 0), 0).toFixed(2));
  const winRatePct =
    sessionStats && sessionStats.closedTradesCount > 0
      ? sessionStats.winRatePct
      : botClosedSessionTrades.length
      ? Math.round((botWinningSessionTrades.length / botClosedSessionTrades.length) * 100)
      : 0;

  return {
    isAiAutonomyEnabled,
    toggleAiAutonomy,
    geminiVetoEnabled,
    toggleGeminiVeto,
    autonomousStatus,
    unifiedVerdict,
    shieldStatusMessage,
    tradeLogs,
    lastDecision,
    decisionHistory,
    learningProfile,
    sessionStats,
    totalAutonomousPnl,
    winRatePct,
    signalTtlMs,
    setSignalTtlMs,
    armCloudAutonomy,
    disarmCloudAutonomy,
    globalRadarTop,
    globalUniverseStats,
    triggerManualTacticalSweep,
    executeUnifiedStrike,
    recordTradeEvent,
    resetLearnedMemory,
    resetBotSession,
  };
}
