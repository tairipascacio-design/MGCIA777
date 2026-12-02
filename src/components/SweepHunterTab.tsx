import React, { useState } from 'react';
import { CryptoAsset, CandleData, Position } from '../types/trading';
import { ProtocolId, PROTOCOLS, Web3WalletState } from '../types/protocols';
import { BtcOracleData } from '../services/btcOracleEngine';
import {
  SweepDetectorEngine,
  SweepSignal,
  FalseBreakoutSignal,
  FakeSweepSignal,
} from '../services/sweepDetector';
import {
  AutonomousAiStatus,
  BotSessionStats,
  SweepHunterTradeLog,
  SweepHunterDecision,
  AdaptiveLearningProfile,
} from '../types/sweepHunter';
import { UnifiedBrainVerdict } from '../services/unifiedBrain';
import {
  Crosshair,
  Shield,
  Zap,
  TrendingUp,
  TrendingDown,
  AlertTriangle,
  BookOpen,
  Calculator,
  Target,
  CheckCircle,
  Clock,
  Activity,
  Cpu,
  Lock,
  Unlock,
  Power,
  RefreshCw,
  Wallet,
  DollarSign,
  History,
  Radio,
  Sparkles,
  ArrowUpRight,
  ArrowDownRight,
  XCircle,
  Key,
  Check,
  Brain,
  RotateCcw,
} from 'lucide-react';
import { tacticalAudio } from '../utils/audio';
import { getEthereumProvider } from '../utils/web3Wallet';
import { ARES_RISK_CONFIG } from '../config/aresRiskConfig';
import type { CloudTelemetryState } from '../hooks/useMarketStream';

interface SweepHunterTabProps {
  activeAsset: CryptoAsset;
  candles: CandleData[];
  cvdDelta: number;
  selectedProtocol: ProtocolId;
  walletState: Web3WalletState;
  positions: Position[];
  oracleData: BtcOracleData;
  isAiAutonomyEnabled: boolean;
  toggleAiAutonomy: () => void;
  autonomousStatus: AutonomousAiStatus;
  tradeLogs: SweepHunterTradeLog[];
  lastDecision: SweepHunterDecision | null;
  decisionHistory: SweepHunterDecision[];
  totalAutonomousPnl: number;
  winRatePct: number;
  onClosePosition: (id: string) => void;
  onImportWallet?: (address: string) => Promise<boolean>;
  learningProfile?: AdaptiveLearningProfile;
  onResetMemory?: () => void;
  onOpenVault?: () => void;
  unifiedVerdict?: UnifiedBrainVerdict;
  shieldStatusMessage?: string;
  onExecuteUnified?: () => Promise<boolean>;
  cloudTelemetry?: CloudTelemetryState;
  signalTtlMs?: number;
  onChangeSignalTtlMs?: (ttlMs: number) => void;
  onArmCloud?: (ttlMs?: number) => Promise<{ ok: boolean; message: string }>;
  onDisarmCloud?: () => Promise<{ ok: boolean; message: string }>;
  geminiVetoEnabled?: boolean;
  onToggleGeminiVeto?: () => void;
  sessionStats?: BotSessionStats;
  onResetBotSession?: () => Promise<void> | void;
}

