import { ARES_RISK_CONFIG, type TradeMemoryRecord, updateMemoryStats } from '../config/aresRiskConfig';
import type {
  AdaptiveLearningProfile,
  BotSessionStats,
  StrategyLearningStat,
  SweepHunterTradeLog,
} from '../types/sweepHunter';

export const CLIENT_ENGINE_STARTED_AT = Date.now();

export function normalizeCloidClient(cloid?: string | null): string | undefined {
  if (!cloid || typeof cloid !== 'string') return undefined;
  const trimmed = cloid.trim().toLowerCase();
  return /^0x[0-9a-f]{32}$/.test(trimmed) ? trimmed : undefined;
}

export function extractOidFromTxHashClient(txHash?: string | null): number | undefined {
  if (!txHash || typeof txHash !== 'string') return undefined;
  const match = txHash.match(/hl-oid-(\d+)/i);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

function buildGroupStats(
  closedTrades: SweepHunterTradeLog[],
  keyExtractor: (t: SweepHunterTradeLog) => string
): StrategyLearningStat[] {
  const map = new Map<string, SweepHunterTradeLog[]>();
  for (const t of closedTrades) {
    const k = keyExtractor(t);
    const list = map.get(k) || [];
    list.push(t);
    map.set(k, list);
  }

  const stats: StrategyLearningStat[] = [];
  for (const [key, list] of map.entries()) {
    const trades = list.length;
    const wins = list.filter((t) => (t.pnl || 0) > 0).length;
    const losses = list.filter((t) => (t.pnl || 0) < 0).length;
    const winRate = trades > 0 ? Math.round((wins / trades) * 100) : 0;
    const totalPnl = Number(list.reduce((acc, t) => acc + (t.pnl || 0), 0).toFixed(2));
    const avgPnl = trades > 0 ? Number((totalPnl / trades).toFixed(2)) : 0;

    let verdict: 'REFORZADA' | 'NEUTRAL' | 'PENALIZADA' = 'NEUTRAL';
    let weightMultiplier = 1.0;

    if (trades >= 2 && (winRate < 40 || totalPnl < -20)) {
      verdict = 'PENALIZADA';
      weightMultiplier = Number(Math.max(0.35, 0.7 - losses * 0.1).toFixed(2));
    } else if (trades >= 2 && winRate >= 60 && totalPnl > 0) {
      verdict = 'REFORZADA';
      weightMultiplier = Number(Math.min(1.5, 1.1 + wins * 0.08).toFixed(2));
    }

    stats.push({
      key,
      trades,
      wins,
      losses,
      winRate,
      totalPnl,
      avgPnl,
      weightMultiplier,
      verdict,
    });
  }

  return stats.sort((a, b) => b.totalPnl - a.totalPnl);
}

export function collectBotRegistriesClient(
  tradeHistory: SweepHunterTradeLog[],
  existingCloids: string[] = [],
  existingOids: number[] = []
): { botCloids: string[]; botOids: number[] } {
  const cloidSet = new Set(
    existingCloids.map((c) => c.toLowerCase()).filter((c) => /^0x[0-9a-f]{32}$/.test(c))
  );
  const oidSet = new Set(existingOids.filter((o) => Number.isFinite(o) && o > 0));

  for (const t of tradeHistory) {
    if (t.source === 'AUTONOMOUS_AI' || t.isBotSession) {
      const nc = normalizeCloidClient(t.cloid);
      if (nc) cloidSet.add(nc);
      const oid = t.oid || extractOidFromTxHashClient(t.txHash);
      if (oid) oidSet.add(oid);
    }
  }

  return {
    botCloids: Array.from(cloidSet).slice(-300),
    botOids: Array.from(oidSet).slice(-300),
  };
}

function isBotTradeForSession(
  t: SweepHunterTradeLog,
  sessionStartedAt: number,
  botCloidSet: Set<string>,
  botOidSet: Set<number>
): boolean {
  const effectiveTs = Number(t.closedAt || t.timestamp || 0);
  if (effectiveTs < sessionStartedAt) return false;
  if (t.isBotSession === true) return true;
  if (t.source !== 'AUTONOMOUS_AI') return false;
  const normCloid = normalizeCloidClient(t.cloid);
  if (normCloid && botCloidSet.has(normCloid)) return true;
  const oid = t.oid || extractOidFromTxHashClient(t.txHash);
  if (oid && botOidSet.has(oid)) return true;
  return Boolean(normCloid);
}

export function computeBotSessionStatsClient(
  tradeHistory: SweepHunterTradeLog[],
  sessionStartedAt: number,
  botCloids: string[],
  botOids: number[]
): BotSessionStats {
  const effectiveSessionStart = Math.max(CLIENT_ENGINE_STARTED_AT, sessionStartedAt || CLIENT_ENGINE_STARTED_AT);
  const botCloidSet = new Set(botCloids.map((c) => c.toLowerCase()));
  const botOidSet = new Set(botOids.filter((o) => Number.isFinite(o) && o > 0));

  const sessionTrades = tradeHistory.filter((t) =>
    isBotTradeForSession(t, effectiveSessionStart, botCloidSet, botOidSet)
  );
  const openTrades = sessionTrades.filter((t) => t.status === 'OPEN');
  const closedTrades = sessionTrades.filter((t) => t.status !== 'OPEN' && typeof t.pnl === 'number');

  let wins = 0;
  let losses = 0;
  let grossWin = 0;
  let grossLoss = 0;
  let netPnl = 0;

  for (const t of closedTrades) {
    const p = Number(t.pnl || 0);
    netPnl += p;
    if (p > 0) {
      wins++;
      grossWin += p;
    } else if (p < 0) {
      losses++;
      grossLoss += Math.abs(p);
    }
  }

  const closedTradesCount = closedTrades.length;
  const winRatePct = closedTradesCount > 0 ? Math.round((wins / closedTradesCount) * 100) : 0;
  const profitFactor =
    closedTradesCount === 0
      ? 1.0
      : grossLoss > 0
      ? Number(Math.min(99, grossWin / grossLoss).toFixed(2))
      : grossWin > 0
      ? 9.99
      : 1.0;

  return {
    engineStartedAt: CLIENT_ENGINE_STARTED_AT,
    sessionStartedAt: effectiveSessionStart,
    closedTradesCount,
    openTradesCount: openTrades.length,
    wins,
    losses,
    winRatePct,
    netPnlUsd: Number(netPnl.toFixed(2)),
    profitFactor,
    botCloidsCount: botCloidSet.size,
  };
}

export function hydrateTradesFromHyperliquidFillsClient(
  existingHistory: SweepHunterTradeLog[],
  fills: any[],
  sessionMeta?: {
    sessionStartedAt?: number;
    botCloids?: string[];
    botOids?: number[];
  }
): { mergedHistory: SweepHunterTradeLog[]; addedCount: number } {
  if (!Array.isArray(fills) || fills.length === 0) {
    return { mergedHistory: existingHistory, addedCount: 0 };
  }

  const effectiveStart = Math.max(
    CLIENT_ENGINE_STARTED_AT,
    sessionMeta?.sessionStartedAt || CLIENT_ENGINE_STARTED_AT
  );
  const botCloidSet = new Set((sessionMeta?.botCloids || []).map((c) => c.toLowerCase()));
  const botOidSet = new Set((sessionMeta?.botOids || []).filter((o) => Number.isFinite(o) && o > 0));

  for (const t of existingHistory) {
    if (t.source === 'AUTONOMOUS_AI' || t.isBotSession) {
      const nc = normalizeCloidClient(t.cloid);
      if (nc) botCloidSet.add(nc);
      const oid = t.oid || extractOidFromTxHashClient(t.txHash);
      if (oid) botOidSet.add(oid);
    }
  }

  const existingIds = new Set(existingHistory.map((t) => t.id));
  const existingTxHashes = new Set(existingHistory.map((t) => t.txHash).filter(Boolean));
  const added: SweepHunterTradeLog[] = [];

  for (const fill of fills) {
    const closedPnlRaw = parseFloat(fill?.closedPnl || '0');
    const dir = String(fill?.dir || '');
    const isClosingFill =
      Math.abs(closedPnlRaw) > 0.0001 || dir.toLowerCase().includes('close');
    if (!isClosingFill) continue;

    const tid = String(fill?.tid || fill?.oid || fill?.time || '');
    if (!tid) continue;
    const fillId = `hl_fill_${tid}`;
    const fillHash = String(fill?.hash || fillId);
    if (existingIds.has(fillId) || existingTxHashes.has(fillHash)) continue;

    const coin = String(fill?.coin || 'BTC').toUpperCase();
    const px = parseFloat(fill?.px || '0') || 0;
    const sz = Math.abs(parseFloat(fill?.sz || '0')) || 0;
    const fee = parseFloat(fill?.fee || '0') || 0;
    const netPnl = Number((closedPnlRaw - fee).toFixed(2));
    const ts = Number(fill?.time || Date.now());
    const fillCloid = normalizeCloidClient(fill?.cloid);
    const fillOid = Number(fill?.oid || 0) || undefined;
    const matchesBot =
      ts >= effectiveStart &&
      Boolean((fillCloid && botCloidSet.has(fillCloid)) || (fillOid && botOidSet.has(fillOid)));

    const side: 'LONG' | 'SHORT' = dir.toLowerCase().includes('short')
      ? 'SHORT'
      : dir.toLowerCase().includes('long')
      ? 'LONG'
      : fill?.side === 'A'
      ? 'LONG'
      : 'SHORT';
    const notional = px * sz;
    const margin = Number(Math.max(1, notional / ARES_RISK_CONFIG.maxLeverage).toFixed(2));
    const roe = margin > 0 ? Number(((netPnl / margin) * 100).toFixed(2)) : 0;

    added.push({
      id: fillId,
      timestamp: ts,
      closedAt: ts,
      symbol: coin.endsWith('-PERP') ? coin : `${coin}-PERP`,
      side,
      entryPrice: px,
      exitPrice: px,
      margin,
      leverage: ARES_RISK_CONFIG.maxLeverage,
      takeProfit: px,
      stopLoss: px,
      status: netPnl > 0 ? 'CLOSED_TP' : 'CLOSED_SL',
      pnl: netPnl,
      roe,
      strategyUsed: matchesBot ? 'ARES-X Bot Fill L1 (CLOID)' : 'Hyperliquid L1 Fill Manual/Previo',
      reason: `Sincronizado desde Hyperliquid userFills (${dir || 'Close'} · Fee $${fee.toFixed(3)})`,
      protocol: 'HYPERLIQUID',
      txHash: fillHash,
      cloid: fillCloid,
      oid: fillOid,
      isBotSession: matchesBot,
      source: matchesBot ? 'AUTONOMOUS_AI' : 'MANUAL_OPERATOR',
      sweepType: matchesBot ? 'ARES_BOT_FILL' : 'HL_ONCHAIN_FILL',
    });

    existingIds.add(fillId);
    existingTxHashes.add(fillHash);
  }

  if (added.length === 0) {
    return { mergedHistory: existingHistory, addedCount: 0 };
  }

  const merged = [...added, ...existingHistory].sort(
    (a, b) => (b.closedAt || b.timestamp) - (a.closedAt || a.timestamp)
  );
  return { mergedHistory: merged.slice(0, 100), addedCount: added.length };
}

export function computeAdaptiveLearningProfileClient(
  tradeHistory: SweepHunterTradeLog[]
): AdaptiveLearningProfile {
  const closedTrades = tradeHistory.filter((t) => t.status !== 'OPEN' && typeof t.pnl === 'number');
  const sortedClosed = [...closedTrades].sort(
    (a, b) => (b.closedAt || b.timestamp) - (a.closedAt || a.timestamp)
  );

  const records: TradeMemoryRecord[] = sortedClosed.map((t) => ({
    id: t.id,
    symbol: t.symbol,
    side: t.side,
    netPnlUsd: Number(t.pnl || 0),
    closedAt: t.closedAt || t.timestamp,
    exitReason: t.status === 'CLOSED_TP' ? 'TP' : t.status === 'CLOSED_SL' ? 'SL' : 'MANUAL',
  }));

  const memStats = updateMemoryStats(records);
  const winRatePct = Math.round(memStats.winRatePct);
  const totalLearnedPnl = Number(memStats.totalPnlUsd.toFixed(2));
  const profitFactor =
    sortedClosed.length === 0 ? 1.0 : Number(Math.min(99, memStats.profitFactor).toFixed(2));
  const consecutiveLosses = memStats.lossStreak;

  const strategyStats = buildGroupStats(
    sortedClosed,
    (t) => t.sweepType || t.strategyUsed || 'GENERAL'
  ).slice(0, 25);
  const symbolSideStats = buildGroupStats(
    sortedClosed,
    (t) => `${t.symbol} ${t.side}`
  ).slice(0, 25);

  const penalizedPatterns = [
    ...strategyStats.filter((s) => s.verdict === 'PENALIZADA').map((s) => s.key),
    ...symbolSideStats.filter((s) => s.verdict === 'PENALIZADA').map((s) => s.key),
  ].slice(0, 25);

  const reinforcedPatterns = [
    ...strategyStats.filter((s) => s.verdict === 'REFORZADA').map((s) => s.key),
    ...symbolSideStats.filter((s) => s.verdict === 'REFORZADA').map((s) => s.key),
  ].slice(0, 25);

  let adaptiveMinWickRatio = 0.4;
  const losingWithWick = sortedClosed.filter(
    (t) => (t.pnl || 0) <= 0 && typeof t.wickRatio === 'number'
  );
  const winningWithWick = sortedClosed.filter(
    (t) => (t.pnl || 0) > 0 && typeof t.wickRatio === 'number'
  );

  if (losingWithWick.length > 0 && winningWithWick.length > 0) {
    const avgLossWick =
      losingWithWick.reduce((acc, t) => acc + (t.wickRatio || 0.4), 0) / losingWithWick.length;
    const avgWinWick =
      winningWithWick.reduce((acc, t) => acc + (t.wickRatio || 0.45), 0) / winningWithWick.length;
    if (avgWinWick > avgLossWick) {
      adaptiveMinWickRatio = Number(
        Math.min(0.58, Math.max(0.4, (avgLossWick + avgWinWick) / 2)).toFixed(2)
      );
    }
  }
  if (consecutiveLosses >= 2) {
    adaptiveMinWickRatio = Number(Math.min(0.58, adaptiveMinWickRatio + 0.05).toFixed(2));
  }

  let adaptiveMinConfidence = 60;
  if (consecutiveLosses > 0) {
    adaptiveMinConfidence = Math.min(80, 60 + consecutiveLosses * 5);
  }

  let adaptiveLeverageCap = ARES_RISK_CONFIG.maxLeverage;
  if (consecutiveLosses >= 3 || (sortedClosed.length >= 4 && winRatePct < 40)) {
    adaptiveLeverageCap = 3;
  } else if (consecutiveLosses >= 2) {
    adaptiveLeverageCap = 4;
  }

  const kellyScaleFactor =
    sortedClosed.length < ARES_RISK_CONFIG.minTradesForFullKelly
      ? ARES_RISK_CONFIG.kellyFractionInitial
      : Number(
          Math.min(
            1.0,
            Math.max(0.35, consecutiveLosses >= 2 ? 0.4 : memStats.kellyFactor)
          ).toFixed(2)
        );

  const learnedInsights: string[] = [];
  if (sortedClosed.length === 0) {
    learnedInsights.push(
      `Calibración base activa: 5x Isolated máx · Kelly 1/2 (${Math.round(kellyScaleFactor * 100)}%) · Memoria aislada por usuario en Firestore.`
    );
  } else {
    learnedInsights.push(
      `Memoria consolidada: ${sortedClosed.length} trades aprendidos | Win Rate ${winRatePct}% | Profit Factor ${profitFactor} | PnL $${totalLearnedPnl.toFixed(2)} USDC.`
    );
    if (sortedClosed.length < ARES_RISK_CONFIG.minTradesForFullKelly) {
      learnedInsights.push(
        `Kelly 1/2 (${Math.round(kellyScaleFactor * 100)}%) activo hasta completar ${ARES_RISK_CONFIG.minTradesForFullKelly} trades aprendidos.`
      );
    }
    if (reinforcedPatterns.length > 0) {
      learnedInsights.push(`Patrones REFORZADOS: ${reinforcedPatterns.slice(0, 3).join(', ')}.`);
    }
    if (penalizedPatterns.length > 0) {
      learnedInsights.push(`Patrones PENALIZADOS: ${penalizedPatterns.slice(0, 3).join(', ')}.`);
    }
  }

  return {
    totalTradesRecorded: tradeHistory.length,
    closedTradesCount: sortedClosed.length,
    wins: memStats.wins,
    losses: memStats.losses,
    winRatePct,
    totalLearnedPnl,
    profitFactor,
    consecutiveLosses,
    adaptiveMinWickRatio,
    adaptiveMinConfidence,
    adaptiveLeverageCap,
    kellyScaleFactor,
    strategyStats,
    symbolSideStats,
    penalizedPatterns,
    reinforcedPatterns,
    learnedInsights: learnedInsights.slice(0, 10),
    lastUpdatedAt: Date.now(),
  };
}
