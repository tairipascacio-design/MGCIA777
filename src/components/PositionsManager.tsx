import React, { useState } from 'react';
import { Position, CryptoAsset } from '../types/trading';
import { SweepHunterTradeLog, AdaptiveLearningProfile, BotSessionStats } from '../types/sweepHunter';
import {
  ShieldAlert,
  TrendingUp,
  TrendingDown,
  XCircle,
  History,
  Crosshair,
  Award,
  Activity,
  Link2,
  ListChecks,
} from 'lucide-react';
import { tacticalAudio } from '../utils/audio';
import confetti from 'canvas-confetti';

interface PositionsManagerProps {
  positions: Position[];
  assets?: CryptoAsset[];
  hyperliquidPositions?: any[];
  hyperliquidOpenOrders?: any[];
  hyperliquidFills?: any[];
  lastFeedUpdateAt?: number;
  wsConnected?: boolean;
  onClosePosition: (id: string, partial?: boolean) => void;
  onCloseHyperliquidPosition?: (coin: string, szi: number, markPrice: number) => Promise<void>;
  onCancelHyperliquidOrder?: (coin: string, oid: number) => Promise<void>;
  onActivateBreakEvenHyperliquid?: (coin: string, szi: number, entryPx: number) => Promise<void>;
  onSetBreakEven: (id: string) => void;
  closedPositionsCount: number;
  totalPnl: number;
  tradeLogs?: SweepHunterTradeLog[];
  learningProfile?: AdaptiveLearningProfile;
  sessionStats?: BotSessionStats;
}

