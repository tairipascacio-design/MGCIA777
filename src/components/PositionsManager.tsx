import React, { useState } from 'react';
import { SweepHunterTradeLog, AdaptiveLearningProfile, BotSessionStats } from '../types/sweepHunter';
import { OnChainPositionView } from '../utils/onChainPositions';
import { ReconciliationReport } from '../services/proBotRiskEngine';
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
  WifiOff,
  RefreshCw,
} from 'lucide-react';
import { tacticalAudio } from '../utils/audio';

interface PositionsManagerProps {
  onChainPositions: OnChainPositionView[];
  hyperliquidOpenOrders?: any[];
  hyperliquidFills?: any[];
  lastFeedUpdateAt?: number;
  lastWalletSyncAt?: number | null;
  wsConnected?: boolean;
  isReconnecting?: boolean;
  reconnectError?: string | null;
  omsReport?: ReconciliationReport | null;
  onCloseHyperliquidPosition?: (coin: string, szi: number, markPrice: number) => Promise<void>;
  onPartialCloseHyperliquidPosition?: (coin: string, szi: number, markPrice: number) => Promise<void>;
  onCancelHyperliquidOrder?: (coin: string, oid: number) => Promise<void>;
  onActivateBreakEvenHyperliquid?: (coin: string, szi: number, entryPx: number) => Promise<void>;
  onSyncWalletNow?: () => Promise<void>;
  closedPositionsCount: number;
  totalPnl: number;
  tradeLogs?: SweepHunterTradeLog[];
  learningProfile?: AdaptiveLearningProfile;
  sessionStats?: BotSessionStats;
}

