import React, { useState } from 'react';
import { CryptoAsset, AiTacticalAnalysis, OrderSide, CandleData } from '../types/trading';
import {
  Brain,
  Shield,
  Volume2,
  Zap,
  TrendingUp,
  TrendingDown,
  Cpu,
  Lock,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import { tacticalAudio } from '../utils/audio';
import { ProtocolId } from '../types/protocols';
import { BtcOracleData } from '../services/btcOracleEngine';
import { UnifiedBrainVerdict } from '../services/unifiedBrain';
import { safeReadJson } from '../utils/safeFetch';

interface TacticalAiPanelProps {
  activeAsset: CryptoAsset;
  rsi: number;
  cvdDelta: number;
  orderbookImbalance: number;
  timeframe: string;
  activeSkillsNames: string[];
  protocol: ProtocolId;
  candles: CandleData[];
  oracleData: BtcOracleData;
  unifiedVerdict: UnifiedBrainVerdict;
  shieldStatusMessage: string;
  onExecuteUnified: () => Promise<boolean>;
  onApplyAiSetup: (setup: {
    side: OrderSide;
    leverage: number;
    takeProfit: number;
    stopLoss: number;
  }) => void;
  autoPilotEnabled: boolean;
  onToggleAutoPilot: () => void;
  geminiVetoEnabled?: boolean;
  onToggleGeminiVeto?: () => void;
}

export const TacticalAiPanel: React.FC<TacticalAiPanelProps> = ({
  activeAsset,
  rsi,
  cvdDelta,
  orderbookImbalance,
  timeframe,
  protocol,
  oracleData,
  unifiedVerdict,
  shieldStatusMessage,
  onExecuteUnified,
  onApplyAiSetup,
  autoPilotEnabled,
  onToggleAutoPilot,
  geminiVetoEnabled = false,
  onToggleGeminiVeto,
}) => {
  const [analysis, setAnalysis] = useState<AiTacticalAnalysis | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [geminiError, setGeminiError] = useState<string | null>(null);
  const [executingUnified, setExecutingUnified] = useState<boolean>(false);

  const runUnifiedGeminiValidation = async () => {
    tacticalAudio.playRadarPing();
    setLoading(true);
    setGeminiError(null);

    try {
      const pillarSummary = unifiedVerdict.pillarVotes
        .map((v) => `${v.pillar}: ${v.vote} (${v.summary})`)
        .join(' | ');

      const res = await fetch('/api/ai/analyze-tactical', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: activeAsset.symbol,
          price: activeAsset.currentPrice,
          change24h: activeAsset.change24h,
          high24h: activeAsset.high24h,
          low24h: activeAsset.low24h,
          fundingRate: activeAsset.fundingRate,
          rsi,
          cvdDelta,
          orderbookImbalance,
          timeframe,
          protocol,
          btc1hChangePct: oracleData.trend1h.variationPct,
          isDataStale: oracleData.dataStatus === 'DATA_STALE',
          hasConfirmedSslSweep: unifiedVerdict.sweepSignal.type === 'SSL_SWEEP_BULLISH',
          hasConfirmedBslSweep: unifiedVerdict.sweepSignal.type === 'BSL_SWEEP_BEARISH',
          oracleVerdict: oracleData.verdict.type,
          unifiedAction: unifiedVerdict.action,
          unifiedScore: unifiedVerdict.unifiedScore,
          alignedPillarsCount: unifiedVerdict.alignedPillarsCount,
          expectedValueR: unifiedVerdict.expectedValueR,
          pillarSummary,
          recommendedLeverage: unifiedVerdict.recommendedLeverage,
          entryPrice: unifiedVerdict.entryPrice,
          takeProfit1: unifiedVerdict.takeProfit1,
          takeProfit2: unifiedVerdict.takeProfit2,
          stopLoss: unifiedVerdict.stopLoss,
        }),
      });

      const payload = await safeReadJson(res, 'Análisis Gemini');
      if (!res.ok) {
        setGeminiError(payload?.error || `Error Gemini (${res.status})`);
        tacticalAudio.playKlaxon();
        return;
      }

      const data: AiTacticalAnalysis = payload;
      setAnalysis(data);

      if (data.voiceTransmission) {
        tacticalAudio.speakTacticalVoice(data.voiceTransmission);
      }
    } catch (err: any) {
      setGeminiError(err?.message || 'Error de red consultando Gemini API.');
    } finally {
      setLoading(false);
    }
  };

  const handleOneClickExecute = async () => {
    if (!unifiedVerdict.authorized || unifiedVerdict.action === 'HOLD') return;
    setExecutingUnified(true);
    try {
      await onExecuteUnified();
    } finally {
      setExecutingUnified(false);
    }
  };

  const handleTransferToPanel = () => {
    const targetSide =
      analysis && analysis.action !== 'HOLD'
        ? analysis.action
        : unifiedVerdict.action !== 'HOLD'
        ? unifiedVerdict.action
        : null;
    if (!targetSide) return;
    tacticalAudio.playStrikeLaunch(targetSide);
    onApplyAiSetup({
      side: targetSide,
      leverage: analysis?.recommendedLeverage || unifiedVerdict.recommendedLeverage,
      takeProfit: analysis?.takeProfit2 || unifiedVerdict.takeProfit2,
      stopLoss: analysis?.stopLoss || unifiedVerdict.stopLoss,
    });
  };

  const displayAction = analysis ? analysis.action : unifiedVerdict.action;
  const displayScore = analysis ? analysis.confluenceScore : unifiedVerdict.unifiedScore;
  const displayBriefing = analysis ? analysis.briefing : unifiedVerdict.unifiedReasoning;

  return (
    <div className="flex flex-col bg-[#060b12] border border-cyan-900/50 rounded tactical-box overflow-hidden min-w-0">
      {/* Unified Master Brain Header */}
      <div className="flex items-center justify-between gap-2 border-b border-cyan-950/80 bg-[#08111c] px-2.5 py-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="relative shrink-0">
            <Brain className="w-4 h-4 text-cyan-400 animate-pulse" />
            <span className="absolute -top-0.5 -right-0.5 w-1.5 h-1.5 bg-emerald-400 rounded-full animate-ping" />
          </div>
          <span className="font-warfare text-xs tracking-wider font-bold text-white uppercase truncate">
            CEREBRO ÚNICO ARES-X
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            tacticalAudio.playClick();
            onToggleAutoPilot();
          }}
          className={`px-2 py-0.5 rounded text-[10px] font-mono-military font-bold border transition-all cursor-pointer shrink-0 ${
            autoPilotEnabled
              ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500 shadow-[0_0_10px_rgba(16,185,129,0.35)] animate-pulse'
              : 'bg-black/60 text-slate-400 border-slate-700 hover:border-slate-500'
          }`}
          title="Activa o detiene la ejecución autónoma unificada"
        >
          {autoPilotEnabled ? 'IA AUTÓNOMA ON' : 'IA AUTÓNOMA OFF'}
        </button>
      </div>

      <div className="p-2.5 flex flex-col gap-2 font-mono-military text-xs">
        {/* Live Unified Decision Banner */}
        <div
          className={`p-2 rounded border ${
            !oracleData.gate.allowLong && !oracleData.gate.allowShort
              ? 'bg-rose-950/35 border-rose-500/70'
              : unifiedVerdict.authorized
              ? unifiedVerdict.action === 'LONG'
                ? 'bg-emerald-950/30 border-emerald-500/70'
                : 'bg-rose-950/30 border-rose-500/70'
              : 'bg-black/70 border-slate-800'
          }`}
        >
          <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800/80">
            <span
              className={`px-2 py-0.5 rounded font-extrabold text-[11px] flex items-center gap-1 ${
                !oracleData.gate.allowLong && !oracleData.gate.allowShort
                  ? 'bg-rose-950 text-rose-300 border border-rose-500'
                  : displayAction === 'LONG'
                  ? 'bg-emerald-600/30 text-emerald-300 border border-emerald-500'
                  : displayAction === 'SHORT'
                  ? 'bg-rose-600/30 text-rose-300 border border-rose-500'
                  : 'bg-amber-950/70 text-amber-300 border border-amber-600/60'
              }`}
            >
              {!oracleData.gate.allowLong && !oracleData.gate.allowShort ? (
                <>
                  <Lock className="w-3 h-3" />
                  <span>BLOQUEADO (DATA_STALE)</span>
                </>
              ) : (
                <>
                  {displayAction === 'LONG' && <TrendingUp className="w-3 h-3" />}
                  {displayAction === 'SHORT' && <TrendingDown className="w-3 h-3" />}
                  <span>DECISIÓN: {displayAction}</span>
                </>
              )}
            </span>

            <div className="text-right shrink-0">
              <span className="text-[9px] text-slate-400 block leading-none">5 MOTORES + ORÁCULO</span>
              <span
                className={`text-xs font-extrabold ${
                  displayScore >= 60 ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {displayScore}% ({unifiedVerdict.alignedPillarsCount}/5)
              </span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1 pt-1.5 text-[10px]">
            {unifiedVerdict.pillarVotes.map((pv) => (
              <div
                key={pv.pillar}
                className="bg-black/50 px-1.5 py-0.5 rounded border border-slate-800/80 flex items-center justify-between gap-1 min-w-0"
                title={pv.summary}
              >
                <span className="text-slate-400 truncate">{pv.pillar}</span>
                <span
                  className={`font-bold shrink-0 ${
                    pv.vote === 'LONG'
                      ? 'text-emerald-400'
                      : pv.vote === 'SHORT'
                      ? 'text-rose-400'
                      : 'text-slate-500'
                  }`}
                >
                  {pv.vote}
                </span>
              </div>
            ))}
            <div
              className="bg-black/50 px-1.5 py-0.5 rounded border border-slate-800/80 flex items-center justify-between gap-1 min-w-0"
              title={oracleData.gate.reason}
            >
              <span className="text-slate-400 truncate">Oráculo 1H</span>
              <span
                className={`font-bold shrink-0 ${
                  !oracleData.gate.allowLong && !oracleData.gate.allowShort
                    ? 'text-rose-400'
                    : !oracleData.gate.allowLong
                    ? 'text-amber-300'
                    : !oracleData.gate.allowShort
                    ? 'text-amber-300'
                    : 'text-emerald-400'
                }`}
              >
                {!oracleData.gate.allowLong && !oracleData.gate.allowShort
                  ? 'STALE'
                  : !oracleData.gate.allowLong
                  ? 'SHORT OK'
                  : !oracleData.gate.allowShort
                  ? 'LONG OK'
                  : 'L/S OK'}
              </span>
            </div>
          </div>
        </div>

        {/* Escudo Verde Plus Compact Strip */}
        <div className="bg-emerald-950/25 border border-emerald-500/40 rounded px-2 py-1.5 flex items-start gap-1.5 text-[10px]">
          <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <span className="font-bold text-emerald-300 uppercase">ESCUDO VERDE PLUS: </span>
            <span className="text-slate-300 leading-snug">{shieldStatusMessage}</span>
          </div>
        </div>

        {/* Volatility Regime, TTL, Anti-Top & BTC Leader -> High Beta */}
        <div className="grid grid-cols-2 gap-1 text-[10px]">
          <div className="bg-black/60 border border-slate-800 rounded px-2 py-1">
            <span className="text-slate-500 block text-[9px]">VOLATILIDAD</span>
            <span
              className={`font-bold truncate block ${
                unifiedVerdict.volatilityRegime.entryAuthorized ? 'text-cyan-300' : 'text-amber-300'
              }`}
            >
              {unifiedVerdict.volatilityRegime.regime} ({unifiedVerdict.volatilityRegime.atrPct}%)
            </span>
          </div>
          <div className="bg-black/60 border border-slate-800 rounded px-2 py-1">
            <span className="text-slate-500 block text-[9px]">ANTI-TOP · TTL</span>
            <span
              className={`font-bold truncate block ${
                unifiedVerdict.antiTop.passed && !unifiedVerdict.btcLeaderTrigger.isExpired
                  ? 'text-emerald-300'
                  : 'text-rose-300'
              }`}
            >
              {unifiedVerdict.antiTop.passed ? `OK (${unifiedVerdict.antiTop.rangePositionPct}%)` : 'BLOQUEADO'} ·{' '}
              {(unifiedVerdict.btcLeaderTrigger.remainingMs / 1000).toFixed(0)}s/{(unifiedVerdict.signalTtlMs / 1000).toFixed(0)}s
            </span>
          </div>
        </div>

        {/* Gemini Error Banner if API 429 / Quota / Network Error occurs */}
        {geminiError && (
          <div className="bg-amber-950/60 border border-amber-500/70 rounded px-2 py-1.5 flex items-start gap-1.5 text-[10px] text-amber-200">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
            <span className="leading-snug">{geminiError}</span>
          </div>
        )}

        {/* Unified Action / Coordinates */}
        <div className="bg-black/60 p-2 rounded border border-slate-800 space-y-1.5">
          <div className="flex justify-between items-center text-[10px] text-slate-400">
            <span>VEREDICTO (+{unifiedVerdict.expectedValueR}R EV):</span>
            <button
              onClick={() =>
                tacticalAudio.speakTacticalVoice(
                  analysis?.voiceTransmission || unifiedVerdict.voiceBrief
                )
              }
              className="flex items-center gap-1 text-cyan-400 hover:text-cyan-300 cursor-pointer"
            >
              <Volume2 className="w-3 h-3" />
              <span>VOZ</span>
            </button>
          </div>

          <p className="text-[11px] text-slate-200 leading-snug bg-black/50 p-1.5 rounded border-l-2 border-cyan-500">
            {displayBriefing}
          </p>

          <div className="grid grid-cols-4 gap-1 text-[10px]">
            <div className="bg-black/40 p-1 rounded border border-slate-900">
              <span className="text-slate-500 block text-[9px]">LEV</span>
              <span className="text-amber-300 font-bold">{unifiedVerdict.recommendedLeverage}x</span>
            </div>
            <div className="bg-black/40 p-1 rounded border border-slate-900">
              <span className="text-emerald-400 block text-[9px]">TP1</span>
              <span className="text-emerald-300 font-bold truncate block">
                ${unifiedVerdict.takeProfit1.toLocaleString()}
              </span>
            </div>
            <div className="bg-black/40 p-1 rounded border border-slate-900">
              <span className="text-emerald-400 block text-[9px]">TP2</span>
              <span className="text-emerald-300 font-bold truncate block">
                ${unifiedVerdict.takeProfit2.toLocaleString()}
              </span>
            </div>
            <div className="bg-black/40 p-1 rounded border border-slate-900">
              <span className="text-rose-400 block text-[9px]">SL</span>
              <span className="text-rose-300 font-bold truncate block">
                ${unifiedVerdict.stopLoss.toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Local $0 API Engine & Optional Gemini Veto Toggle */}
        <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-[#071019] border border-slate-800 text-[10px]">
          <div className="min-w-0">
            <span className="text-emerald-300 font-bold block truncate">
              MOTOR LOCAL $0 API (5 MOTORES + ORÁCULO)
            </span>
            <span className="text-[9px] text-slate-400 block truncate">
              {geminiVetoEnabled
                ? 'Veto Gemini opcional ACTIVO antes del disparo'
                : 'Ejecución directa 100% local · Gemini solo bajo demanda'}
            </span>
          </div>
          {onToggleGeminiVeto && (
            <button
              type="button"
              onClick={() => {
                tacticalAudio.playClick();
                onToggleGeminiVeto();
              }}
              className={`px-2 py-1 rounded font-bold text-[9px] uppercase border cursor-pointer shrink-0 transition-colors ${
                geminiVetoEnabled
                  ? 'bg-purple-950/90 border-purple-500 text-purple-200'
                  : 'bg-black/80 border-slate-700 text-slate-400 hover:text-white'
              }`}
              title="Activa o desactiva el filtro de veto opcional con Gemini antes de ejecutar órdenes"
            >
              {geminiVetoEnabled ? 'VETO GEMINI: ON' : 'VETO GEMINI: OFF'}
            </button>
          )}
        </div>

        {/* Single Clear Action Buttons */}
        <div className="flex flex-col gap-1.5">
          {unifiedVerdict.authorized && unifiedVerdict.action !== 'HOLD' && (
            <button
              onClick={handleOneClickExecute}
              disabled={executingUnified || (!oracleData.gate.allowLong && !oracleData.gate.allowShort)}
              className={`w-full py-2 rounded font-warfare font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-lg ${
                unifiedVerdict.action === 'LONG'
                  ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white'
                  : 'bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white'
              }`}
            >
              <Zap className="w-3.5 h-3.5 fill-current" />
              <span>
                {executingUnified
                  ? 'EJECUTANDO EN L1...'
                  : `EJECUTAR ${unifiedVerdict.action} UNIFICADO`}
              </span>
            </button>
          )}

          <div className="flex items-center gap-1.5">
            <button
              onClick={runUnifiedGeminiValidation}
              disabled={loading}
              className="flex-1 py-1.5 rounded bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/60 text-cyan-200 font-warfare font-bold text-[10px] uppercase tracking-wider transition-all flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {loading ? (
                <>
                  <Cpu className="w-3.5 h-3.5 animate-spin text-cyan-300" />
                  <span>CONSULTANDO GEMINI...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-3.5 h-3.5 text-cyan-300" />
                  <span>VALIDAR CON GEMINI</span>
                </>
              )}
            </button>

            {displayAction !== 'HOLD' && (oracleData.gate.allowLong || oracleData.gate.allowShort) && (
              <button
                onClick={handleTransferToPanel}
                className="px-2.5 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 font-bold text-[10px] uppercase cursor-pointer"
                title="Cargar TP/SL/Apalancamiento en el panel de ejecución"
              >
                CARGAR
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