export const PositionsManager: React.FC<PositionsManagerProps> = ({
  positions,
  assets = [],
  hyperliquidPositions = [],
  hyperliquidOpenOrders = [],
  hyperliquidFills = [],
  lastFeedUpdateAt,
  wsConnected = false,
  onClosePosition,
  onCloseHyperliquidPosition,
  onCancelHyperliquidOrder,
  onActivateBreakEvenHyperliquid,
  onSetBreakEven,
  closedPositionsCount,
  totalPnl,
  tradeLogs = [],
  learningProfile,
  sessionStats,
}) => {
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'HL_ORDERS' | 'SUMMARY'>('ACTIVE');
  const [closingHlCoin, setClosingHlCoin] = useState<string | null>(null);
  const [beHlCoin, setBeHlCoin] = useState<string | null>(null);
  const [cancelingOid, setCancelingOid] = useState<number | null>(null);
  const [hlCloseError, setHlCloseError] = useState<string | null>(null);

  const activeHlPositions = (hyperliquidPositions || []).filter((item: any) => {
    const szi = parseFloat(item?.position?.szi || '0');
    return Number.isFinite(szi) && Math.abs(szi) > 0;
  });

  const sortedHlFills = [...(hyperliquidFills || [])].sort(
    (a: any, b: any) => Number(b?.time || 0) - Number(a?.time || 0)
  );

  // Real Hyperliquid on-chain fills PnL & Fees (last 30 on-chain fills)
  const hlFillsClosedPnl = sortedHlFills.reduce(
    (acc, f: any) => acc + (parseFloat(f?.closedPnl || '0') || 0),
    0
  );
  const hlFillsFees = sortedHlFills.reduce(
    (acc, f: any) => acc + (parseFloat(f?.fee || '0') || 0),
    0
  );
  const hlFillsNetPnl = hlFillsClosedPnl - hlFillsFees;

  // Live Unrealized PnL across ALL Tactical + On-Chain Hyperliquid positions
  const tacticalUnrealizedPnl = positions.reduce((acc, pos) => {
    const liveAsset = assets.find((a) => a.symbol === pos.symbol);
    const liveMark = liveAsset ? liveAsset.currentPrice : pos.markPrice;
    const priceDiff = pos.side === 'LONG' ? liveMark - pos.entryPrice : pos.entryPrice - liveMark;
    return acc + (liveAsset ? priceDiff * pos.size : pos.pnl);
  }, 0);

  const hlOnChainUnrealizedPnl = activeHlPositions.reduce((acc, item: any) => {
    return acc + (parseFloat(item?.position?.unrealizedPnl || '0') || 0);
  }, 0);

  const liveUnrealizedPnl = tacticalUnrealizedPnl + hlOnChainUnrealizedPnl;
  const effectiveRealizedPnl = totalPnl !== 0 ? totalPnl : hlFillsNetPnl;
  const completeNetPnl = effectiveRealizedPnl + liveUnrealizedPnl;

  const tacticalMarginUsed = positions.reduce((acc, p) => acc + (p.margin || 0), 0);
  const hlMarginUsed = activeHlPositions.reduce(
    (acc, item: any) => acc + (parseFloat(item?.position?.marginUsed || '0') || 0),
    0
  );
  const totalMarginLocked = tacticalMarginUsed + hlMarginUsed;
  const liveTotalRoe = totalMarginLocked > 0 ? (liveUnrealizedPnl / totalMarginLocked) * 100 : 0;

  // Complete Realized Breakdown from tradeLogs / learningProfile + HL real fills
  const closedTrades = tradeLogs.filter((t) => t.status !== 'OPEN');
  const hlClosingFillsCount = sortedHlFills.filter(
    (f: any) => Math.abs(parseFloat(f?.closedPnl || '0')) > 0
  ).length;
  const closedCountReal = Math.max(
    closedPositionsCount,
    learningProfile?.closedTradesCount || 0,
    closedTrades.length,
    hlClosingFillsCount
  );
  const grossWins = closedTrades.filter((t) => (t.pnl || 0) > 0).reduce((acc, t) => acc + (t.pnl || 0), 0);
  const grossLosses = closedTrades.filter((t) => (t.pnl || 0) < 0).reduce((acc, t) => acc + Math.abs(t.pnl || 0), 0);
  const openWinCount = positions.filter((p) => p.pnl > 0).length;
  const winRate =
    learningProfile && learningProfile.closedTradesCount > 0
      ? learningProfile.winRatePct
      : closedTrades.length > 0
      ? Math.round((closedTrades.filter((t) => (t.pnl || 0) > 0).length / closedTrades.length) * 100)
      : hlClosingFillsCount > 0
      ? Math.round(
          (sortedHlFills.filter((f: any) => parseFloat(f?.closedPnl || '0') > 0).length /
            hlClosingFillsCount) *
            100
        )
      : positions.length
      ? Math.round((openWinCount / positions.length) * 100)
      : 0;
  const profitFactor =
    learningProfile && learningProfile.closedTradesCount > 0
      ? learningProfile.profitFactor
      : grossLosses > 0
      ? grossWins / grossLosses
      : grossWins > 0
      ? 9.99
      : 1.0;

  const totalOpenCount = positions.length + activeHlPositions.length;
  const syncTimeLabel = lastFeedUpdateAt
    ? new Date(lastFeedUpdateAt).toLocaleTimeString('es-ES', { hour12: false })
    : '--:--:--';

  const handleClose = (pos: Position, partial = false) => {
    if (pos.pnl > 0) {
      tacticalAudio.playCashRegister();
      confetti({
        particleCount: 50,
        spread: 60,
        origin: { y: 0.8 },
        colors: ['#10b981', '#06b6d4', '#f59e0b'],
      });
    } else {
      tacticalAudio.playClick();
    }
    onClosePosition(pos.id, partial);
  };

  return (
    <div className="flex flex-col h-full bg-[#060b12] border border-cyan-900/40 rounded tactical-box overflow-hidden">
      {/* Header Tabs & Real-Time Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-950/80 bg-[#08111c] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            onClick={() => setActiveTab('ACTIVE')}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono-military font-bold rounded transition-colors cursor-pointer ${
              activeTab === 'ACTIVE'
                ? 'bg-cyan-950 border border-cyan-500/60 text-cyan-300 shadow-[0_0_8px_rgba(6,182,212,0.3)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>POSICIONES ({totalOpenCount})</span>
          </button>

          <button
            onClick={() => setActiveTab('HL_ORDERS')}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono-military font-bold rounded transition-colors cursor-pointer ${
              activeTab === 'HL_ORDERS'
                ? 'bg-cyan-950 border border-cyan-500/60 text-cyan-300 shadow-[0_0_8px_rgba(6,182,212,0.3)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <ListChecks className="w-3.5 h-3.5" />
            <span>ÓRDENES & FILLS HL ({hyperliquidOpenOrders.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('SUMMARY')}
            className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono-military font-bold rounded transition-colors cursor-pointer ${
              activeTab === 'SUMMARY'
                ? 'bg-cyan-950 border border-cyan-500/60 text-cyan-300 shadow-[0_0_8px_rgba(6,182,212,0.3)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>PNL COMPLETO</span>
          </button>
        </div>

        {/* Live Sync Status + Complete PnL Stats */}
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono-military">
          <div className="hidden sm:flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/60 border border-emerald-500/30 text-[10px]">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
            <Activity className="w-3 h-3 text-emerald-400" />
            <span className="text-emerald-300 font-bold">
              {wsConnected ? 'WS EN VIVO' : 'SYNC 1.2s'}
            </span>
            <span className="text-slate-400">{syncTimeLabel}</span>
          </div>

          <div className="flex items-center gap-1.5 text-[10px]">
            <span className="text-slate-400">SESIÓN BOT:</span>
            <span
              className={`font-bold ${
                (sessionStats?.netPnlUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
              title="PnL exclusivo de CLOIDs del bot ARES-X desde ENGINE_START"
            >
              {(sessionStats?.netPnlUsd ?? 0) >= 0
                ? `+$${(sessionStats?.netPnlUsd ?? 0).toFixed(2)}`
                : `-$${Math.abs(sessionStats?.netPnlUsd ?? 0).toFixed(2)}`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 text-[10px]">
            <span className="text-slate-400">FLOTANTE:</span>
            <span className={`font-bold ${liveUnrealizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
              {liveUnrealizedPnl >= 0
                ? `+$${liveUnrealizedPnl.toFixed(2)}`
                : `-$${Math.abs(liveUnrealizedPnl).toFixed(2)}`}
            </span>
          </div>

          <div className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/70 border border-cyan-800/60">
            <span className="text-cyan-300 text-[10px] font-bold">GLOBAL HL:</span>
            <span
              className={`font-extrabold ${
                completeNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {completeNetPnl >= 0
                ? `+$${completeNetPnl.toFixed(2)}`
                : `-$${Math.abs(completeNetPnl).toFixed(2)}`}{' '}
              USDC
            </span>
          </div>
        </div>
      </div>

      {activeTab === 'ACTIVE' ? (
        <div className="flex-1 p-2 text-xs font-mono-military overflow-x-auto overflow-y-auto space-y-3">
          {/* On-Chain Hyperliquid Live Positions (when imported wallet has open perps on HL) */}
          {activeHlPositions.length > 0 && (
            <div className="border border-cyan-500/40 bg-cyan-950/15 rounded p-2">
              <div className="flex items-center justify-between mb-1.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold text-cyan-300 uppercase">
                  <Link2 className="w-3.5 h-3.5 text-cyan-400" />
                  <span>POSICIONES REALES ON-CHAIN EN HYPERLIQUID ({activeHlPositions.length})</span>
                </div>
                <span className="text-[10px] text-emerald-400 font-bold">SYNC CADA 4s + WS MARK</span>
              </div>

              {/* Mobile Cards for On-Chain Hyperliquid Positions */}
              <div className="md:hidden space-y-2">
                {activeHlPositions.map((item: any, idx: number) => {
                  const p = item.position || {};
                  const coin = p.coin || 'BTC';
                  const szi = parseFloat(p.szi || '0');
                  const side = szi >= 0 ? 'LONG' : 'SHORT';
                  const entryPx = parseFloat(p.entryPx || '0');
                  const liveAsset = assets.find((a) => a.symbol === `${coin}-PERP`);
                  const markPx = liveAsset ? liveAsset.currentPrice : entryPx;
                  const marginUsed = parseFloat(p.marginUsed || '0');
                  const levValue = p.leverage?.value || 1;
                  const rawUnrealized = parseFloat(p.unrealizedPnl || '0');
                  const roePct = parseFloat(p.returnOnEquity || '0') * 100;
                  const isWin = rawUnrealized >= 0;
                  const distPct = entryPx > 0
                    ? (((side === 'LONG' ? markPx - entryPx : entryPx - markPx) / entryPx) * 100)
                    : 0;

                  return (
                    <div key={`m-hl-${coin}-${idx}`} className="p-2.5 rounded bg-black/80 border border-cyan-800/60 space-y-2">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-1.5">
                          <span className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${side === 'LONG' ? 'bg-emerald-950 border border-emerald-500/50 text-emerald-400' : 'bg-rose-950 border border-rose-500/50 text-rose-400'}`}>
                            {side} {levValue}x
                          </span>
                          <span className="font-bold text-white">{coin}-PERP</span>
                          <span className="text-[9px] px-1 rounded bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 font-bold">ON-CHAIN</span>
                        </div>
                        <span className={`font-extrabold ${isWin ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isWin ? `+$${rawUnrealized.toFixed(2)}` : `-$${Math.abs(rawUnrealized).toFixed(2)}`} ({roePct >= 0 ? `+${roePct.toFixed(1)}%` : `${roePct.toFixed(1)}%`})
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-300">
                        <div>Ent: ${entryPx.toFixed(2)} · Margen: ${marginUsed.toFixed(2)}</div>
                        <div className="text-right text-cyan-400">Mark: ${markPx.toFixed(2)} ({distPct >= 0 ? '+' : ''}{distPct.toFixed(2)}%)</div>
                      </div>
                      <div className="flex items-center justify-between text-[10px] bg-emerald-950/30 border border-emerald-500/30 rounded px-2 py-1">
                        <span className="text-emerald-300 font-bold">🛡️ ESCUDO VERDE PLUS (+1.0R → BE +0.15%)</span>
                        {onActivateBreakEvenHyperliquid && (
                          <button
                            type="button"
                            disabled={beHlCoin === coin}
                            onClick={async () => {
                              setHlCloseError(null);
                              setBeHlCoin(coin);
                              try {
                                await onActivateBreakEvenHyperliquid(coin, szi, entryPx);
                              } catch (e: any) {
                                setHlCloseError(e?.message || `Error activando BE en ${coin}`);
                              } finally {
                                setBeHlCoin(null);
                              }
                            }}
                            className="px-2 py-0.5 rounded bg-emerald-900/70 hover:bg-emerald-800 border border-emerald-500/60 text-emerald-200 font-bold cursor-pointer disabled:opacity-50"
                          >
                            {beHlCoin === coin ? 'BLINDANDO...' : 'BE ON-CHAIN'}
                          </button>
                        )}
                      </div>
                      {onCloseHyperliquidPosition ? (
                        <button
                          type="button"
                          disabled={closingHlCoin === coin}
                          onClick={async () => {
                            setHlCloseError(null);
                            setClosingHlCoin(coin);
                            try {
                              await onCloseHyperliquidPosition(coin, szi, markPx);
                            } catch (e: any) {
                              setHlCloseError(e?.message || `Error cerrando ${coin} en Hyperliquid`);
                            } finally {
                              setClosingHlCoin(null);
                            }
                          }}
                          className="w-full py-1.5 rounded bg-rose-950/90 hover:bg-rose-900 border border-rose-500/70 text-rose-200 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{closingHlCoin === coin ? 'CERRANDO ON-CHAIN...' : `CERRAR ON-CHAIN (${coin})`}</span>
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {hlCloseError && (
                <div className="mb-2 p-2 rounded bg-rose-950/70 border border-rose-500/70 text-rose-200 text-[10px]">
                  {hlCloseError}
                </div>
              )}

              {/* Desktop Table for On-Chain Hyperliquid Positions */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[10px] text-slate-500 border-b border-cyan-900/50">
                      <th className="py-1 px-2">ACTIVO ON-CHAIN</th>
                      <th className="py-1 px-2">TAMAÑO / MARGEN</th>
                      <th className="py-1 px-2">ENTRADA / MARK LIVE</th>
                      <th className="py-1 px-2">LIQUIDACIÓN</th>
                      <th className="py-1 px-2">PNL REAL (ROE)</th>
                      <th className="py-1 px-2 text-right">CERRAR</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cyan-950/40">
                    {activeHlPositions.map((item: any, idx: number) => {
                      const p = item.position || {};
                      const coin = p.coin || 'BTC';
                      const szi = parseFloat(p.szi || '0');
                      const side = szi >= 0 ? 'LONG' : 'SHORT';
                      const entryPx = parseFloat(p.entryPx || '0');
                      const liveAsset = assets.find((a) => a.symbol === `${coin}-PERP`);
                      const markPx = liveAsset ? liveAsset.currentPrice : entryPx;
                      const marginUsed = parseFloat(p.marginUsed || '0');
                      const levValue = p.leverage?.value || 1;
                      const liqPx = parseFloat(p.liquidationPx || '0');
                      const rawUnrealized = parseFloat(p.unrealizedPnl || '0');
                      const roePct = parseFloat(p.returnOnEquity || '0') * 100;
                      const isWin = rawUnrealized >= 0;
                      const distPct = entryPx > 0
                        ? (((side === 'LONG' ? markPx - entryPx : entryPx - markPx) / entryPx) * 100)
                        : 0;

                      return (
                        <tr key={`${coin}-${idx}`} className="hover:bg-cyan-950/20">
                          <td className="py-2 px-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                                  side === 'LONG'
                                    ? 'bg-emerald-950 border border-emerald-500/50 text-emerald-400'
                                    : 'bg-rose-950 border border-rose-500/50 text-rose-400'
                                }`}
                              >
                                {side} {levValue}x
                              </span>
                              <span className="font-bold text-white">{coin}-PERP</span>
                              <span className="text-[9px] px-1 rounded bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 font-bold">
                                HL ON-CHAIN
                              </span>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-slate-300">
                            <span className="text-white font-semibold">{Math.abs(szi)} {coin}</span>
                            <span className="text-slate-400 block text-[10px]">
                              Margen: ${marginUsed.toFixed(2)} USDC
                            </span>
                          </td>
                          <td className="py-2 px-2">
                            <span className="text-slate-300">Ent: ${entryPx.toFixed(2)}</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-cyan-400 font-semibold text-[11px]">
                                Mark: ${markPx.toFixed(2)}
                              </span>
                              <span className={`text-[10px] font-bold ${distPct >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                ({distPct >= 0 ? '+' : ''}{distPct.toFixed(2)}%)
                              </span>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-amber-400 font-semibold">
                            {liqPx > 0 ? `$${liqPx.toFixed(2)}` : 'Cross/N/A'}
                          </td>
                          <td className="py-2 px-2">
                            <span className={`font-extrabold ${isWin ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {isWin ? `+$${rawUnrealized.toFixed(2)}` : `-$${Math.abs(rawUnrealized).toFixed(2)}`} USDC
                            </span>
                            <span className="block text-[10px] text-slate-400">
                              ROE: {roePct >= 0 ? `+${roePct.toFixed(2)}%` : `${roePct.toFixed(2)}%`}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {onActivateBreakEvenHyperliquid && (
                                <button
                                  type="button"
                                  disabled={beHlCoin === coin}
                                  onClick={async () => {
                                    setHlCloseError(null);
                                    setBeHlCoin(coin);
                                    try {
                                      await onActivateBreakEvenHyperliquid(coin, szi, entryPx);
                                    } catch (e: any) {
                                      setHlCloseError(e?.message || `Error activando BE en ${coin}`);
                                    } finally {
                                      setBeHlCoin(null);
                                    }
                                  }}
                                  className="px-2 py-1 rounded bg-emerald-950/90 hover:bg-emerald-900 border border-emerald-500/60 text-emerald-200 font-bold text-[10px] cursor-pointer disabled:opacity-50"
                                  title="Seguro Break-Even Auto Activo · Clic para forzar SL Break-Even on-chain ahora"
                                >
                                  {beHlCoin === coin ? 'BE...' : '🛡️ BE'}
                                </button>
                              )}
                              {onCloseHyperliquidPosition && (
                                <button
                                  type="button"
                                  disabled={closingHlCoin === coin}
                                  onClick={async () => {
                                    setHlCloseError(null);
                                    setClosingHlCoin(coin);
                                    try {
                                      await onCloseHyperliquidPosition(coin, szi, markPx);
                                    } catch (e: any) {
                                      setHlCloseError(e?.message || `Error cerrando ${coin} en Hyperliquid`);
                                    } finally {
                                      setClosingHlCoin(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-950/90 hover:bg-rose-900 border border-rose-500/70 text-rose-200 font-bold text-[10px] cursor-pointer disabled:opacity-50"
                                  title="Enviar orden reduceOnly de cierre real en Hyperliquid L1"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>{closingHlCoin === coin ? 'CERRANDO...' : 'CERRAR HL'}</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Tactical AI & Operator Active Positions */}
          {positions.length === 0 ? (
            activeHlPositions.length === 0 && (
              <div className="flex flex-col items-center justify-center h-48 text-slate-500 border border-dashed border-slate-800 rounded">
                <ShieldAlert className="w-8 h-8 text-slate-700 mb-1" />
                <p className="font-semibold text-slate-400">NO HAY POSICIONES ACTIVAS EN COMBATE</p>
                <p className="text-[11px] text-slate-500">
                  Enciende la IA Autónoma o ejecuta una orden LONG / SHORT en el panel de ataque.
                </p>
              </div>
            )
          ) : (
            <>
              {/* Mobile Responsive Position Cards (always shows CERRAR without horizontal scroll) */}
              <div className="md:hidden space-y-2">
                {positions.map((pos) => {
                  const liveAsset = assets.find((a) => a.symbol === pos.symbol);
                  const liveMark = liveAsset ? liveAsset.currentPrice : pos.markPrice;
                  const priceDiff =
                    pos.side === 'LONG' ? liveMark - pos.entryPrice : pos.entryPrice - liveMark;
                  const livePnl = liveAsset ? Number((priceDiff * pos.size).toFixed(2)) : pos.pnl;
                  const liveRoe = liveAsset && pos.margin > 0 ? Number(((livePnl / pos.margin) * 100).toFixed(2)) : pos.roe;
                  const distPct = pos.entryPrice > 0 ? (priceDiff / pos.entryPrice) * 100 : 0;
                  const isWinning = livePnl >= 0;
                  const liqDanger =
                    pos.side === 'LONG'
                      ? liveMark <= pos.liquidationPrice * 1.05
                      : liveMark >= pos.liquidationPrice * 0.95;

                  return (
                    <div
                      key={`m-${pos.id}`}
                      className={`p-3 rounded bg-black/80 border space-y-2 ${
                        liqDanger ? 'border-rose-500 bg-rose-950/20' : 'border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                              pos.side === 'LONG'
                                ? 'bg-emerald-950 border border-emerald-500/50 text-emerald-400'
                                : 'bg-rose-950 border border-rose-500/50 text-rose-400'
                            }`}
                          >
                            {pos.side} {pos.leverage}x
                          </span>
                          <span className="font-bold text-white">{pos.symbol}</span>
                        </div>
                        <span className={`font-extrabold ${isWinning ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {isWinning ? `+$${livePnl.toFixed(2)}` : `-$${Math.abs(livePnl).toFixed(2)}`} ({liveRoe >= 0 ? `+${liveRoe.toFixed(1)}%` : `${liveRoe.toFixed(1)}%`})
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-300">
                        <div>Ent: ${pos.entryPrice.toFixed(2)}</div>
                        <div className="text-right text-cyan-400">
                          Mark: ${liveMark.toFixed(2)} ({distPct >= 0 ? '+' : ''}{distPct.toFixed(2)}%)
                        </div>
                        <div className="text-emerald-400">TP: {pos.takeProfit ? `$${pos.takeProfit.toFixed(2)}` : '--'}</div>
                        <div className="text-right text-amber-300">SL: {pos.stopLoss ? `$${pos.stopLoss.toFixed(2)}` : '--'}</div>
                      </div>

                      <div className="text-[10px] px-2 py-0.5 rounded border border-emerald-500/40 bg-emerald-950/30 text-emerald-300 font-bold flex items-center justify-between">
                        <span>
                          {pos.breakEvenActivated || (pos.stopLoss && (pos.side === 'LONG' ? pos.stopLoss >= pos.entryPrice : pos.stopLoss <= pos.entryPrice))
                            ? '🛡️ BREAK-EVEN ACTIVO (BLINDADO +0.15%)'
                            : '🛡️ ESCUDO VERDE PLUS (+1.0R → BE +0.15%)'}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          onClick={() => onSetBreakEven(pos.id)}
                          className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-bold text-[11px] cursor-pointer"
                          title="Mover Stop Loss a Break-Even +0.15% (cubre fees L1)"
                        >
                          BE
                        </button>
                        <button
                          onClick={() => handleClose(pos, true)}
                          disabled={pos.margin * pos.leverage < 30}
                          className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 font-bold text-[11px] cursor-pointer disabled:cursor-not-allowed"
                          title={
                            pos.margin * pos.leverage < 30
                              ? 'Parcial 50% desactivada cuando nocional < $30 (evita rechazo < $10 L1)'
                              : 'Cerrar 50% de la posición'
                          }
                        >
                          CERRAR 50%
                        </button>
                        <button
                          onClick={() => handleClose(pos, false)}
                          className="flex-1 py-1.5 px-3 rounded bg-rose-950 hover:bg-rose-900 border border-rose-500 text-rose-100 font-extrabold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>CERRAR POSICIÓN</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[10px] text-slate-500 border-b border-slate-800/80">
                      <th className="py-1 px-2">ACTIVO / LADO</th>
                      <th className="py-1 px-2">TAMAÑO (MARGEN)</th>
                      <th className="py-1 px-2">ENTRADA / MARK LIVE</th>
                      <th className="py-1 px-2">ESCUDO (TP / SL) & LIQ</th>
                      <th className="py-1 px-2">PNL NO REALIZADO (ROE %)</th>
                      <th className="py-1 px-2 text-right">ACCIONES TÁCTICAS</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {positions.map((pos) => {
                      const liveAsset = assets.find((a) => a.symbol === pos.symbol);
                      const liveMark = liveAsset ? liveAsset.currentPrice : pos.markPrice;
                      const priceDiff =
                        pos.side === 'LONG' ? liveMark - pos.entryPrice : pos.entryPrice - liveMark;
                      const livePnl = liveAsset ? Number((priceDiff * pos.size).toFixed(2)) : pos.pnl;
                      const liveRoe = liveAsset && pos.margin > 0 ? Number(((livePnl / pos.margin) * 100).toFixed(2)) : pos.roe;
                      const distPct = pos.entryPrice > 0 ? (priceDiff / pos.entryPrice) * 100 : 0;

                      const isWinning = livePnl >= 0;
                      const liqDanger =
                        pos.side === 'LONG'
                          ? liveMark <= pos.liquidationPrice * 1.05
                          : liveMark >= pos.liquidationPrice * 0.95;

                      return (
                        <tr
                          key={pos.id}
                          className={`hover:bg-slate-900/60 transition-colors ${
                            liqDanger ? 'bg-rose-950/20 border-l-2 border-rose-500 animate-tactical-pulse' : ''
                          }`}
                        >
                          {/* Symbol & Side */}
                          <td className="py-2 px-2">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                                  pos.side === 'LONG'
                                    ? 'bg-emerald-950 border border-emerald-500/50 text-emerald-400'
                                    : 'bg-rose-950 border border-rose-500/50 text-rose-400'
                                }`}
                              >
                                {pos.side} {pos.leverage}x
                              </span>
                              <span className="font-bold text-white">{pos.symbol}</span>
                              {pos.protocol && (
                                <span className="text-[9px] px-1 py-0.2 rounded bg-cyan-950/80 border border-cyan-800 text-cyan-300 font-bold uppercase">
                                  {pos.protocol.replace('_', ' ')}
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Size & Margin */}
                          <td className="py-2 px-2 text-slate-300">
                            <div>
                              <span className="text-white font-semibold">
                                ${(pos.margin * pos.leverage).toLocaleString()}
                              </span>
                              <span className="text-slate-500 block text-[10px]">
                                Margen: ${pos.margin.toFixed(0)} USDC ({pos.marginMode})
                              </span>
                            </div>
                          </td>

                          {/* Entry vs Live Mark Price + Distance % */}
                          <td className="py-2 px-2">
                            <div className="text-slate-300">
                              <span>Ent: ${pos.entryPrice.toFixed(2)}</span>
                              <div className="flex items-center gap-1.5">
                                <span className="text-cyan-400 font-semibold text-[11px]">
                                  Mark: ${liveMark.toFixed(2)}
                                </span>
                                <span
                                  className={`text-[10px] font-bold ${
                                    distPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                                  }`}
                                >
                                  ({distPct >= 0 ? '+' : ''}
                                  {distPct.toFixed(2)}%)
                                </span>
                              </div>
                            </div>
                          </td>

                          {/* Escudo Verde Plus TP/SL & Liquidation Price */}
                          <td className="py-2 px-2">
                            <div className="text-[10px] space-y-0.5">
                              <div className="flex items-center gap-2">
                                <span className="text-emerald-400 font-semibold">
                                  TP: {pos.takeProfit ? `$${pos.takeProfit.toFixed(2)}` : '--'}
                                </span>
                                <span className="text-amber-300 font-semibold">
                                  SL: {pos.stopLoss ? `$${pos.stopLoss.toFixed(2)}` : '--'}
                                </span>
                              </div>
                              <span
                                className={`font-semibold block ${
                                  liqDanger ? 'text-rose-400 font-extrabold animate-pulse' : 'text-slate-400'
                                }`}
                              >
                                Liq: ${pos.liquidationPrice.toFixed(2)}
                                {liqDanger ? ' · ¡PELIGRO!' : ''}
                              </span>
                              <span
                                className={`inline-block text-[9px] px-1.5 py-0.2 rounded border font-bold ${
                                  pos.breakEvenActivated || (pos.stopLoss && (pos.side === 'LONG' ? pos.stopLoss >= pos.entryPrice : pos.stopLoss <= pos.entryPrice))
                                    ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-300'
                                    : 'bg-cyan-950/60 border-cyan-500/40 text-cyan-300'
                                }`}
                              >
                                {pos.breakEvenActivated || (pos.stopLoss && (pos.side === 'LONG' ? pos.stopLoss >= pos.entryPrice : pos.stopLoss <= pos.entryPrice))
                                  ? '🛡️ BE VERDE BLINDADO (+0.15%)'
                                  : '🛡️ ESCUDO BE (+1.0R)'}
                              </span>
                            </div>
                          </td>

                          {/* PnL & ROE */}
                          <td className="py-2 px-2">
                            <div
                              className={`font-extrabold flex items-center gap-1 ${
                                isWinning ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {isWinning ? <TrendingUp className="w-3.5 h-3.5" /> : <TrendingDown className="w-3.5 h-3.5" />}
                              <span>
                                {isWinning ? `+$${livePnl.toFixed(2)}` : `-$${Math.abs(livePnl).toFixed(2)}`}
                              </span>
                              <span className="text-[10px] px-1 py-0.2 rounded bg-black/60 border border-slate-800">
                                {liveRoe >= 0 ? `+${liveRoe.toFixed(2)}%` : `${liveRoe.toFixed(2)}%`}
                              </span>
                            </div>
                          </td>

                          {/* Tactical Actions */}
                          <td className="py-2 px-2 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                onClick={() => onSetBreakEven(pos.id)}
                                className="px-2 py-1 rounded bg-black/70 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[10px] cursor-pointer"
                                title="Mover Stop Loss a Break-Even +0.15% (cubre comisiones L1)"
                              >
                                BE
                              </button>

                              <button
                                onClick={() => handleClose(pos, true)}
                                disabled={pos.margin * pos.leverage < 30}
                                className="px-2 py-1 rounded bg-black/70 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-300 text-[10px] cursor-pointer disabled:cursor-not-allowed"
                                title={
                                  pos.margin * pos.leverage < 30
                                    ? 'Parcial 50% desactivada cuando nocional < $30 (evita caer bajo mínimo L1)'
                                    : 'Cerrar el 50% de la posición'
                                }
                              >
                                50%
                              </button>

                              <button
                                onClick={() => handleClose(pos, false)}
                                className="px-2.5 py-1 rounded bg-rose-950/90 hover:bg-rose-900 border border-rose-500/80 text-rose-100 font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                                title="Cierre táctico total a mercado"
                              >
                                <XCircle className="w-3 h-3" />
                                <span>CERRAR</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : activeTab === 'HL_ORDERS' ? (
        /* Real On-Chain Hyperliquid L1 Open Orders & Recent Fills */
        <div className="flex-1 p-3 space-y-3 text-xs font-mono-military overflow-y-auto">
          {hlCloseError && (
            <div className="p-2 rounded bg-rose-950/70 border border-rose-500/70 text-rose-200 text-[11px]">
              {hlCloseError}
            </div>
          )}

          {/* Open / Trigger Orders on Hyperliquid */}
          <div className="bg-black/60 border border-cyan-900/50 rounded p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-cyan-300 uppercase">
                ÓRDENES ABIERTAS / TRIGGERS TP-SL EN HYPERLIQUID ({hyperliquidOpenOrders.length})
              </span>
              <span className="text-[10px] text-slate-400">FIRMA DIRECTA L1 SIN INTERMEDIARIOS</span>
            </div>

            {hyperliquidOpenOrders.length === 0 ? (
              <p className="text-[11px] text-slate-500 py-2">
                No tienes órdenes límite ni triggers TP/SL pendientes en este momento en Hyperliquid L1.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[10px] text-slate-500 border-b border-slate-800">
                      <th className="py-1 px-2">PAR / LADO</th>
                      <th className="py-1 px-2">PRECIO LÍMITE</th>
                      <th className="py-1 px-2">TAMAÑO</th>
                      <th className="py-1 px-2">OID</th>
                      <th className="py-1 px-2 text-right">ACCIÓN REAL</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {hyperliquidOpenOrders.map((ord: any) => {
                      const isBuy = ord.side === 'B';
                      const oid = Number(ord.oid);
                      const coin = String(ord.coin || 'BTC');
                      return (
                        <tr key={oid} className="hover:bg-cyan-950/20">
                          <td className="py-1.5 px-2">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold mr-1.5 ${
                                isBuy
                                  ? 'bg-emerald-950 text-emerald-400 border border-emerald-500/40'
                                  : 'bg-rose-950 text-rose-400 border border-rose-500/40'
                              }`}
                            >
                              {isBuy ? 'BUY' : 'SELL'}
                            </span>
                            <span className="text-white font-bold">{coin}-PERP</span>
                          </td>
                          <td className="py-1.5 px-2 text-cyan-300 font-semibold">
                            ${parseFloat(ord.limitPx || '0').toLocaleString()}
                          </td>
                          <td className="py-1.5 px-2 text-slate-200">
                            {ord.sz} {coin}
                          </td>
                          <td className="py-1.5 px-2 text-slate-400 text-[10px]">#{oid}</td>
                          <td className="py-1.5 px-2 text-right">
                            {onCancelHyperliquidOrder && (
                              <button
                                type="button"
                                disabled={cancelingOid === oid}
                                onClick={async () => {
                                  setHlCloseError(null);
                                  setCancelingOid(oid);
                                  try {
                                    await onCancelHyperliquidOrder(coin, oid);
                                  } catch (err: any) {
                                    setHlCloseError(err?.message || `Error cancelando OID ${oid}`);
                                  } finally {
                                    setCancelingOid(null);
                                  }
                                }}
                                className="px-2 py-1 rounded bg-rose-950/80 hover:bg-rose-900 border border-rose-500/60 text-rose-200 font-bold text-[10px] cursor-pointer disabled:opacity-50"
                              >
                                {cancelingOid === oid ? 'CANCELANDO...' : 'CANCELAR ON-CHAIN'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Real Executed On-Chain Fills History */}
          <div className="bg-black/60 border border-slate-800 rounded p-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-white uppercase">
                HISTORIAL REAL ON-CHAIN EN HYPERLIQUID ({sortedHlFills.length} FILLS)
              </span>
              <span className="text-[10px] text-slate-400">
                PNL Fills:{' '}
                <strong className={hlFillsNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {hlFillsNetPnl >= 0 ? `+$${hlFillsNetPnl.toFixed(3)}` : `-$${Math.abs(hlFillsNetPnl).toFixed(3)}`} USDC
                </strong>{' '}
                (Fees: -${hlFillsFees.toFixed(3)})
              </span>
            </div>

            {sortedHlFills.length === 0 ? (
              <p className="text-[11px] text-slate-500 py-2">
                Aún no hay fills recientes registrados para tu cuenta en Hyperliquid Mainnet.
              </p>
            ) : (
              <div className="overflow-x-auto max-h-56 overflow-y-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="text-[10px] text-slate-500 border-b border-slate-800">
                      <th className="py-1 px-2">HORA</th>
                      <th className="py-1 px-2">PAR / DIR</th>
                      <th className="py-1 px-2">PRECIO</th>
                      <th className="py-1 px-2">TAMAÑO</th>
                      <th className="py-1 px-2">CLOSED PNL</th>
                      <th className="py-1 px-2 text-right">FEE</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/50">
                    {sortedHlFills.map((fill: any, idx: number) => {
                      const closedPnl = parseFloat(fill.closedPnl || '0') || 0;
                      const fee = parseFloat(fill.fee || '0') || 0;
                      const fillTime = fill.time
                        ? new Date(Number(fill.time)).toLocaleString('es-ES', {
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '--';
                      return (
                        <tr key={`${fill.oid || idx}-${idx}`} className="hover:bg-slate-900/50 text-[11px]">
                          <td className="py-1.5 px-2 text-slate-400">{fillTime}</td>
                          <td className="py-1.5 px-2">
                            <span className="font-bold text-white mr-1.5">{fill.coin}</span>
                            <span className="text-[10px] text-cyan-300">{fill.dir || (fill.side === 'B' ? 'Buy' : 'Sell')}</span>
                          </td>
                          <td className="py-1.5 px-2 text-slate-200">${parseFloat(fill.px || '0').toLocaleString()}</td>
                          <td className="py-1.5 px-2 text-slate-300">{fill.sz}</td>
                          <td
                            className={`py-1.5 px-2 font-bold ${
                              closedPnl > 0
                                ? 'text-emerald-400'
                                : closedPnl < 0
                                ? 'text-rose-400'
                                : 'text-slate-500'
                            }`}
                          >
                            {closedPnl === 0
                              ? '$0.00'
                              : closedPnl > 0
                              ? `+$${closedPnl.toFixed(3)}`
                              : `-$${Math.abs(closedPnl).toFixed(3)}`}
                          </td>
                          <td className="py-1.5 px-2 text-right text-amber-300/90">-${fee.toFixed(3)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        /* Complete PnL Breakdown Tab: Bot Session (CLOIDs + ENGINE_START) vs Global HL */
        <div className="flex-1 p-4 space-y-3 text-xs font-mono-military overflow-y-auto">
          {/* Isolated Bot Session Scoreboard */}
          <div className="bg-[#07121c] p-3.5 rounded border border-emerald-500/40 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
              <span className="text-emerald-300 text-[11px] font-bold uppercase">
                SESIÓN LIMPIA BOT ARES-X (DESDE ENGINE_START · SOLO CLOIDs DEL BOT)
              </span>
              <span className="text-[10px] text-slate-400">
                Inicio:{' '}
                {sessionStats?.sessionStartedAt
                  ? new Date(sessionStats.sessionStartedAt).toLocaleString('es-ES')
                  : 'Sesión actual'}{' '}
                · {sessionStats?.botCloidsCount ?? 0} CLOIDs registrados
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <div className="bg-black/60 p-2.5 rounded border border-slate-800">
                <span className="text-slate-400 text-[10px] block">PNL SESIÓN BOT</span>
                <span
                  className={`text-lg font-extrabold ${
                    (sessionStats?.netPnlUsd ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {(sessionStats?.netPnlUsd ?? 0) >= 0
                    ? `+$${(sessionStats?.netPnlUsd ?? 0).toFixed(2)}`
                    : `-$${Math.abs(sessionStats?.netPnlUsd ?? 0).toFixed(2)}`}{' '}
                  USDC
                </span>
              </div>

              <div className="bg-black/60 p-2.5 rounded border border-slate-800">
                <span className="text-slate-400 text-[10px] block">TRADES BOT CERRADOS</span>
                <span className="text-lg font-bold text-white">
                  {sessionStats?.closedTradesCount ?? 0}
                  <span className="text-[10px] text-slate-400 ml-1">
                    ({sessionStats?.openTradesCount ?? 0} abiertos)
                  </span>
                </span>
              </div>

              <div className="bg-black/60 p-2.5 rounded border border-slate-800">
                <span className="text-slate-400 text-[10px] block">WIN RATE SESIÓN BOT</span>
                <span
                  className={`text-lg font-bold ${
                    (sessionStats?.winRatePct ?? 0) >= 50 ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {sessionStats?.winRatePct ?? 0}%
                </span>
                <span className="text-[10px] text-slate-500 block">
                  {sessionStats?.wins ?? 0}W / {sessionStats?.losses ?? 0}L
                </span>
              </div>

              <div className="bg-black/60 p-2.5 rounded border border-slate-800">
                <span className="text-slate-400 text-[10px] block">PROFIT FACTOR BOT</span>
                <span className="text-lg font-bold text-cyan-300">
                  {(sessionStats?.profitFactor ?? 1).toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="bg-black/70 p-3.5 rounded border border-cyan-500/50">
              <span className="text-cyan-300 text-[10px] font-bold block">GLOBAL ON-CHAIN HL (HISTÓRICO + MANUAL + BOT)</span>
              <span className={`text-xl font-extrabold block mt-1 ${completeNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {completeNetPnl >= 0 ? `+$${completeNetPnl.toFixed(2)}` : `-$${Math.abs(completeNetPnl).toFixed(2)}`} USDC
              </span>
              <span className="text-[10px] text-slate-400">Balance global histórico de la cuenta HL</span>
            </div>

            <div className="bg-black/60 p-3.5 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">PNL REALIZADO GLOBAL (MANUAL + BOT + FILLS)</span>
              <span className={`text-xl font-extrabold block mt-1 ${effectiveRealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                {effectiveRealizedPnl >= 0 ? `+$${effectiveRealizedPnl.toFixed(2)}` : `-$${Math.abs(effectiveRealizedPnl).toFixed(2)}`} USDC
              </span>
              <span className="text-[10px] text-slate-500">
                Bruto +${grossWins.toFixed(2)} / Pérdidas -${grossLosses.toFixed(2)} · Fees HL -${hlFillsFees.toFixed(2)}
              </span>
            </div>

            <div className="bg-black/60 p-3.5 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">PNL FLOTANTE EN VIVO (TÁCTICO + HL ON-CHAIN)</span>
              <span className={`text-xl font-extrabold block mt-1 ${liveUnrealizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                {liveUnrealizedPnl >= 0 ? `+$${liveUnrealizedPnl.toFixed(2)}` : `-$${Math.abs(liveUnrealizedPnl).toFixed(2)}`} USDC
              </span>
              <span className="text-[10px] text-slate-400">
                ROE Flotante: {liveTotalRoe >= 0 ? `+${liveTotalRoe.toFixed(2)}%` : `${liveTotalRoe.toFixed(2)}%`} · Margen: ${totalMarginLocked.toFixed(2)}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-black/50 p-3 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">HISTORIAL TOTAL HL</span>
              <span className="text-lg font-bold text-white">{closedCountReal}</span>
            </div>

            <div className="bg-black/50 p-3 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">WIN RATE GLOBAL HL</span>
              <span className={`text-lg font-bold ${winRate >= 50 ? 'text-emerald-400' : 'text-amber-300'}`}>{winRate}%</span>
            </div>

            <div className="bg-black/50 p-3 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">PROFIT FACTOR GLOBAL</span>
              <span className="text-lg font-bold text-cyan-400">{profitFactor.toFixed(2)}</span>
            </div>

            <div className="bg-black/50 p-3 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">POSICIONES ABIERTAS</span>
              <span className="text-sm font-bold text-amber-400 flex items-center gap-1 mt-1">
                <Award className="w-4 h-4 text-amber-400" />
                <span>{totalOpenCount} ACTIVAS</span>
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