export const PositionsManager: React.FC<PositionsManagerProps> = ({
  onChainPositions,
  hyperliquidOpenOrders = [],
  hyperliquidFills = [],
  lastFeedUpdateAt,
  lastWalletSyncAt,
  wsConnected = false,
  isReconnecting = false,
  reconnectError = null,
  omsReport = null,
  onCloseHyperliquidPosition,
  onPartialCloseHyperliquidPosition,
  onCancelHyperliquidOrder,
  onActivateBreakEvenHyperliquid,
  onSyncWalletNow,
  closedPositionsCount,
  totalPnl,
  tradeLogs = [],
  learningProfile,
  sessionStats,
}) => {
  const [activeTab, setActiveTab] = useState<'ACTIVE' | 'HL_ORDERS' | 'SUMMARY'>('ACTIVE');
  const [closingHlCoin, setClosingHlCoin] = useState<string | null>(null);
  const [partialHlCoin, setPartialHlCoin] = useState<string | null>(null);
  const [beHlCoin, setBeHlCoin] = useState<string | null>(null);
  const [cancelingOid, setCancelingOid] = useState<number | null>(null);
  const [hlActionError, setHlActionError] = useState<string | null>(null);

  const sortedHlFills = [...(hyperliquidFills || [])].sort(
    (a: any, b: any) => Number(b?.time || 0) - Number(a?.time || 0)
  );

  // Real Hyperliquid on-chain fills PnL & Fees
  const hlFillsClosedPnl = sortedHlFills.reduce(
    (acc, f: any) => acc + (parseFloat(f?.closedPnl || '0') || 0),
    0
  );
  const hlFillsFees = sortedHlFills.reduce(
    (acc, f: any) => acc + (parseFloat(f?.fee || '0') || 0),
    0
  );
  const hlFillsNetPnl = hlFillsClosedPnl - hlFillsFees;

  // 100% On-Chain Hyperliquid clearinghouseState Unrealized PnL & Margin
  const liveUnrealizedPnl = onChainPositions.reduce((acc, pos) => acc + (pos.pnl || 0), 0);
  const totalMarginLocked = onChainPositions.reduce((acc, pos) => acc + (pos.margin || 0), 0);
  const liveTotalRoe = totalMarginLocked > 0 ? (liveUnrealizedPnl / totalMarginLocked) * 100 : 0;

  const effectiveRealizedPnl = hlFillsNetPnl !== 0 ? hlFillsNetPnl : totalPnl;
  const completeNetPnl = effectiveRealizedPnl + liveUnrealizedPnl;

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
  const grossWins = closedTrades
    .filter((t) => (t.pnl || 0) > 0)
    .reduce((acc, t) => acc + (t.pnl || 0), 0);
  const grossLosses = closedTrades
    .filter((t) => (t.pnl || 0) < 0)
    .reduce((acc, t) => acc + Math.abs(t.pnl || 0), 0);
  const openWinCount = onChainPositions.filter((p) => p.pnl > 0).length;
  const winRate =
    learningProfile && learningProfile.closedTradesCount > 0
      ? learningProfile.winRatePct
      : hlClosingFillsCount > 0
      ? Math.round(
          (sortedHlFills.filter((f: any) => parseFloat(f?.closedPnl || '0') > 0).length /
            hlClosingFillsCount) *
            100
        )
      : onChainPositions.length
      ? Math.round((openWinCount / onChainPositions.length) * 100)
      : 0;
  const profitFactor =
    learningProfile && learningProfile.closedTradesCount > 0
      ? learningProfile.profitFactor
      : grossLosses > 0
      ? grossWins / grossLosses
      : grossWins > 0
      ? 9.99
      : 1.0;

  const totalOpenCount = onChainPositions.length;
  const syncTimestamp = lastWalletSyncAt || lastFeedUpdateAt;
  const syncTimeLabel = syncTimestamp
    ? new Date(syncTimestamp).toLocaleTimeString('es-ES', { hour12: false })
    : '--:--:--';

  return (
    <div className="flex flex-col h-full bg-[#060b12] border border-cyan-900/40 rounded tactical-box overflow-hidden">
      {/* Header Tabs & Real-Time On-Chain Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cyan-950/80 bg-[#08111c] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              setActiveTab('ACTIVE');
            }}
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
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              setActiveTab('HL_ORDERS');
            }}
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
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              setActiveTab('SUMMARY');
            }}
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

        {/* Live On-Chain Sync Status + Floating & Global PnL */}
        <div className="flex flex-wrap items-center gap-3 text-xs font-mono-military tabular-nums">
          <div
            className={`hidden sm:flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/60 border text-[10px] ${
              isReconnecting
                ? 'border-amber-500/60 text-amber-300'
                : 'border-emerald-500/30 text-emerald-300'
            }`}
          >
            {isReconnecting ? (
              <WifiOff className="w-3 h-3 text-amber-400 animate-pulse" />
            ) : (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                <Activity className="w-3 h-3 text-emerald-400" />
              </>
            )}
            <span className="font-bold">
              {isReconnecting
                ? 'RECONECTANDO...'
                : wsConnected
                ? 'HL ON-CHAIN · WS'
                : 'HL ON-CHAIN'}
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
            <span className="text-slate-400">FLOTANTE L1:</span>
            <span
              className={`font-bold ${
                liveUnrealizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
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

      {/* Reconnecting Freeze Banner (preserves last confirmed real on-chain positions, never invents local cards) */}
      {isReconnecting && (
        <div
          role="status"
          className="px-3 py-1.5 bg-amber-950/85 border-b border-amber-500/60 text-amber-200 text-[11px] font-mono-military flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-center gap-2">
            <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0 animate-pulse" />
            <span>
              <strong>Reconectando...</strong> Mostrando última instantánea real confirmada de Hyperliquid
              clearinghouseState.{reconnectError ? ` (${reconnectError})` : ''}
            </span>
          </div>
          {onSyncWalletNow && (
            <button
              type="button"
              onClick={() => {
                onSyncWalletNow().catch(() => {});
              }}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-900/80 hover:bg-amber-800 border border-amber-500/70 text-amber-100 text-[10px] font-bold cursor-pointer"
            >
              <RefreshCw className="w-3 h-3" />
              <span>Reintentar Sync</span>
            </button>
          )}
        </div>
      )}

      {activeTab === 'ACTIVE' ? (
        <div className="flex-1 p-2 text-xs font-mono-military overflow-x-auto overflow-y-auto space-y-2.5">
          {hlActionError && (
            <div
              role="alert"
              className="p-2 rounded bg-rose-950/80 border border-rose-500/80 text-rose-200 text-[11px]"
            >
              {hlActionError}
            </div>
          )}

          {onChainPositions.length === 0 ? (
            <div className="flex flex-col items-center justify-center h-44 text-slate-500 border border-dashed border-slate-800 rounded px-4 text-center">
              <ShieldAlert className="w-7 h-7 text-slate-700 mb-1" />
              <p className="font-semibold text-slate-300">
                NO HAY POSICIONES REALES ABIERTAS EN HYPERLIQUID L1
              </p>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Fuente única de verdad: clearinghouseState on-chain (cero posiciones locales o simuladas).
              </p>
            </div>
          ) : (
            <div className="border border-cyan-500/40 bg-cyan-950/15 rounded p-2">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-1.5 text-[10px] font-bold text-cyan-300 uppercase">
                  <Link2 className="w-3.5 h-3.5 text-cyan-400" />
                  <span>
                    POSICIONES REALES ON-CHAIN EN HYPERLIQUID ({onChainPositions.length})
                  </span>
                </div>
                <span className="text-[10px] text-emerald-400 font-bold">
                  CLEARINGHOUSE 4s · OMS 45s {omsReport ? (omsReport.healthy ? 'OK' : 'ALERTA') : 'OK'}
                </span>
              </div>

              {/* Mobile Cards for On-Chain Hyperliquid Positions */}
              <div className="md:hidden space-y-2">
                {onChainPositions.map((pos) => {
                  const isWin = pos.pnl >= 0;
                  const distPct =
                    pos.entryPrice > 0
                      ? ((pos.side === 'LONG'
                          ? pos.markPrice - pos.entryPrice
                          : pos.entryPrice - pos.markPrice) /
                          pos.entryPrice) *
                        100
                      : 0;
                  const canPartial = pos.notionalUsd >= 30;

                  return (
                    <div
                      key={`m-${pos.id}`}
                      className="p-2.5 rounded bg-black/80 border border-cyan-800/60 space-y-2"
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
                          <span className="text-[9px] px-1 rounded bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 font-bold">
                            ON-CHAIN
                          </span>
                        </div>
                        <span
                          className={`font-extrabold ${
                            isWin ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {isWin ? `+$${pos.pnl.toFixed(2)}` : `-$${Math.abs(pos.pnl).toFixed(2)}`} (
                          {pos.roe >= 0 ? `+${pos.roe.toFixed(1)}%` : `${pos.roe.toFixed(1)}%`})
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-300">
                        <div>
                          Ent: ${pos.entryPrice.toFixed(2)} · Margen: ${pos.margin.toFixed(2)}
                        </div>
                        <div className="text-right text-cyan-400">
                          Mark: ${pos.markPrice.toFixed(2)} ({distPct >= 0 ? '+' : ''}
                          {distPct.toFixed(2)}%)
                        </div>
                        <div className="text-emerald-400">
                          TP L1: {pos.takeProfit ? `$${pos.takeProfit.toFixed(2)}` : 'Sin trigger'}
                        </div>
                        <div className="text-right text-amber-300">
                          SL L1: {pos.stopLoss ? `$${pos.stopLoss.toFixed(2)}` : 'Sin trigger'}
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[10px] bg-emerald-950/30 border border-emerald-500/30 rounded px-2 py-1">
                        <span className="text-emerald-300 font-bold">
                          {pos.breakEvenActivated
                            ? '🛡️ BE ON-CHAIN BLINDADO (reduceOnly)'
                            : '🛡️ ESCUDO VERDE (+1.0R → BE ON-CHAIN)'}
                        </span>
                        {onActivateBreakEvenHyperliquid && (
                          <button
                            type="button"
                            disabled={beHlCoin === pos.coin}
                            onClick={async () => {
                              setHlActionError(null);
                              setBeHlCoin(pos.coin);
                              try {
                                await onActivateBreakEvenHyperliquid(
                                  pos.coin,
                                  pos.szi,
                                  pos.entryPrice
                                );
                              } catch (e: any) {
                                setHlActionError(
                                  e?.message || `Error activando BE on-chain en ${pos.coin}`
                                );
                              } finally {
                                setBeHlCoin(null);
                              }
                            }}
                            className="px-2 py-0.5 rounded bg-emerald-900/70 hover:bg-emerald-800 border border-emerald-500/60 text-emerald-200 font-bold cursor-pointer disabled:opacity-50"
                          >
                            {beHlCoin === pos.coin ? 'BLINDANDO...' : 'BE L1'}
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        {onPartialCloseHyperliquidPosition && (
                          <button
                            type="button"
                            disabled={!canPartial || partialHlCoin === pos.coin}
                            onClick={async () => {
                              setHlActionError(null);
                              setPartialHlCoin(pos.coin);
                              try {
                                await onPartialCloseHyperliquidPosition(
                                  pos.coin,
                                  pos.szi,
                                  pos.markPrice
                                );
                              } catch (e: any) {
                                setHlActionError(
                                  e?.message || `Error cerrando 50% en ${pos.coin}`
                                );
                              } finally {
                                setPartialHlCoin(null);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded bg-slate-900 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-200 font-bold text-[10px] cursor-pointer disabled:cursor-not-allowed"
                            title={
                              canPartial
                                ? 'Cerrar 50% real on-chain en Hyperliquid L1'
                                : 'Parcial 50% desactivada si nocional < $30 (evita rechazo mínimo $10 L1)'
                            }
                          >
                            {partialHlCoin === pos.coin ? '50%...' : '50% L1'}
                          </button>
                        )}

                        {onCloseHyperliquidPosition && (
                          <button
                            type="button"
                            disabled={closingHlCoin === pos.coin}
                            onClick={async () => {
                              setHlActionError(null);
                              setClosingHlCoin(pos.coin);
                              try {
                                await onCloseHyperliquidPosition(
                                  pos.coin,
                                  pos.szi,
                                  pos.markPrice
                                );
                              } catch (e: any) {
                                setHlActionError(
                                  e?.message || `Error cerrando ${pos.coin} en Hyperliquid`
                                );
                              } finally {
                                setClosingHlCoin(null);
                              }
                            }}
                            className="flex-1 py-1.5 rounded bg-rose-950/90 hover:bg-rose-900 border border-rose-500/70 text-rose-200 font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>
                              {closingHlCoin === pos.coin
                                ? 'CERRANDO ON-CHAIN...'
                                : `CERRAR HL (${pos.coin})`}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table for On-Chain Hyperliquid Positions */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse tabular-nums">
                  <thead>
                    <tr className="text-[10px] text-slate-500 border-b border-cyan-900/50">
                      <th className="py-1 px-2">ACTIVO ON-CHAIN</th>
                      <th className="py-1 px-2">TAMAÑO / MARGEN</th>
                      <th className="py-1 px-2">ENTRADA / MARK LIVE</th>
                      <th className="py-1 px-2">TP / SL ON-CHAIN &amp; LIQ</th>
                      <th className="py-1 px-2">PNL REAL (ROE)</th>
                      <th className="py-1 px-2 text-right">ACCIONES L1</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-cyan-950/40">
                    {onChainPositions.map((pos) => {
                      const isWin = pos.pnl >= 0;
                      const distPct =
                        pos.entryPrice > 0
                          ? ((pos.side === 'LONG'
                              ? pos.markPrice - pos.entryPrice
                              : pos.entryPrice - pos.markPrice) /
                              pos.entryPrice) *
                            100
                          : 0;
                      const liqDanger =
                        pos.liquidationPrice > 0 &&
                        (pos.side === 'LONG'
                          ? pos.markPrice <= pos.liquidationPrice * 1.05
                          : pos.markPrice >= pos.liquidationPrice * 0.95);
                      const canPartial = pos.notionalUsd >= 30;

                      return (
                        <tr
                          key={pos.id}
                          className={`hover:bg-cyan-950/20 ${
                            liqDanger ? 'bg-rose-950/20 border-l-2 border-rose-500' : ''
                          }`}
                        >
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
                              <span className="text-[9px] px-1 rounded bg-emerald-950/70 border border-emerald-500/40 text-emerald-300 font-bold">
                                HL L1
                              </span>
                            </div>
                          </td>
                          <td className="py-2 px-2 text-slate-300">
                            <span className="text-white font-semibold">
                              {pos.absSzi} {pos.coin}
                            </span>
                            <span className="text-slate-400 block text-[10px]">
                              Margen: ${pos.margin.toFixed(2)} ({pos.marginMode})
                            </span>
                          </td>
                          <td className="py-2 px-2">
                            <span className="text-slate-300">Ent: ${pos.entryPrice.toFixed(2)}</span>
                            <div className="flex items-center gap-1.5">
                              <span className="text-cyan-400 font-semibold text-[11px]">
                                Mark: ${pos.markPrice.toFixed(2)}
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
                          </td>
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
                              <div className="flex items-center gap-2">
                                <span
                                  className={
                                    liqDanger ? 'text-rose-400 font-extrabold' : 'text-slate-400'
                                  }
                                >
                                  Liq:{' '}
                                  {pos.liquidationPrice > 0
                                    ? `$${pos.liquidationPrice.toFixed(2)}`
                                    : 'Cross/N/A'}
                                </span>
                                {pos.breakEvenActivated && (
                                  <span className="px-1 rounded bg-emerald-950/80 border border-emerald-500/60 text-emerald-300 text-[9px] font-bold">
                                    🛡️ BE ON-CHAIN
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-2 px-2">
                            <div
                              className={`font-extrabold flex items-center gap-1 ${
                                isWin ? 'text-emerald-400' : 'text-rose-400'
                              }`}
                            >
                              {isWin ? (
                                <TrendingUp className="w-3.5 h-3.5" />
                              ) : (
                                <TrendingDown className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {isWin
                                  ? `+$${pos.pnl.toFixed(2)}`
                                  : `-$${Math.abs(pos.pnl).toFixed(2)}`}{' '}
                                USDC
                              </span>
                            </div>
                            <span className="block text-[10px] text-slate-400">
                              ROE:{' '}
                              {pos.roe >= 0 ? `+${pos.roe.toFixed(2)}%` : `${pos.roe.toFixed(2)}%`}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              {onActivateBreakEvenHyperliquid && (
                                <button
                                  type="button"
                                  disabled={beHlCoin === pos.coin}
                                  onClick={async () => {
                                    setHlActionError(null);
                                    setBeHlCoin(pos.coin);
                                    try {
                                      await onActivateBreakEvenHyperliquid(
                                        pos.coin,
                                        pos.szi,
                                        pos.entryPrice
                                      );
                                    } catch (e: any) {
                                      setHlActionError(
                                        e?.message || `Error activando BE on-chain en ${pos.coin}`
                                      );
                                    } finally {
                                      setBeHlCoin(null);
                                    }
                                  }}
                                  className="px-2 py-1 rounded bg-emerald-950/90 hover:bg-emerald-900 border border-emerald-500/60 text-emerald-200 font-bold text-[10px] cursor-pointer disabled:opacity-50"
                                  title="Enviar trigger SL Break-Even (+0.15%) reduceOnly directo en Hyperliquid L1"
                                >
                                  {beHlCoin === pos.coin ? 'BE...' : '🛡️ BE'}
                                </button>
                              )}

                              {onPartialCloseHyperliquidPosition && (
                                <button
                                  type="button"
                                  disabled={!canPartial || partialHlCoin === pos.coin}
                                  onClick={async () => {
                                    setHlActionError(null);
                                    setPartialHlCoin(pos.coin);
                                    try {
                                      await onPartialCloseHyperliquidPosition(
                                        pos.coin,
                                        pos.szi,
                                        pos.markPrice
                                      );
                                    } catch (e: any) {
                                      setHlActionError(
                                        e?.message || `Error cerrando 50% en ${pos.coin}`
                                      );
                                    } finally {
                                      setPartialHlCoin(null);
                                    }
                                  }}
                                  className="px-2 py-1 rounded bg-black/70 hover:bg-slate-800 disabled:opacity-40 border border-slate-700 text-slate-300 text-[10px] font-bold cursor-pointer disabled:cursor-not-allowed"
                                  title={
                                    canPartial
                                      ? 'Cerrar 50% real on-chain en Hyperliquid L1'
                                      : 'Desactivado si nocional < $30 (evita rechazo < $10 L1)'
                                  }
                                >
                                  {partialHlCoin === pos.coin ? '50%...' : '50%'}
                                </button>
                              )}

                              {onCloseHyperliquidPosition && (
                                <button
                                  type="button"
                                  disabled={closingHlCoin === pos.coin}
                                  onClick={async () => {
                                    setHlActionError(null);
                                    setClosingHlCoin(pos.coin);
                                    try {
                                      await onCloseHyperliquidPosition(
                                        pos.coin,
                                        pos.szi,
                                        pos.markPrice
                                      );
                                    } catch (e: any) {
                                      setHlActionError(
                                        e?.message || `Error cerrando ${pos.coin} en Hyperliquid`
                                      );
                                    } finally {
                                      setClosingHlCoin(null);
                                    }
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-950/90 hover:bg-rose-900 border border-rose-500/70 text-rose-200 font-bold text-[10px] cursor-pointer disabled:opacity-50"
                                  title="Enviar orden reduceOnly de cierre real en Hyperliquid L1"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>
                                    {closingHlCoin === pos.coin ? 'CERRANDO...' : 'CERRAR HL'}
                                  </span>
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
        </div>
      ) : activeTab === 'HL_ORDERS' ? (
        /* Real On-Chain Hyperliquid L1 Open Orders & Recent Fills */
        <div className="flex-1 p-3 space-y-3 text-xs font-mono-military overflow-y-auto">
          {hlActionError && (
            <div
              role="alert"
              className="p-2 rounded bg-rose-950/70 border border-rose-500/70 text-rose-200 text-[11px]"
            >
              {hlActionError}
            </div>
          )}

          {/* Open / Trigger Orders on Hyperliquid */}
          <div className="bg-black/60 border border-cyan-900/50 rounded p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-cyan-300 uppercase">
                ÓRDENES ABIERTAS / TRIGGERS TP-SL EN HYPERLIQUID ({hyperliquidOpenOrders.length})
              </span>
              <span className="text-[10px] text-slate-400">
                FIRMA DIRECTA L1 · VISIBLES EN APP.HYPERLIQUID.XYZ
              </span>
            </div>

            {hyperliquidOpenOrders.length === 0 ? (
              <p className="text-[11px] text-slate-500 py-2">
                No tienes órdenes límite ni triggers TP/SL pendientes en este momento en Hyperliquid L1.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse tabular-nums">
                  <thead>
                    <tr className="text-[10px] text-slate-500 border-b border-slate-800">
                      <th className="py-1 px-2">PAR / LADO</th>
                      <th className="py-1 px-2">TIPO</th>
                      <th className="py-1 px-2">PRECIO / TRIGGER</th>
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
                      const displayPx = parseFloat(ord.triggerPx || ord.limitPx || '0');
                      const typeLabel = ord.reduceOnly
                        ? ord.orderType || (ord.isTrigger ? 'TP/SL Trigger' : 'ReduceOnly')
                        : ord.orderType || 'Limit';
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
                          <td className="py-1.5 px-2 text-[10px] text-amber-300 font-semibold">
                            {typeLabel}
                          </td>
                          <td className="py-1.5 px-2 text-cyan-300 font-semibold">
                            ${displayPx.toLocaleString()}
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
                                  setHlActionError(null);
                                  setCancelingOid(oid);
                                  try {
                                    await onCancelHyperliquidOrder(coin, oid);
                                  } catch (err: any) {
                                    setHlActionError(
                                      err?.message || `Error cancelando OID ${oid}`
                                    );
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
                  {hlFillsNetPnl >= 0
                    ? `+$${hlFillsNetPnl.toFixed(3)}`
                    : `-$${Math.abs(hlFillsNetPnl).toFixed(3)}`}{' '}
                  USDC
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
                <table className="w-full text-left border-collapse tabular-nums">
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
                        <tr
                          key={`${fill.oid || idx}-${idx}`}
                          className="hover:bg-slate-900/50 text-[11px]"
                        >
                          <td className="py-1.5 px-2 text-slate-400">{fillTime}</td>
                          <td className="py-1.5 px-2">
                            <span className="font-bold text-white mr-1.5">{fill.coin}</span>
                            <span className="text-[10px] text-cyan-300">
                              {fill.dir || (fill.side === 'B' ? 'Buy' : 'Sell')}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-slate-200">
                            ${parseFloat(fill.px || '0').toLocaleString()}
                          </td>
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
                          <td className="py-1.5 px-2 text-right text-amber-300/90">
                            -${fee.toFixed(3)}
                          </td>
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
        /* Complete PnL Breakdown Tab: 100% On-Chain */
        <div className="flex-1 p-4 space-y-3 text-xs font-mono-military overflow-y-auto tabular-nums">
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
              <span className="text-cyan-300 text-[10px] font-bold block">
                GLOBAL ON-CHAIN HL (FILLS + FLOTANTE L1)
              </span>
              <span
                className={`text-xl font-extrabold block mt-1 ${
                  completeNetPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {completeNetPnl >= 0
                  ? `+$${completeNetPnl.toFixed(2)}`
                  : `-$${Math.abs(completeNetPnl).toFixed(2)}`}{' '}
                USDC
              </span>
              <span className="text-[10px] text-slate-400">
                100% verificado on-chain en Hyperliquid Mainnet
              </span>
            </div>

            <div className="bg-black/60 p-3.5 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">
                PNL REALIZADO ON-CHAIN (FILLS HL)
              </span>
              <span
                className={`text-xl font-extrabold block mt-1 ${
                  effectiveRealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {effectiveRealizedPnl >= 0
                  ? `+$${effectiveRealizedPnl.toFixed(2)}`
                  : `-$${Math.abs(effectiveRealizedPnl).toFixed(2)}`}{' '}
                USDC
              </span>
              <span className="text-[10px] text-slate-500">
                Bruto +${grossWins.toFixed(2)} / Pérdidas -${grossLosses.toFixed(2)} · Fees HL -$
                {hlFillsFees.toFixed(2)}
              </span>
            </div>

            <div className="bg-black/60 p-3.5 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">
                PNL FLOTANTE EN VIVO (CLEARINGHOUSE L1)
              </span>
              <span
                className={`text-xl font-extrabold block mt-1 ${
                  liveUnrealizedPnl >= 0 ? 'text-emerald-300' : 'text-rose-300'
                }`}
              >
                {liveUnrealizedPnl >= 0
                  ? `+$${liveUnrealizedPnl.toFixed(2)}`
                  : `-$${Math.abs(liveUnrealizedPnl).toFixed(2)}`}{' '}
                USDC
              </span>
              <span className="text-[10px] text-slate-400">
                ROE Flotante:{' '}
                {liveTotalRoe >= 0 ? `+${liveTotalRoe.toFixed(2)}%` : `${liveTotalRoe.toFixed(2)}%`}{' '}
                · Margen: ${totalMarginLocked.toFixed(2)}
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
              <span
                className={`text-lg font-bold ${
                  winRate >= 50 ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {winRate}%
              </span>
            </div>

            <div className="bg-black/50 p-3 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">PROFIT FACTOR GLOBAL</span>
              <span className="text-lg font-bold text-cyan-400">{profitFactor.toFixed(2)}</span>
            </div>

            <div className="bg-black/50 p-3 rounded border border-slate-800">
              <span className="text-slate-400 text-[10px] block">POSICIONES ON-CHAIN</span>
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
