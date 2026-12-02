import { OrderSide } from './trading';
import { ProtocolId } from './protocols';

export type AutonomousAiStatus =
  | 'OFF'
  | 'MONITORING'
  | 'EVALUATING'
  | 'EXECUTING'
  | 'MANAGING_POSITIONS'
  | 'BLOCKED_ORACLE_RED'
  | 'BLOCKED_SAFETY';

export interface SweepHunterTradeLog {
  id: string;
  timestamp: number;
  closedAt?: number;
  symbol: string;
  side: OrderSide;
  entryPrice: number;
  exitPrice?: number;
  margin: number;
  leverage: number;
  takeProfit: number;
  stopLoss: number;
  status: 'OPEN' | 'CLOSED_TP' | 'CLOSED_SL' | 'CLOSED_MANUAL';
  pnl?: number;
  roe?: number;
  strategyUsed: string;
  reason: string;
  protocol: ProtocolId;
  txHash: string;
  cloid?: string;
  oid?: number;
  isBotSession?: boolean;
  source?: 'AUTONOMOUS_AI' | 'MANUAL_OPERATOR';
  // Market snapshot captured at entry for adaptive learning
  sweepType?: string;
  wickRatio?: number;
  volumeMultiplier?: number;
  falseBreakoutStatus?: string;
  rsi15m?: number;
  atr1h?: number;
  orderbookImbalance?: number;
  cvdDelta?: number;
}

export interface BotSessionStats {
  engineStartedAt: number;
  sessionStartedAt: number;
  closedTradesCount: number;
  openTradesCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netPnlUsd: number;
  profitFactor: number;
  botCloidsCount: number;
}

export interface SweepHunterDecision {
  id: string;
  timestamp: number;
  action: 'LONG' | 'SHORT' | 'HOLD';
  authorized: boolean;
  confidence: number;
  strategy: string;
  reasoning: string;
  oracleStatus: string;
  sweepSignal: string;
  riskEvaluation: string;
  threatLevel: 'BAJO' | 'MEDIO' | 'ALTO' | 'CRÍTICO';
  blockedReason?: string;
  source: 'GEMINI_AI' | 'DETERMINISTIC_ENGINE';
}

export interface StrategyLearningStat {
  key: string;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  totalPnl: number;
  avgPnl: number;
  weightMultiplier: number;
  verdict: 'REFORZADA' | 'NEUTRAL' | 'PENALIZADA';
}

export interface AdaptiveLearningProfile {
  totalTradesRecorded: number;
  closedTradesCount: number;
  wins: number;
  losses: number;
  winRatePct: number;
  totalLearnedPnl: number;
  profitFactor: number;
  consecutiveLosses: number;
  adaptiveMinWickRatio: number;
  adaptiveMinConfidence: number;
  adaptiveLeverageCap: number;
  kellyScaleFactor: number;
  strategyStats: StrategyLearningStat[];
  symbolSideStats: StrategyLearningStat[];
  penalizedPatterns: string[];
  reinforcedPatterns: string[];
  learnedInsights: string[];
  lastUpdatedAt: number;
}

export interface SweepHunterTelemetry {
  hyperliquidConnected: boolean;
  hyperliquidPingMs: number;
  lastBookUpdate: number;
  oracleTrend1h: 'VERDE' | 'ROJA' | 'NEUTRAL';
  isOracleBlocked: boolean;
  sweepSignalType: string;
  hasInducementTrap: boolean;
  kellyMarginRecommended: number;
  activePositionsCount: number;
}