export const SweepHunterTab: React.FC<SweepHunterTabProps> = ({
  activeAsset,
  candles,
  cvdDelta,
  selectedProtocol,
  walletState,
  positions,
  oracleData,
  isAiAutonomyEnabled,
  toggleAiAutonomy,
  autonomousStatus,
  tradeLogs,
  lastDecision,
  decisionHistory,
  totalAutonomousPnl,
  winRatePct,
  onClosePosition,
  onImportWallet,
  learningProfile,
  onResetMemory,
  onOpenVault,
  unifiedVerdict,
  shieldStatusMessage,
  onExecuteUnified,
  cloudTelemetry,
  signalTtlMs = ARES_RISK_CONFIG.signalTtlDefaultMs,
  onChangeSignalTtlMs,
  onArmCloud,
  onDisarmCloud,
  geminiVetoEnabled = false,
  onToggleGeminiVeto,
  sessionStats,
  onResetBotSession,
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'AUTONOMOUS_HUB' | 'AI_MEMORY' | 'RADAR_SCAN' | 'MATH_FORMULAS'>('AUTONOMOUS_HUB');
  const [confirmResetMemory, setConfirmResetMemory] = useState<boolean>(false);
  const [tabWalletInput, setTabWalletInput] = useState<string>('');
  const [isTabImporting, setIsTabImporting] = useState<boolean>(false);
  const [tabImportSuccess, setTabImportSuccess] = useState<string | null>(null);
  const [tabWalletError, setTabWalletError] = useState<string | null>(null);
  const [cloudActionMsg, setCloudActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [isCloudBusy, setIsCloudBusy] = useState<boolean>(false);

  // Math detectors always active (simétrico SSL/BSL + anti-inducement dinámico por volatilidad)
  const sweepSignal: SweepSignal = SweepDetectorEngine.detectLiquiditySweep(
    candles,
    20,
    activeAsset.symbol
  );
  const falseBreakoutSignal: FalseBreakoutSignal = SweepDetectorEngine.detectFalseBreakout(candles, cvdDelta);
  const fakeSweepSignal: FakeSweepSignal = SweepDetectorEngine.detectFakeSweep(
    candles,
    activeAsset.currentPrice,
    activeAsset.symbol,
    oracleData.atr1h.value
  );

  const currentProto = PROTOCOLS[selectedProtocol];
  const activeHunterPositions = positions;
  const currentUnrealizedPnl = activeHunterPositions.reduce((acc, p) => acc + p.pnl, 0);

  // Status badge styling helper
  const renderStatusBadge = () => {
    switch (autonomousStatus) {
      case 'OFF':
        return (
          <span className="flex items-center gap-1.5 px-3 py-1 rounded bg-black/80 border border-slate-700 text-slate-400 font-mono text-xs">
            <Power className="w-3.5 h-3.5 text-slate-500" />
            <span>AUTONOMÍA IA: OFF (MANUAL / OBSERVACIÓN)</span>
          </span>
        );
      case 'MONITORING':
        return (
          <span className="flex items-center gap-1.5 px-3 py-1 rounded bg-emerald-950/70 border border-emerald-500 text-emerald-300 font-mono text-xs shadow-[0_0_12px_rgba(16,185,129,0.3)] animate-pulse">
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
            <span>AUTONOMÍA IA: ON · VIGILANCIA ACTIVA DE BARRIDAS</span>
          </span>
        );
      case 'EVALUATING':
        return (
          <span className="flex items-center gap-1.5 px-3 py-1 rounded bg-cyan-950/80 border border-cyan-400 text-cyan-200 font-mono text-xs animate-pulse">
            <Cpu className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
            <span>FIRMANDO Y EJECUTANDO EN HYPERLIQUID L1</span>
          </span>
        );
      case 'EXECUTING':
        return (
          <span className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-950/80 border border-amber-400 text-amber-200 font-mono text-xs animate-pulse">
            <Zap className="w-3.5 h-3.5 text-amber-400" />
            <span>EJECUTANDO ORDEN AUTÓNOMA EN {currentProto.badge}</span>
          </span>
        );
      case 'MANAGING_POSITIONS':
        return (
          <span className="flex items-center gap-1.5 px-3 py-1 rounded bg-purple-950/70 border border-purple-500 text-purple-200 font-mono text-xs">
            <Target className="w-3.5 h-3.5 text-purple-400" />
            <span>SUPERVISANDO POSICIONES ACTIVAS (TP / SL / BE)</span>
          </span>
        );
      case 'BLOCKED_ORACLE_RED':
        return (
          <span className="flex items-center gap-1.5 px-3 py-1 rounded bg-rose-950/90 border border-rose-500 text-rose-300 font-mono text-xs shadow-[0_0_14px_rgba(244,63,94,0.4)] animate-pulse">
            <Lock className="w-3.5 h-3.5 text-rose-400" />
            <span>BLOQUEADO: DATA_STALE / ENLACE L1</span>
          </span>
        );
      case 'BLOCKED_SAFETY':
      default:
        return (
          <span className="flex items-center gap-1.5 px-3 py-1 rounded bg-amber-950/80 border border-amber-600 text-amber-300 font-mono text-xs">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
            <span>BLOQUEADO: FILTRO ANTI-INDUCEMENT ACTIVO</span>
          </span>
        );
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#05090f] border border-cyan-900/60 rounded tactical-box overflow-hidden font-mono-military text-slate-100 shadow-[0_0_20px_rgba(6,182,212,0.15)]">
      {/* Top Autonomy Commander Bar */}
      <div className="flex flex-wrap items-center justify-between border-b border-cyan-950/80 bg-[#08121d] px-4 py-3 gap-3">
        <div className="flex items-center gap-3">
          {/* Main AI Autonomy Switch Button */}
          <button
            onClick={toggleAiAutonomy}
            className={`px-4 py-2 rounded-lg font-warfare font-extrabold text-xs uppercase tracking-wider flex items-center gap-2 transition-all cursor-pointer shadow-lg ${
              isAiAutonomyEnabled
                ? 'bg-gradient-to-r from-emerald-600 to-teal-500 text-white border-2 border-emerald-400 shadow-[0_0_18px_rgba(16,185,129,0.5)]'
                : 'bg-gradient-to-r from-slate-900 to-black text-slate-400 border border-slate-700 hover:border-slate-500'
            }`}
            title="Activa o desactiva la autonomía de la IA para comprar y vender automáticamente"
          >
            <Power className={`w-4 h-4 ${isAiAutonomyEnabled ? 'text-white animate-pulse' : 'text-slate-500'}`} />
            <span>AUTONOMÍA IA: {isAiAutonomyEnabled ? 'ON (ACTIVA)' : 'OFF (DETENIDA)'}</span>
          </button>

          {/* Dynamic Status Badge */}
          {renderStatusBadge()}
        </div>

        {/* Sub-tab Switcher */}
        <div className="flex flex-wrap items-center gap-1 bg-black/70 p-1 rounded border border-slate-800 text-xs">
          <button
            onClick={() => {
              tacticalAudio.playClick();
              setActiveSubTab('AUTONOMOUS_HUB');
            }}
            className={`px-3 py-1.5 rounded font-bold transition-all cursor-pointer ${
              activeSubTab === 'AUTONOMOUS_HUB'
                ? 'bg-cyan-600 text-white shadow-[0_0_10px_rgba(6,182,212,0.4)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            ⚡ HUB AUTÓNOMO & LOGS
          </button>

          <button
            onClick={() => {
              tacticalAudio.playClick();
              setActiveSubTab('AI_MEMORY');
            }}
            className={`px-3 py-1.5 rounded font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              activeSubTab === 'AI_MEMORY'
                ? 'bg-purple-600 text-white shadow-[0_0_10px_rgba(168,85,247,0.4)]'
                : 'text-purple-300/80 hover:text-white'
            }`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>MEMORIA & APRENDIZAJE ({learningProfile?.closedTradesCount ?? 0})</span>
          </button>

          <button
            onClick={() => {
              tacticalAudio.playClick();
              setActiveSubTab('RADAR_SCAN');
            }}
            className={`px-3 py-1.5 rounded font-bold transition-all cursor-pointer ${
              activeSubTab === 'RADAR_SCAN'
                ? 'bg-cyan-600 text-white shadow-[0_0_10px_rgba(6,182,212,0.4)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            🎯 RADAR DE BARRIDAS
          </button>

          <button
            onClick={() => {
              tacticalAudio.playClick();
              setActiveSubTab('MATH_FORMULAS');
            }}
            className={`px-3 py-1.5 rounded font-bold transition-all cursor-pointer ${
              activeSubTab === 'MATH_FORMULAS'
                ? 'bg-cyan-600 text-white shadow-[0_0_10px_rgba(6,182,212,0.4)]'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            📐 FÓRMULAS & REGLAS
          </button>
        </div>
      </div>

      {/* System Telemetry Engines Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 p-2.5 bg-black/60 border-b border-cyan-950/60 text-[11px]">
        {/* 1. Hyperliquid Status */}
        <div className="p-2 rounded bg-black/70 border border-slate-800/80 flex items-center justify-between">
          <span className="text-slate-400">HYPERLIQUID L1:</span>
          <span className="text-emerald-400 font-bold flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping" />
            LIVE FEED
          </span>
        </div>

        {/* 2. BTC Oracle Status (Direccional ±0.30%) */}
        <div className="p-2 rounded bg-black/70 border border-slate-800/80 flex items-center justify-between gap-1">
          <span className="text-slate-400">ORÁCULO BTC 1H:</span>
          <span
            className={`font-bold flex items-center gap-1 ${
              !oracleData.gate.allowLong && !oracleData.gate.allowShort
                ? 'text-rose-400'
                : !oracleData.gate.allowLong || !oracleData.gate.allowShort
                ? 'text-amber-300'
                : 'text-emerald-400'
            }`}
            title={oracleData.gate.reason}
          >
            {!oracleData.gate.allowLong && !oracleData.gate.allowShort ? (
              <Lock className="w-3 h-3" />
            ) : (
              <Unlock className="w-3 h-3" />
            )}
            {!oracleData.gate.allowLong && !oracleData.gate.allowShort
              ? 'DATA_STALE'
              : !oracleData.gate.allowLong
              ? `SHORT OK (${oracleData.trend1h.variationPct}%)`
              : !oracleData.gate.allowShort
              ? `LONG OK (+${oracleData.trend1h.variationPct}%)`
              : `${oracleData.trend1h.color} (${oracleData.trend1h.variationPct >= 0 ? '+' : ''}${oracleData.trend1h.variationPct}%)`}
          </span>
        </div>

        {/* 3. Sweep Detector Status */}
        <div className="p-2 rounded bg-black/70 border border-slate-800/80 flex items-center justify-between">
          <span className="text-slate-400">BARRIDA DETECTADA:</span>
          <span
            className={`font-bold ${
              sweepSignal.type === 'SSL_SWEEP_BULLISH'
                ? 'text-emerald-300'
                : sweepSignal.type === 'BSL_SWEEP_BEARISH'
                ? 'text-rose-300'
                : 'text-slate-400'
            }`}
          >
            {sweepSignal.type.replace('_SWEEP', '').replace('_', ' ')}
          </span>
        </div>

        {/* 4. Risk Engine / Kelly status */}
        <div className="p-2 rounded bg-black/70 border border-slate-800/80 flex items-center justify-between">
          <span className="text-slate-400">RISK ENGINE:</span>
          <span className="text-cyan-300 font-bold">5x ISOLATED · KELLY 1/2</span>
        </div>
      </div>

      {/* Real On-Chain Web3 & Hyperliquid L1 Capital Telemetry */}
      <div className="p-2.5 bg-[#070e17] border-b border-cyan-950/80 grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
        <div className="p-2.5 rounded bg-black/80 border border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-1 rounded bg-amber-500/10 border border-amber-500/40 text-amber-400">
              <Wallet className="w-4 h-4" />
            </div>
            <div>
              <span className="text-slate-400 text-[10px] block leading-tight">BÓVEDA ON-CHAIN (ARBITRUM ONE)</span>
              <span className="font-bold text-white font-mono">
                {walletState.ethBalance} · {walletState.arbUsdcBalance || '0.00 USDC'}
              </span>
            </div>
          </div>
          <div className="text-right text-[10px]">
            <span className="text-emerald-400 font-bold block">{walletState.chainName}</span>
            <span className="text-slate-500">RPC Mainnet Arbitrum</span>
          </div>
        </div>

        <div className="p-2.5 rounded bg-black/80 border border-cyan-900/60 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="p-1 rounded bg-cyan-500/10 border border-cyan-500/40 text-cyan-400">
              <DollarSign className="w-4 h-4" />
            </div>
            <div>
              <span className="text-slate-400 text-[10px] block leading-tight">MARGEN REAL EN HYPERLIQUID L1</span>
              <span className="font-bold text-cyan-300 font-mono">{walletState.usdcBalance}</span>
            </div>
          </div>
          <div className="text-right text-[10px] space-y-0.5">
            <div className="flex items-center justify-end gap-1.5">
              <span className="text-slate-300 font-bold">
                Sesión Bot (CLOIDs):{' '}
                <strong className={totalAutonomousPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {totalAutonomousPnl >= 0 ? `+$${totalAutonomousPnl.toFixed(2)}` : `-$${Math.abs(totalAutonomousPnl).toFixed(2)}`}
                </strong>
                <span className="text-slate-500 ml-1">
                  ({sessionStats?.closedTradesCount ?? 0}T · WR {sessionStats?.winRatePct ?? winRatePct}%)
                </span>
              </span>
              {onResetBotSession && (
                <button
                  type="button"
                  onClick={() => {
                    tacticalAudio.playClick();
                    onResetBotSession();
                  }}
                  className="px-1.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[9px] cursor-pointer"
                  title="Reiniciar contador de sesión del bot ARES-X desde este instante (ENGINE_START)"
                >
                  Reiniciar Sesión
                </button>
              )}
            </div>
            <span className="text-cyan-400 font-bold block">
              Agent L1: {walletState.agentWallet?.privateKey ? 'LISTA' : 'NO AUTORIZADA'}
            </span>
          </div>
        </div>
      </div>

      {/* DIRECT IN-PANEL WALLET IMPORTER (No modal required) */}
      <div className="mx-3 mt-2.5 p-3 rounded-lg bg-[#07101a] border border-cyan-800/80 shadow-md">
        {walletState.address ? (
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5">
              <div className="p-1.5 rounded bg-emerald-950 border border-emerald-500/60 text-emerald-400">
                <Check className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-warfare font-bold text-white uppercase text-[11px]">
                    BILLETERA VINCULADA Y ACTIVA (HYPERLIQUID + IA):
                  </span>
                  <span className="font-mono bg-black/80 px-2 py-0.5 rounded text-cyan-300 font-bold border border-cyan-900 text-[11px]">
                    {walletState.address}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-[10px] text-slate-400 mt-0.5">
                  <span>
                    Saldo Hyperliquid:{' '}
                    <strong className="text-emerald-400">
                      ${walletState.hyperliquidState?.accountValue !== undefined ? walletState.hyperliquidState.accountValue.toFixed(2) : '0.00'} USDC
                    </strong>
                  </span>
                  <span>|</span>
                  <span>
                    Gas Arbitrum: <strong className="text-amber-300">{walletState.ethBalance}</strong>
                  </span>
                  <span>|</span>
                  <span className="text-cyan-400 font-bold">Identidad Unificada para Operador e IA</span>
                </div>
              </div>
            </div>

            <button
              onClick={() => {
                tacticalAudio.playClick();
                setTabWalletInput(walletState.address || '');
                setTabImportSuccess(null);
                // Clear state to allow re-importing
                localStorage.removeItem('ares_imported_address');
                if (onImportWallet) {
                  onImportWallet('');
                }
              }}
              className="px-2.5 py-1 rounded bg-black/70 hover:bg-slate-800 border border-slate-700 text-slate-300 text-[10px] cursor-pointer"
            >
              Cambiar Billetera
            </button>
          </div>
        ) : (
          <div className="space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-warfare font-bold text-white uppercase flex items-center gap-2">
                <Key className="w-4 h-4 text-cyan-400 animate-pulse" />
                VINCULAR TU BILLETERA (METAMASK / HYPERLIQUID USDC):
              </span>
              <span className="text-[10px] text-slate-400">
                Lectura directa de balances on-chain y margen de futuros
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={tabWalletInput}
                onChange={(e) => setTabWalletInput(e.target.value)}
                placeholder="Pega aquí tu dirección pública (0x...)"
                className="flex-1 min-w-[280px] bg-black/90 border border-cyan-900 focus:border-cyan-400 text-white font-mono px-3 py-2 rounded text-xs focus:outline-none"
              />

              <button
                type="button"
                onClick={() => {
                  setTabWalletError(null);
                  const provider = getEthereumProvider();
                  if (provider?.selectedAddress) {
                    setTabWalletInput(provider.selectedAddress);
                    tacticalAudio.playClick();
                  } else if (provider) {
                    provider.request?.({ method: 'eth_requestAccounts' }).then((accs: string[]) => {
                      if (accs && accs[0]) {
                        setTabWalletInput(accs[0]);
                        tacticalAudio.playClick();
                      }
                    }).catch(() => {});
                  } else {
                    setTabWalletError('MetaMask no detectado en esta vista. Pega tu dirección 0x... manualmente.');
                  }
                }}
                className="px-3 py-2 rounded bg-black/80 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                title="Tomar dirección de MetaMask conectado"
              >
                <span>🦊 USAR METAMASK</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  try {
                    const text = await navigator.clipboard.readText();
                    if (text) setTabWalletInput(text.trim());
                    tacticalAudio.playClick();
                  } catch {}
                }}
                className="px-3 py-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
              >
                Pegar
              </button>

              <button
                type="button"
                disabled={isTabImporting || !tabWalletInput.trim()}
                onClick={async () => {
                  setTabWalletError(null);
                  if (!tabWalletInput.trim() || !tabWalletInput.startsWith('0x') || tabWalletInput.length !== 42) {
                    setTabWalletError('Introduce una dirección Ethereum/Arbitrum válida de 42 caracteres (0x...).');
                    return;
                  }
                  if (onImportWallet) {
                    setIsTabImporting(true);
                    setTabImportSuccess(null);
                    const ok = await onImportWallet(tabWalletInput.trim());
                    setIsTabImporting(false);
                    if (ok) {
                      setTabImportSuccess('Billetera vinculada exitosamente a Hyperliquid L1 y Arbitrum One.');
                    }
                  }
                }}
                className="px-4 py-2 rounded bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-white font-warfare font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 cursor-pointer shadow-md disabled:opacity-40"
              >
                {isTabImporting ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>CONSULTANDO...</span>
                  </>
                ) : (
                  <>
                    <Zap className="w-3.5 h-3.5" />
                    <span>IMPORTAR Y LEER HYPERLIQUID (USDC)</span>
                  </>
                )}
              </button>
            </div>

            {tabWalletError && (
              <div className="p-2 rounded bg-rose-950/70 border border-rose-500/60 text-rose-200 text-[11px] flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{tabWalletError}</span>
              </div>
            )}

            {tabImportSuccess && (
              <div className="p-2 rounded bg-emerald-950/70 border border-emerald-500/60 text-emerald-300 text-[11px] flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>{tabImportSuccess}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Main Tab Content */}
      <div className="flex-1 p-3 overflow-y-auto space-y-3">
        {/* SUBTAB 1: AUTONOMOUS HUB & LOGS */}
        {activeSubTab === 'AUTONOMOUS_HUB' && (
          <div className="space-y-3">
            {/* UNIFIED MASTER BRAIN & ESCUDO VERDE PLUS CARD */}
            {unifiedVerdict && (
              <div className="bg-gradient-to-br from-[#071521] via-[#060f1a] to-[#08121d] p-3.5 rounded-lg border border-emerald-500/40 space-y-2.5 shadow-[0_0_18px_rgba(16,185,129,0.12)]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                  <div className="flex items-center gap-2">
                    <Brain className="w-4 h-4 text-emerald-400 animate-pulse" />
                    <span className="font-warfare text-xs font-bold text-white uppercase tracking-wider">
                      CEREBRO ÚNICO (5 MOTORES + ORÁCULO DIRECCIONAL)
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {onToggleGeminiVeto && (
                      <button
                        type="button"
                        onClick={() => {
                          tacticalAudio.playClick();
                          onToggleGeminiVeto();
                        }}
                        className={`px-2 py-0.5 rounded text-[10px] font-bold border cursor-pointer transition-colors ${
                          geminiVetoEnabled
                            ? 'bg-purple-950/90 text-purple-200 border-purple-500'
                            : 'bg-black/70 text-emerald-300 border-emerald-500/50 hover:border-emerald-400'
                        }`}
                        title="OFF = $0 consumo Gemini API (100% motor local). ON = consulta veto Gemini antes de disparar."
                      >
                        {geminiVetoEnabled ? 'VETO GEMINI: ON' : 'LOCAL $0 API · VETO OFF'}
                      </button>
                    )}

                    <span
                      className={`px-2.5 py-0.5 rounded font-extrabold text-[11px] border ${
                        unifiedVerdict.authorized && unifiedVerdict.action === 'LONG'
                          ? 'bg-emerald-950 text-emerald-300 border-emerald-500'
                          : unifiedVerdict.authorized && unifiedVerdict.action === 'SHORT'
                          ? 'bg-rose-950 text-rose-300 border-rose-500'
                          : 'bg-amber-950/70 text-amber-300 border-amber-600/60'
                      }`}
                    >
                      CONSENSO: {unifiedVerdict.action} · {unifiedVerdict.unifiedScore}% ({unifiedVerdict.alignedPillarsCount}/5 · +{unifiedVerdict.expectedValueR}R EV)
                    </span>

                    {unifiedVerdict.authorized && onExecuteUnified && (
                      <button
                        onClick={() => onExecuteUnified()}
                        disabled={!oracleData.gate.allowLong && !oracleData.gate.allowShort}
                        className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white font-bold text-[10px] uppercase cursor-pointer flex items-center gap-1"
                      >
                        <Zap className="w-3 h-3 fill-current" />
                        <span>DISPARAR CONSENSO</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* 5 Signal Engines Alignment Strip */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5 text-[10px]">
                  {unifiedVerdict.pillarVotes.map((pv) => (
                    <div
                      key={pv.pillar}
                      className="bg-black/60 p-2 rounded border border-slate-800/90"
                      title={pv.summary}
                    >
                      <span className="text-slate-400 block truncate text-[9px]">{pv.pillar}</span>
                      <span
                        className={`font-extrabold ${
                          pv.vote === 'LONG'
                            ? 'text-emerald-400'
                            : pv.vote === 'SHORT'
                            ? 'text-rose-400'
                            : 'text-slate-400'
                        }`}
                      >
                        {pv.vote}
                      </span>
                    </div>
                  ))}
                </div>

                {/* Oracle Gate & Unified 5x Sizing Strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-[10px]">
                  <div className="bg-black/60 border border-slate-800 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-400">COMPUERTA ORÁCULO (±0.30%):</span>
                    <span className="text-cyan-300 font-bold truncate">{unifiedVerdict.oracleGateReason}</span>
                  </div>
                  <div className="bg-black/60 border border-slate-800 rounded px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span className="text-slate-400">SIZING 5x ISOLATED:</span>
                    <span className={unifiedVerdict.sizing.allowed ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>
                      {unifiedVerdict.sizing.allowed
                        ? `Margen $${unifiedVerdict.sizing.marginUsd} · Nocional $${unifiedVerdict.sizing.notionalUsd} · Parciales ${unifiedVerdict.sizing.allowPartials ? 'ON' : 'OFF (<$30)'}`
                        : unifiedVerdict.sizing.reason}
                    </span>
                  </div>
                </div>

                {/* BTC Líder -> Alta Beta (ZEC-PERP), Volatilidad, TTL 5-10s & Anti-Top + Maker Post-Only */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-1.5 text-[10px]">
                  <div className="bg-black/60 border border-slate-800 rounded px-2.5 py-1.5">
                    <span className="text-slate-500 block text-[9px]">BTC LÍDER → ALTA BETA</span>
                    <span
                      className={`font-bold truncate block ${
                        unifiedVerdict.btcLeaderTrigger.leaderSweepType !== 'NONE'
                          ? 'text-amber-300'
                          : 'text-slate-300'
                      }`}
                    >
                      {unifiedVerdict.btcLeaderTrigger.leaderSweepType === 'NONE'
                        ? `En espera · Beta ${unifiedVerdict.btcLeaderTrigger.betaRatio}x`
                        : `${unifiedVerdict.btcLeaderTrigger.leaderSweepType} (${unifiedVerdict.btcLeaderTrigger.betaRatio}x)`}
                    </span>
                  </div>

                  <div className="bg-black/60 border border-slate-800 rounded px-2.5 py-1.5">
                    <span className="text-slate-500 block text-[9px]">RÉGIMEN VOLATILIDAD</span>
                    <span
                      className={`font-bold truncate block ${
                        unifiedVerdict.volatilityRegime.entryAuthorized
                          ? 'text-emerald-300'
                          : 'text-rose-300'
                      }`}
                      title={unifiedVerdict.volatilityRegime.reason}
                    >
                      {unifiedVerdict.volatilityRegime.regime} · ATR {unifiedVerdict.volatilityRegime.atrPct}%
                    </span>
                  </div>

                  <div className="bg-black/60 border border-slate-800 rounded px-2.5 py-1.5">
                    <span className="text-slate-500 block text-[9px]">CADUCIDAD TTL (5–10s)</span>
                    <span
                      className={`font-bold truncate block ${
                        unifiedVerdict.btcLeaderTrigger.isExpired ? 'text-rose-400' : 'text-cyan-300'
                      }`}
                    >
                      {unifiedVerdict.btcLeaderTrigger.isExpired
                        ? 'EXPIRED_TTL'
                        : `${(unifiedVerdict.btcLeaderTrigger.remainingMs / 1000).toFixed(0)}s / ${(unifiedVerdict.signalTtlMs / 1000).toFixed(0)}s VIGENTE`}
                    </span>
                  </div>

                  <div className="bg-black/60 border border-slate-800 rounded px-2.5 py-1.5">
                    <span className="text-slate-500 block text-[9px]">ANTI-TOP · MAKER ALO</span>
                    <span
                      className={`font-bold truncate block ${
                        unifiedVerdict.antiTop.passed ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                      title={unifiedVerdict.antiTop.reason}
                    >
                      {unifiedVerdict.antiTop.passed
                        ? `OK (${unifiedVerdict.antiTop.rangePositionPct}%) · Alo+cloid`
                        : `BLOQUEO (${unifiedVerdict.antiTop.rangePositionPct}%)`}
                    </span>
                  </div>
                </div>

                {/* Escudo Verde Plus Protection Status */}
                {shieldStatusMessage && (
                  <div className="bg-emerald-950/30 border border-emerald-500/40 rounded px-2.5 py-1.5 flex items-center gap-2 text-[11px] text-emerald-200">
                    <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>{shieldStatusMessage}</span>
                  </div>
                )}
              </div>
            )}

            {/* MOTOR 24/7 EN LA NUBE + WEBSOCKETS PERSISTENTES + REDUNDANCIA DE API */}
            <div className="bg-[#07121c] p-3.5 rounded-lg border border-cyan-500/40 space-y-2.5 shadow-[0_0_16px_rgba(6,182,212,0.1)]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div className="flex items-center gap-2">
                  <Radio className={`w-4 h-4 ${cloudTelemetry?.wsConnected ? 'text-emerald-400 animate-pulse' : 'text-amber-400'}`} />
                  <span className="font-warfare text-xs font-bold text-white uppercase tracking-wider">
                    MOTOR 24/7 EN LA NUBE · WEBSOCKET PERSISTENTE &amp; REDUNDANCIA API
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      cloudTelemetry?.wsConnected
                        ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/60'
                        : 'bg-amber-950/80 text-amber-300 border-amber-500/60'
                    }`}
                  >
                    {cloudTelemetry?.wsConnected ? 'WS L1 PERSISTENTE ON' : 'RECONECTANDO WS'}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                      cloudTelemetry?.armedState?.armed
                        ? 'bg-cyan-950 text-cyan-200 border-cyan-400 animate-pulse'
                        : 'bg-black/70 text-slate-400 border-slate-700'
                    }`}
                  >
                    {cloudTelemetry?.armedState?.armed ? 'CLOUD 24/7 ARMADO' : 'CLOUD 24/7 EN ESPERA'}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[10px]">
                <div className="bg-black/60 p-2 rounded border border-slate-800">
                  <span className="text-slate-500 block text-[9px]">RUTA ACTIVA / POOL</span>
                  <span className="text-cyan-300 font-bold block truncate">
                    {cloudTelemetry?.transport?.activeRoute || 'WS_PERSISTENT'}
                  </span>
                  <span className="text-slate-400 text-[9px]">
                    {cloudTelemetry?.transport?.infoEndpointsCount ?? 2} Info ·{' '}
                    {cloudTelemetry?.transport?.exchangeEndpointsCount ?? 2} Exch ·{' '}
                    {cloudTelemetry?.transport?.arbitrumRpcCount ?? 3} Arb RPC
                  </span>
                </div>

                <div className="bg-black/60 p-2 rounded border border-slate-800">
                  <span className="text-slate-500 block text-[9px]">FAILOVERS AUTOMÁTICOS</span>
                  <span className="text-white font-bold block">
                    {cloudTelemetry?.transport?.failoverCount ?? 0} conmutaciones
                  </span>
                  <span className="text-slate-400 text-[9px] truncate block">
                    {cloudTelemetry?.transport?.lastFailoverReason || 'Pool primario nominal'}
                  </span>
                </div>

                <div className="bg-black/60 p-2 rounded border border-slate-800">
                  <span className="text-slate-500 block text-[9px]">CAZA ALTA BETA</span>
                  <span className="text-amber-300 font-bold block">
                    BTC Líder → ZEC, SOL, HYPE
                  </span>
                  <span className="text-slate-400 text-[9px]">
                    ZEC Live: $
                    {cloudTelemetry?.triggersByCoin?.ZEC?.targetSymbol
                      ? (
                          (cloudTelemetry.candles15mByCoin?.ZEC?.slice(-1)[0]?.close ?? 0)
                        ).toFixed(2)
                      : 'Sincronizando'}
                  </span>
                </div>

                <div className="bg-black/60 p-2 rounded border border-slate-800">
                  <span className="text-slate-500 block text-[9px]">VENTANA TTL (5s–10s)</span>
                  <div className="flex items-center gap-1 mt-0.5">
                    {[5000, 6000, 8000, 10000].map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        onClick={() => {
                          tacticalAudio.playClick();
                          onChangeSignalTtlMs?.(ms);
                        }}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-bold cursor-pointer border ${
                          signalTtlMs === ms
                            ? 'bg-cyan-600 text-white border-cyan-400'
                            : 'bg-black/70 text-slate-400 border-slate-800 hover:text-white'
                        }`}
                      >
                        {ms / 1000}s
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <span className="text-[10px] text-slate-400">
                  La clave Agent L1 se mantiene solo en RAM volátil del servidor para disparo Post-Only (Alo) + cloid 24/7 sin polling.
                </span>

                <div className="flex items-center gap-2">
                  {cloudTelemetry?.armedState?.armed && onDisarmCloud ? (
                    <button
                      type="button"
                      disabled={isCloudBusy}
                      onClick={async () => {
                        setIsCloudBusy(true);
                        const r = await onDisarmCloud();
                        setCloudActionMsg({ ok: r.ok, text: r.message });
                        setIsCloudBusy(false);
                      }}
                      className="px-3 py-1.5 rounded bg-rose-700 hover:bg-rose-600 text-white font-bold text-[10px] uppercase cursor-pointer disabled:opacity-50"
                    >
                      DESARMAR MOTOR 24/7
                    </button>
                  ) : (
                    onArmCloud && (
                      <button
                        type="button"
                        disabled={isCloudBusy}
                        onClick={async () => {
                          if (!walletState.address || !walletState.agentWallet?.privateKey) {
                            onOpenVault?.();
                            setCloudActionMsg({
                              ok: false,
                              text: 'Autoriza tu Agent Wallet L1 en Bóveda Web3 antes de armar el motor 24/7.',
                            });
                            return;
                          }
                          setIsCloudBusy(true);
                          const r = await onArmCloud(signalTtlMs);
                          setCloudActionMsg({ ok: r.ok, text: r.message });
                          setIsCloudBusy(false);
                        }}
                        className="px-3 py-1.5 rounded bg-gradient-to-r from-cyan-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 text-white font-bold text-[10px] uppercase cursor-pointer disabled:opacity-50 flex items-center gap-1"
                      >
                        <Zap className="w-3 h-3 fill-current" />
                        <span>ARMAR MOTOR 24/7 EN LA NUBE (POST-ONLY)</span>
                      </button>
                    )
                  )}
                </div>
              </div>

              {cloudActionMsg && (
                <div
                  className={`px-2.5 py-1.5 rounded text-[10px] border ${
                    cloudActionMsg.ok
                      ? 'bg-emerald-950/60 border-emerald-500/50 text-emerald-300'
                      : 'bg-amber-950/60 border-amber-500/50 text-amber-200'
                  }`}
                >
                  {cloudActionMsg.text}
                </div>
              )}

              {cloudTelemetry && cloudTelemetry.executionLogs.length > 0 && (
                <div className="bg-black/70 border border-slate-800 rounded p-2 space-y-1 text-[10px]">
                  <span className="text-cyan-300 font-bold uppercase block">
                    EJECUCIONES CLOUD 24/7 RECIENTES (POST-ONLY Alo + cloid):
                  </span>
                  {cloudTelemetry.executionLogs.slice(0, 4).map((ex) => (
                    <div
                      key={ex.id}
                      className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-900 pt-1"
                    >
                      <span className="text-white font-bold">
                        {ex.symbol} {ex.side} {ex.leverage}x · ${ex.price.toFixed(2)}
                      </span>
                      <span className="text-cyan-400 font-mono">{ex.cloid.slice(0, 14)}...</span>
                      <span className={ex.status === 'EXECUTED' ? 'text-emerald-400' : 'text-amber-300'}>
                        {ex.mode} · {ex.routeUsed}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Last Autonomous AI Decision Card */}
            <div className="bg-[#091522] p-3.5 rounded-lg border border-cyan-500/40 space-y-2.5 shadow-[0_0_15px_rgba(6,182,212,0.1)]">
              <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                <div className="flex items-center gap-2">
                  <Cpu className="w-4 h-4 text-cyan-400 animate-pulse" />
                  <span className="font-warfare text-xs font-bold text-white uppercase tracking-wider">
                    ÚLTIMA DECISIÓN DE LA IA Y JUSTIFICACIÓN BÉLICA
                  </span>
                  <span className="text-[10px] px-2 py-0.2 rounded bg-cyan-950 border border-cyan-800 text-cyan-300">
                    {lastDecision ? new Date(lastDecision.timestamp).toLocaleTimeString('es-ES') : 'EN ESPERA'}
                  </span>
                </div>

                {lastDecision && (
                  <span
                    className={`font-warfare text-xs font-extrabold px-2.5 py-0.5 rounded border ${
                      lastDecision.action === 'LONG'
                        ? 'bg-emerald-950 text-emerald-300 border-emerald-500'
                        : lastDecision.action === 'SHORT'
                        ? 'bg-rose-950 text-rose-300 border-rose-500'
                        : 'bg-amber-950 text-amber-300 border-amber-600'
                    }`}
                  >
                    VEREDICTO: {lastDecision.action} ({lastDecision.confidence}%)
                  </span>
                )}
              </div>

              {lastDecision ? (
                <div className="space-y-2">
                  <div className="bg-black/60 p-2.5 rounded border border-slate-800/80 text-xs">
                    <p className="text-slate-200 italic leading-relaxed">
                      "{lastDecision.reasoning}"
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] pt-1">
                    <div className="bg-black/40 p-1.5 rounded border border-slate-900">
                      <span className="text-slate-500 block text-[10px]">ESTRATEGIA:</span>
                      <span className="text-cyan-300 font-bold">{lastDecision.strategy}</span>
                    </div>
                    <div className="bg-black/40 p-1.5 rounded border border-slate-900">
                      <span className="text-slate-500 block text-[10px]">ESTADO ORÁCULO:</span>
                      <span className="text-emerald-400 font-bold">{lastDecision.oracleStatus}</span>
                    </div>
                    <div className="bg-black/40 p-1.5 rounded border border-slate-900">
                      <span className="text-slate-500 block text-[10px]">RIESGO KELLY:</span>
                      <span className="text-amber-300 font-bold">{lastDecision.riskEvaluation}</span>
                    </div>
                    <div className="bg-black/40 p-1.5 rounded border border-slate-900">
                      <span className="text-slate-500 block text-[10px]">AMENAZA:</span>
                      <span className="text-white font-bold">{lastDecision.threatLevel}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3 text-center text-slate-500 text-xs">
                  Sin decisiones recientes. Active la autonomía de la IA para que el motor evalúe barridas de liquidez de forma continua.
                </div>
              )}
            </div>

            {/* Open Positions Managed by Sweep Hunter */}
            <div className="bg-black/60 p-3 rounded-lg border border-slate-800 space-y-2">
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-800 text-xs">
                <span className="font-warfare font-bold text-white uppercase flex items-center gap-1.5">
                  <Target className="w-4 h-4 text-cyan-400" />
                  POSICIONES ABIERTAS SUPERVISADAS ({activeHunterPositions.length})
                </span>
                <span className="text-slate-400 text-[11px]">
                  PnL No Realizado:{' '}
                  <strong className={currentUnrealizedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                    ${currentUnrealizedPnl.toFixed(2)} USDC
                  </strong>
                </span>
              </div>

              {activeHunterPositions.length > 0 ? (
                <div className="space-y-2">
                  {activeHunterPositions.map((pos) => (
                    <div
                      key={pos.id}
                      className="p-2.5 rounded bg-black/80 border border-slate-800/90 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`px-2 py-0.5 rounded font-extrabold text-[11px] ${
                            pos.side === 'LONG'
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-500'
                              : 'bg-rose-950 text-rose-300 border border-rose-500'
                          }`}
                        >
                          {pos.side} {pos.leverage}x
                        </span>
                        <div>
                          <span className="font-bold text-white">{pos.symbol}</span>
                          <span className="text-slate-400 text-[10px] block">
                            Entrada: ${pos.entryPrice.toFixed(2)} | Mark: ${pos.markPrice.toFixed(2)}
                          </span>
                        </div>
                      </div>

                      {/* TP & SL targets */}
                      <div className="text-[11px] space-y-0.5">
                        <div className="text-emerald-400">TP: ${pos.takeProfit?.toFixed(2) || 'Sin TP'}</div>
                        <div className="text-rose-400">SL: ${pos.stopLoss?.toFixed(2) || 'Sin SL'}</div>
                      </div>

                      {/* Realized / Unrealized PnL & Action */}
                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          <span
                            className={`font-warfare text-sm font-extrabold block ${
                              pos.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {pos.pnl >= 0 ? '+' : ''}${pos.pnl.toFixed(2)} ({pos.roe.toFixed(2)}%)
                          </span>
                          <span className="text-slate-500 text-[10px]">Margen: ${pos.margin} USDC</span>
                        </div>

                        <button
                          onClick={() => onClosePosition(pos.id)}
                          className="px-2.5 py-1 rounded bg-rose-950/80 hover:bg-rose-900 border border-rose-600 text-rose-300 text-[10px] font-bold cursor-pointer transition-colors"
                        >
                          CERRAR AHORA
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-slate-500 text-xs py-2 text-center italic">
                  No hay posiciones abiertas en este momento. La IA entrará cuando detecte una barrida con confluencia y el Oráculo lo autorice.
                </p>
              )}
            </div>

            {/* Executed Trades History Table */}
            <div className="bg-black/60 p-3 rounded-lg border border-slate-800 space-y-2">
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-800 text-xs">
                <span className="font-warfare font-bold text-white uppercase flex items-center gap-1.5">
                  <History className="w-4 h-4 text-amber-400" />
                  HISTORIAL DE OPERACIONES AUTÓNOMAS ({tradeLogs.length})
                </span>
                <span className="text-[10px] text-slate-500">Últimos disparos de la IA</span>
              </div>

              {tradeLogs.length > 0 ? (
                <div className="overflow-x-auto max-h-56">
                  <table className="w-full text-left text-[11px] font-mono-military">
                    <thead className="bg-[#08121d] text-slate-400 text-[10px] uppercase">
                      <tr>
                        <th className="p-2">Hora</th>
                        <th className="p-2">Activo</th>
                        <th className="p-2">Lado</th>
                        <th className="p-2">Entrada</th>
                        <th className="p-2">Salida</th>
                        <th className="p-2">TP / SL</th>
                        <th className="p-2">PnL</th>
                        <th className="p-2">Estado</th>
                        <th className="p-2">Estrategia</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {tradeLogs.map((log) => (
                        <tr key={log.id} className="hover:bg-cyan-950/20 transition-colors">
                          <td className="p-2 text-slate-400">
                            {new Date(log.timestamp).toLocaleTimeString('es-ES')}
                          </td>
                          <td className="p-2 font-bold text-white">{log.symbol}</td>
                          <td className="p-2 font-bold">
                            <span
                              className={`px-1.5 py-0.2 rounded text-[10px] ${
                                log.side === 'LONG'
                                  ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                                  : 'bg-rose-950 text-rose-400 border border-rose-800'
                              }`}
                            >
                              {log.side} {log.leverage}x
                            </span>
                          </td>
                          <td className="p-2 text-slate-300">${log.entryPrice.toFixed(2)}</td>
                          <td className="p-2 text-slate-300">
                            {log.exitPrice ? `$${log.exitPrice.toFixed(2)}` : '—'}
                          </td>
                          <td className="p-2 text-[10px] text-slate-400">
                            ${log.takeProfit.toFixed(0)} / ${log.stopLoss.toFixed(0)}
                          </td>
                          <td className="p-2 font-bold font-mono">
                            {log.pnl !== undefined ? (
                              <span className={log.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                                {log.pnl >= 0 ? '+' : ''}${log.pnl.toFixed(2)}
                              </span>
                            ) : (
                              <span className="text-amber-400">EN CURSO</span>
                            )}
                          </td>
                          <td className="p-2 text-[10px]">
                            {log.status === 'OPEN' && (
                              <span className="text-cyan-300 font-bold">ABIERTA</span>
                            )}
                            {log.status === 'CLOSED_TP' && (
                              <span className="text-emerald-400 font-bold">TP ALCANZADO</span>
                            )}
                            {log.status === 'CLOSED_SL' && (
                              <span className="text-rose-400 font-bold">SL EJECUTADO</span>
                            )}
                            {log.status === 'CLOSED_MANUAL' && (
                              <span className="text-slate-400">CIERRE MANUAL</span>
                            )}
                          </td>
                          <td className="p-2 text-[10px] text-slate-400 truncate max-w-xs" title={log.reason}>
                            {log.strategyUsed}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="text-slate-500 text-xs py-3 text-center italic">
                  Aún no se han ejecutado operaciones en esta sesión.
                </p>
              )}
            </div>

            {/* Live Exchange Connection Actions */}
            <div className="bg-[#091522] p-3 rounded-lg border border-cyan-800/60 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <span className="font-warfare font-bold text-white uppercase block">
                  ENLACE REAL ON-CHAIN HYPERLIQUID L1 (SIN SIMULACIÓN)
                </span>
                <span className="text-[11px] text-slate-400">
                  La autonomía solo dispara órdenes reales firmadas con tu Agent Wallet cuando hay saldo USDC real en Hyperliquid.
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {onOpenVault && (
                  <button
                    onClick={() => {
                      tacticalAudio.playClick();
                      onOpenVault();
                    }}
                    className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-black font-bold text-xs uppercase cursor-pointer transition-all flex items-center gap-1"
                  >
                    <Key className="w-3.5 h-3.5" />
                    <span>WALLET / AGENT & VERIFICAR</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* SUBTAB 2: AI ADAPTIVE MEMORY & LEARNING */}
        {activeSubTab === 'AI_MEMORY' && learningProfile && (
          <div className="space-y-3">
            {/* KPI Overview Strip */}
            <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
              <div className="bg-[#091522] p-3 rounded border border-purple-500/40">
                <span className="text-[10px] text-slate-400 block">TRADES APRENDIDOS</span>
                <span className="text-lg font-extrabold text-white">
                  {learningProfile.closedTradesCount}
                </span>
                <span className="text-[10px] text-slate-500 block">
                  ({learningProfile.totalTradesRecorded} totales)
                </span>
              </div>

              <div className="bg-[#091522] p-3 rounded border border-slate-800">
                <span className="text-[10px] text-slate-400 block">WIN RATE MEMORIA</span>
                <span
                  className={`text-lg font-extrabold ${
                    learningProfile.winRatePct >= 50 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {learningProfile.winRatePct}%
                </span>
                <span className="text-[10px] text-slate-500 block">
                  {learningProfile.wins}W / {learningProfile.losses}L
                </span>
              </div>

              <div className="bg-[#091522] p-3 rounded border border-slate-800">
                <span className="text-[10px] text-slate-400 block">PROFIT FACTOR</span>
                <span className="text-lg font-extrabold text-cyan-300">
                  {learningProfile.profitFactor.toFixed(2)}
                </span>
                <span className="text-[10px] text-slate-500 block">Ratio Ganancia/Pérdida</span>
              </div>

              <div className="bg-[#091522] p-3 rounded border border-slate-800">
                <span className="text-[10px] text-slate-400 block">PNL APRENDIDO</span>
                <span
                  className={`text-lg font-extrabold ${
                    learningProfile.totalLearnedPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {learningProfile.totalLearnedPnl >= 0 ? '+' : ''}$
                  {learningProfile.totalLearnedPnl.toFixed(2)}
                </span>
                <span className="text-[10px] text-slate-500 block">USDC Netos</span>
              </div>

              <div className="bg-[#091522] p-3 rounded border border-slate-800">
                <span className="text-[10px] text-slate-400 block">RACHA PÉRDIDAS</span>
                <span
                  className={`text-lg font-extrabold ${
                    learningProfile.consecutiveLosses >= 2 ? 'text-rose-400 animate-pulse' : 'text-slate-200'
                  }`}
                >
                  {learningProfile.consecutiveLosses}
                </span>
                <span className="text-[10px] text-slate-500 block">Activa defensa automática</span>
              </div>
            </div>

            {/* Active Calibrated Parameters */}
            <div className="bg-[#07101a] p-3.5 rounded-lg border border-cyan-800/70 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div className="flex items-center gap-2">
                  <Brain className="w-4 h-4 text-purple-400" />
                  <span className="font-warfare text-xs font-bold text-white uppercase">
                    PARÁMETROS DE AUTONOMÍA AUTO-CALIBRADOS POR LA IA
                  </span>
                </div>

                {onResetMemory && (
                  <div className="flex items-center gap-2">
                    {confirmResetMemory ? (
                      <>
                        <button
                          onClick={() => {
                            onResetMemory();
                            setConfirmResetMemory(false);
                          }}
                          className="px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-500 text-white text-[10px] font-bold cursor-pointer"
                        >
                          CONFIRMAR REINICIO
                        </button>
                        <button
                          onClick={() => setConfirmResetMemory(false)}
                          className="px-2 py-1 rounded bg-slate-800 text-slate-300 text-[10px] cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        onClick={() => setConfirmResetMemory(true)}
                        className="px-2.5 py-1 rounded bg-black/70 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-500/60 text-slate-300 hover:text-rose-300 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reiniciar Memoria</span>
                      </button>
                    )}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-black/60 p-2.5 rounded border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">MECHA MÍNIMA EXIGIDA</span>
                  <span className="text-sm font-extrabold text-cyan-300">
                    ≥ {Math.round(learningProfile.adaptiveMinWickRatio * 100)}%
                  </span>
                </div>
                <div className="bg-black/60 p-2.5 rounded border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">CONFIANZA GEMINI MÍN.</span>
                  <span className="text-sm font-extrabold text-purple-300">
                    ≥ {learningProfile.adaptiveMinConfidence}%
                  </span>
                </div>
                <div className="bg-black/60 p-2.5 rounded border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">TOPE APALANCAMIENTO</span>
                  <span className="text-sm font-extrabold text-amber-300">
                    Máx {Math.min(5, learningProfile.adaptiveLeverageCap)}x ISOLATED
                  </span>
                </div>
                <div className="bg-black/60 p-2.5 rounded border border-slate-800">
                  <span className="text-[10px] text-slate-400 block">FACTOR KELLY</span>
                  <span className="text-sm font-extrabold text-emerald-300">
                    {learningProfile.closedTradesCount < 20
                      ? 'KELLY 1/2 (50%)'
                      : `${Math.round(learningProfile.kellyScaleFactor * 100)}% Calibrado`}
                  </span>
                </div>
              </div>

              {/* Learned Insights List */}
              <div className="bg-black/50 p-2.5 rounded border border-slate-800/80 space-y-1 text-[11px]">
                <span className="text-[10px] text-purple-300 font-bold uppercase block">
                  CONCLUSIONES EXTRAÍDAS DE TUS TRADES:
                </span>
                {learningProfile.learnedInsights.map((insight, idx) => (
                  <p key={idx} className="text-slate-300 leading-relaxed">
                    • {insight}
                  </p>
                ))}
              </div>
            </div>

            {/* Strategy & Asset/Side Weightings */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="bg-black/60 p-3 rounded border border-slate-800 space-y-2">
                <span className="font-warfare font-bold text-white uppercase text-[11px] block border-b border-slate-800 pb-1.5">
                  RENDIMIENTO POR ESTRATEGIA / BARRIDA
                </span>
                {learningProfile.strategyStats.length > 0 ? (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {learningProfile.strategyStats.map((st) => (
                      <div
                        key={st.key}
                        className="p-2 rounded bg-[#091522] border border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-white block truncate">{st.key}</span>
                          <span className="text-[10px] text-slate-400">
                            {st.trades} trades · WR {st.winRate}% · Peso {st.weightMultiplier}x
                          </span>
                        </div>
                        <div className="text-right shrink-0">
                          <span
                            className={`font-bold block ${
                              st.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {st.totalPnl >= 0 ? '+' : ''}${st.totalPnl.toFixed(2)}
                          </span>
                          <span
                            className={`text-[9px] px-1.5 py-0.2 rounded font-bold border ${
                              st.verdict === 'REFORZADA'
                                ? 'bg-emerald-950 text-emerald-300 border-emerald-500/60'
                                : st.verdict === 'PENALIZADA'
                                ? 'bg-rose-950 text-rose-300 border-rose-500/60'
                                : 'bg-slate-900 text-slate-400 border-slate-700'
                            }`}
                          >
                            {st.verdict}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500 text-[11px] italic py-3 text-center">
                    Cierra operaciones (TP, SL o cierre manual) para que la IA evalúe y refuerce cada tipo de barrida.
                  </p>
                )}
              </div>

              <div className="bg-black/60 p-3 rounded border border-slate-800 space-y-2">
                <span className="font-warfare font-bold text-white uppercase text-[11px] block border-b border-slate-800 pb-1.5">
                  RENDIMIENTO POR ACTIVO Y DIRECCIÓN
                </span>
                {learningProfile.symbolSideStats.length > 0 ? (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {learningProfile.symbolSideStats.map((st) => (
                      <div
                        key={st.key}
                        className="p-2 rounded bg-[#091522] border border-slate-800 flex items-center justify-between gap-2 text-[11px]"
                      >
                        <div>
                          <span className="font-bold text-white block">{st.key}</span>
                          <span className="text-[10px] text-slate-400">
                            {st.wins}W / {st.losses}L · WR {st.winRate}% · Peso {st.weightMultiplier}x
                          </span>
                        </div>
                        <div className="text-right">
                          <span
                            className={`font-bold block ${
                              st.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {st.totalPnl >= 0 ? '+' : ''}${st.totalPnl.toFixed(2)}
                          </span>
                          <span
                            className={`text-[9px] px-1.5 py-0.2 rounded font-bold border ${
                              st.verdict === 'REFORZADA'
                                ? 'bg-emerald-950 text-emerald-300 border-emerald-500/60'
                                : st.verdict === 'PENALIZADA'
                                ? 'bg-rose-950 text-rose-300 border-rose-500/60'
                                : 'bg-slate-900 text-slate-400 border-slate-700'
                            }`}
                          >
                            {st.verdict}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-slate-500 text-[11px] italic py-3 text-center">
                    Sin historial por par aún. Toda operación manual o autónoma se guarda permanentemente en el servidor.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* SUBTAB 2: RADAR DE BARRIDAS EN VIVO */}
        {activeSubTab === 'RADAR_SCAN' && (
          <div className="space-y-3">
            {/* Matriz en vivo: BTC Líder -> Alta Beta (ZEC-PERP, SOL-PERP, HYPE-PERP) */}
            <div className="bg-[#07121c] p-3 rounded-lg border border-cyan-800/70 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
                <span className="font-warfare text-xs font-bold text-white uppercase flex items-center gap-1.5">
                  <Activity className="w-4 h-4 text-cyan-400" />
                  CAZA DE BARRIDAS: BTC LÍDER → PERPETUOS DE ALTA BETA (ZEC / SOL / HYPE)
                </span>
                <span className="text-[10px] text-cyan-300 font-mono">
                  TTL {(signalTtlMs / 1000).toFixed(0)}s · Post-Only (Alo) + cloid
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-[10px]">
                {ARES_RISK_CONFIG.highBetaCoins.map((coin) => {
                  const trig = cloudTelemetry?.triggersByCoin?.[coin];
                  const vol = cloudTelemetry?.volatilityByCoin?.[coin] || trig?.volatilityRegime;
                  return (
                    <div
                      key={coin}
                      className={`p-2.5 rounded border ${
                        trig?.authorized
                          ? 'bg-emerald-950/35 border-emerald-500'
                          : 'bg-black/60 border-slate-800'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-bold text-white text-xs">{coin}-PERP</span>
                        <span
                          className={`px-1.5 py-0.2 rounded font-bold text-[9px] ${
                            trig?.authorized
                              ? 'bg-emerald-600 text-white'
                              : trig?.isExpired
                              ? 'bg-rose-950 text-rose-300 border border-rose-600'
                              : 'bg-slate-900 text-slate-300 border border-slate-700'
                          }`}
                        >
                          {trig?.authorized
                            ? `DISPARO ${trig.side}`
                            : trig?.isExpired
                            ? 'EXPIRED_TTL'
                            : vol?.regime || 'CALIBRANDO'}
                        </span>
                      </div>
                      <div className="space-y-0.5 text-slate-300">
                        <div className="flex justify-between">
                          <span className="text-slate-500">BTC Líder:</span>
                          <span className="font-bold">{trig?.leaderSweepType || 'NONE'}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Beta Relativa / ATR:</span>
                          <span className="text-cyan-300 font-bold">
                            {trig?.betaRatio ?? 1.45}x · {vol?.atrPct ?? 0}%
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Anti-Top / TTL:</span>
                          <span className={trig?.antiTop?.passed === false ? 'text-amber-300 font-bold' : 'text-emerald-300'}>
                            {trig?.antiTop ? `${trig.antiTop.rangePositionPct}%` : 'OK'} ·{' '}
                            {trig ? `${(trig.remainingMs / 1000).toFixed(0)}s` : `${signalTtlMs / 1000}s`}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* 1. Liquidity Sweep */}
              <div
                className={`p-3 rounded-lg border flex flex-col justify-between ${
                  sweepSignal.type === 'SSL_SWEEP_BULLISH'
                    ? 'bg-emerald-950/30 border-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                    : sweepSignal.type === 'BSL_SWEEP_BEARISH'
                    ? 'bg-rose-950/30 border-rose-500 shadow-[0_0_12px_rgba(244,63,94,0.2)]'
                    : 'bg-black/50 border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between text-[10px] mb-1">
                    <span className="text-slate-400">MÓDULO 01</span>
                    <span
                      className={`font-bold px-1.5 py-0.2 rounded text-[9px] ${
                        sweepSignal.type !== 'NONE'
                          ? 'bg-amber-500 text-black animate-pulse'
                          : 'bg-black text-slate-500 border border-slate-800'
                      }`}
                    >
                      {sweepSignal.type !== 'NONE' ? 'BARRIDA ACTIVA' : 'EN ESPERA'}
                    </span>
                  </div>
                  <h3 className="font-warfare text-sm font-bold text-white mb-1.5">
                    BARRIDA DE LIQUIDEZ (SWEEP)
                  </h3>
                  <p className="text-[11px] text-slate-300 mb-2 leading-relaxed">
                    {sweepSignal.description}
                  </p>
                  <div className="bg-black/60 p-2 rounded text-[10px] space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span className="text-slate-500">NIVEL SWING:</span>
                      <span className="font-bold text-white">${sweepSignal.levelPrice.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">RATIO MECHA:</span>
                      <span className="font-bold text-cyan-300">{Math.round(sweepSignal.wickRatio * 100)}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">VOLUMEN:</span>
                      <span className="font-bold text-amber-400">{sweepSignal.volumeMultiplier}x SMA20</span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2 border-t border-slate-800 flex items-center justify-between">
                  <span className="text-[10px] text-slate-400">CONFLUENCIA:</span>
                  <span className="font-extrabold text-sm text-cyan-300">{sweepSignal.confidenceScore}%</span>
                </div>
              </div>

              {/* 2. False Breakout SFP */}
              <div
                className={`p-3 rounded-lg border flex flex-col justify-between ${
                  falseBreakoutSignal.status === 'FALSE_BREAKOUT_BULL_TRAP'
                    ? 'bg-rose-950/30 border-rose-500 shadow-[0_0_12px_rgba(244,63,94,0.2)]'
                    : falseBreakoutSignal.status === 'FALSE_BREAKOUT_BEAR_TRAP'
                    ? 'bg-emerald-950/30 border-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                    : 'bg-black/50 border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between text-[10px] mb-1">
                    <span className="text-slate-400">MÓDULO 02</span>
                    <span
                      className={`font-bold px-1.5 py-0.2 rounded text-[9px] ${
                        falseBreakoutSignal.status !== 'NONE'
                          ? 'bg-rose-500 text-white animate-pulse'
                          : 'bg-black text-slate-500 border border-slate-800'
                      }`}
                    >
                      {falseBreakoutSignal.status !== 'NONE' ? 'TRAMPA SFP DETECTADA' : 'SIN TRAMPA'}
                    </span>
                  </div>
                  <h3 className="font-warfare text-sm font-bold text-white mb-1.5">
                    RUPTURA FALSA (SFP / TRAP)
                  </h3>
                  <p className="text-[11px] text-slate-300 mb-2 leading-relaxed">
                    {falseBreakoutSignal.description}
                  </p>
                  <div className="bg-black/60 p-2 rounded text-[10px] space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span className="text-slate-500">PENETRACIÓN:</span>
                      <span className="font-bold text-amber-300">+{falseBreakoutSignal.penetrationPct}%</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">DIVERGENCIA CVD:</span>
                      <span className="font-bold text-cyan-300">
                        {falseBreakoutSignal.deltaDivergenceDetected ? 'SÍ (CONFIRMADA)' : 'NEUTRA'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2 border-t border-slate-800 flex items-center justify-between">
                  <span className="text-[10px] text-slate-400">SCORE SFP:</span>
                  <span className="font-extrabold text-sm text-cyan-300">{falseBreakoutSignal.confidenceScore}%</span>
                </div>
              </div>

              {/* 3. Inducement Trap */}
              <div
                className={`p-3 rounded-lg border flex flex-col justify-between ${
                  fakeSweepSignal.isTrap
                    ? 'bg-amber-950/40 border-amber-500 shadow-[0_0_12px_rgba(245,158,11,0.25)]'
                    : 'bg-black/50 border-slate-800'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between text-[10px] mb-1">
                    <span className="text-slate-400">MÓDULO 03</span>
                    <span
                      className={`font-bold px-1.5 py-0.2 rounded text-[9px] ${
                        fakeSweepSignal.isTrap
                          ? 'bg-amber-500 text-black font-extrabold animate-pulse'
                          : 'bg-emerald-950 text-emerald-400 border border-emerald-900'
                      }`}
                    >
                      {fakeSweepSignal.isTrap ? 'CEBO ACTIVO' : 'ESTRUCTURA LIMPIA'}
                    </span>
                  </div>
                  <h3 className="font-warfare text-sm font-bold text-white mb-1.5">
                    BARRIDA FALSA (INDUCEMENT)
                  </h3>
                  <p className="text-[11px] text-slate-300 mb-2 leading-relaxed">
                    {fakeSweepSignal.description}
                  </p>
                  <div className="bg-black/60 p-2 rounded text-[10px] space-y-1 text-slate-300">
                    <div className="flex justify-between">
                      <span className="text-slate-500">POOL MACRO:</span>
                      <span className="font-bold text-rose-400">${fakeSweepSignal.majorPoolPrice.toFixed(2)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500">DISTANCIA / UMBRAL ({activeAsset.symbol}):</span>
                      <span className="font-bold text-amber-300">
                        {fakeSweepSignal.distanceToMajorPoolPct}% / {fakeSweepSignal.inducementThresholdPct}%
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-3 pt-2 border-t border-slate-800 flex items-center justify-between">
                  <span className="text-[10px] text-slate-400">ACCIÓN:</span>
                  <span className={`text-[10px] font-bold ${fakeSweepSignal.isTrap ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {fakeSweepSignal.isTrap ? 'BLOQUEO ACTIVO' : 'LIMPIO'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SUBTAB 3: FÓRMULAS & REGLAS */}
        {activeSubTab === 'MATH_FORMULAS' && (
          <div className="space-y-4">
            <div className="bg-black/60 p-4 rounded border border-cyan-800/60 space-y-3">
              <h3 className="font-warfare text-sm font-bold text-cyan-300 uppercase flex items-center gap-2">
                <Calculator className="w-4 h-4 text-cyan-400" />
                FÓRMULAS MATEMÁTICAS Y REGLAS DE SEGURIDAD OBLIGATORIAS
              </h3>
              <p className="text-slate-300 text-xs leading-relaxed">
                El módulo Sweep Hunter funciona mediante reglas deterministas inviolables sobre 15m en la whitelist (BTC Líder → ZEC, SOL, HYPE, ETH):
              </p>

              {/* Security Rules Box */}
              <div className="bg-[#091522] p-3 rounded border border-rose-500/40 space-y-2">
                <span className="font-bold text-rose-400 text-xs flex items-center gap-1.5">
                  <Shield className="w-4 h-4" />
                  REGLAS DE SEGURIDAD INMUTABLES (NO ANULABLES POR GEMINI):
                </span>
                <ul className="list-disc list-inside text-[11px] text-slate-300 space-y-1">
                  <li><strong>CAZA BTC LÍDER → ALTA BETA:</strong> Las barridas SSL/BSL o SFP en BTC actúan como disparador hacia perpetuos de alta beta (ZEC-PERP, SOL-PERP, HYPE-PERP).</li>
                  <li><strong>RÉGIMEN DE VOLATILIDAD:</strong> Evalúa ATR%, ancho de Bandas de Bollinger y expansión antes de autorizar entradas (bloquea COMPRESSED y EXTREME_CHAOS).</li>
                  <li><strong>CADUCIDAD TTL (5–10s) + ANTI-TOP:</strong> Descarta señales tardías tras 5–10s (EXPIRED_TTL) y bloquea compras en el 14% superior o ventas en el 14% inferior del rango.</li>
                  <li><strong>POST-ONLY MAKER (Alo) + CLOID:</strong> Ejecución nativa Post-Only en bestBid/bestAsk con identificador hex de 128 bits (cloid) para impedir órdenes duplicadas.</li>
                  <li><strong>CLOUD 24/7 + REDUNDANCIA API:</strong> WebSockets persistentes con ping cada 20s y pool redundante de endpoints (WS Post ↔ REST Primario/Backup ↔ 3 Arbitrum RPC).</li>
                  <li><strong>BTC 1H DIRECCIONAL (±0.30%) &amp; DATA_STALE:</strong> ≤ -0.30% pausa LONG (salvo SSL Sweep), ≥ +0.30% pausa SHORT (salvo BSL Sweep); DATA_STALE congela todo.</li>
                  <li><strong>SIZING &amp; ESCUDO VERDE PLUS:</strong> Máx 5x ISOLATED · Kelly 1/2 (&lt; 20 trades) · Mín nocional $11.50 · BE +1.0R (+0.15% fees) · Trailing +1.5R (0.8R) · Parciales 50% solo si nocional ≥ $30.</li>
                </ul>
              </div>

              {/* Math Formulas Box */}
              <div className="bg-[#091522] p-3 rounded border border-slate-800 space-y-2">
                <span className="font-bold text-emerald-400 text-xs">
                  CÁLCULO SIMÉTRICO DE BARRIDA (SSL LONG / BSL SHORT):
                </span>
                <pre className="bg-black/80 p-2.5 rounded text-[11px] text-cyan-200 font-mono overflow-x-auto">
{`SSL Sweep (Compra): Low[t] < SwingLow && Close[t] > SwingLow && LowerWick/Range >= 0.40
BSL Sweep (Corto):  High[t] > SwingHigh && Close[t] < SwingHigh && UpperWick/Range >= 0.40
Volumen requerido:  Volume[t] > 1.5 * SMA(Volume, 20) | TTL Signal: 5000..10000 ms`}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
