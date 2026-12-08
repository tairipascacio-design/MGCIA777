import React, { useState, useEffect, useCallback } from 'react';
import {
  Power,
  OctagonAlert,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Activity,
  Lock,
} from 'lucide-react';
import {
  CircuitBreakerResult,
  ExecutionQualityResult,
  ReconciliationReport,
  RiskEngineLimits,
} from '../services/proBotRiskEngine';
import {
  BotProLiveConnectionsPanel,
  LiveDiagnosticsReport,
} from './BotProLiveConnectionsPanel';
import {
  BotProSecurityAlertsPanel,
  BotProClientCredential,
  BotProClientAlerts,
  BotProClientLicense,
} from './BotProSecurityAlertsPanel';
import { safeReadJson } from '../utils/safeFetch';
import { tacticalAudio } from '../utils/audio';

const DEFAULT_ALERTS: BotProClientAlerts = {
  provider: 'DISCORD',
  enabled: false,
  notifyOnOpen: true,
  notifyOnClose: true,
  notifyOnCircuitBreaker: true,
  notifyOnApiError: true,
  maskedTarget: '',
  telegramChatId: '',
  configured: false,
};

const DEFAULT_LICENSE: BotProClientLicense = {
  tier: 'PRO',
  status: 'ACTIVE',
  licenseKey: 'ARES-PRO-L1-LIVE',
  workerContainerId: 'worker-hl-l1',
  isolatedWorkerStatus: 'RUNNING',
  activatedAt: Date.now(),
  paymentProvider: 'On-Chain L1',
};

interface UnifiedL1CommandBarProps {
  isMasterEngineRunning: boolean;
  onToggleMasterEngine: () => void;
  onKillSwitch: () => Promise<number>;
  onReconcileOms: () => void;
  onSyncWallet: () => Promise<void>;
  walletAddress: string | null;
  agentAuthorized: boolean;
  liveEquityUsd: number;
  openPositionsCount: number;
  circuitBreaker: CircuitBreakerResult;
  riskLimits: RiskEngineLimits;
  executionQuality: ExecutionQualityResult;
  omsReport: ReconciliationReport | null;
  lastOmsSyncAt: number | null;
  isReconnecting: boolean;
  onPushAlert: (type: 'error' | 'success', message: string) => void;
}

export const UnifiedL1CommandBar: React.FC<UnifiedL1CommandBarProps> = ({
  isMasterEngineRunning,
  onToggleMasterEngine,
  onKillSwitch,
  onReconcileOms,
  onSyncWallet,
  walletAddress,
  agentAuthorized,
  liveEquityUsd,
  openPositionsCount,
  circuitBreaker,
  riskLimits,
  executionQuality,
  omsReport,
  lastOmsSyncAt,
  isReconnecting,
  onPushAlert,
}) => {
  const [drawerOpen, setDrawerOpen] = useState<'NONE' | 'CONNECTIONS' | 'VAULT'>('NONE');
  const [killBusy, setKillBusy] = useState(false);
  const [diagnostics, setDiagnostics] = useState<LiveDiagnosticsReport | null>(null);
  const [loadingDiagnostics, setLoadingDiagnostics] = useState(false);
  const [reconnectingWs, setReconnectingWs] = useState(false);
  const [syncingWallet, setSyncingWallet] = useState(false);

  const [credential, setCredential] = useState<BotProClientCredential | null>(null);
  const [alertChannel, setAlertChannel] = useState<BotProClientAlerts>(DEFAULT_ALERTS);
  const [license, setLicense] = useState<BotProClientLicense>(DEFAULT_LICENSE);

  const runLiveDiagnostics = useCallback(async () => {
    setLoadingDiagnostics(true);
    try {
      const res = await fetch('/api/bot-pro/live-diagnostics', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ walletAddress: walletAddress || undefined }),
      });
      const data = await safeReadJson(res, 'Live Diagnostics');
      if (res.ok && data?.channels) {
        setDiagnostics(data as LiveDiagnosticsReport);
      }
    } catch {
      // Non-fatal probe failure; banner shows truthful state
    } finally {
      setLoadingDiagnostics(false);
    }
  }, [walletAddress]);

  useEffect(() => {
    runLiveDiagnostics();
  }, [runLiveDiagnostics]);

  useEffect(() => {
    if (drawerOpen !== 'VAULT') return;
    fetch('/api/bot-pro/state')
      .then(async (r) => (r.ok ? await safeReadJson(r, 'Bot Pro State') : null))
      .then((data) => {
        if (!data) return;
        if (data.credential) setCredential(data.credential);
        if (data.alerts) setAlertChannel(data.alerts);
        if (data.license) setLicense(data.license);
      })
      .catch(() => {});
  }, [drawerOpen]);

  const handleReconnectWs = async () => {
    setReconnectingWs(true);
    try {
      await fetch('/api/bot-pro/ws-reconnect', { method: 'POST' });
      await runLiveDiagnostics();
      onPushAlert('success', 'WebSocket L1 24/7 reconectado y verificado.');
    } catch (e: any) {
      onPushAlert('error', e?.message || 'Error reconectando WebSocket L1.');
    } finally {
      setReconnectingWs(false);
    }
  };

  const handleSyncWalletClick = async () => {
    setSyncingWallet(true);
    try {
      await onSyncWallet();
      await runLiveDiagnostics();
    } finally {
      setSyncingWallet(false);
    }
  };

  const connectedChannels = diagnostics ? diagnostics.channels.filter((c) => c.ok).length : 0;
  const totalChannels = diagnostics ? diagnostics.channels.length : 5;
  const omsHealthy = omsReport ? omsReport.healthy : true;

  return (
    <div className="bg-[#060d16] border border-cyan-900/60 rounded px-3 py-2 space-y-2">
      {/* Row 1: Single Master Power Switch + Kill Switch + OMS + Collapsible Live Connections Indicator */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* SINGLE MASTER SWITCH */}
          <button
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              onToggleMasterEngine();
            }}
            className={`px-3.5 py-1.5 rounded font-warfare font-extrabold text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer transition-all whitespace-nowrap ${
              isMasterEngineRunning
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.4)]'
                : 'bg-cyan-700 hover:bg-cyan-600 text-white border border-cyan-400/70'
            }`}
            title="Switch maestro único: CEREBRO ÚNICO ARES-X -> Circuit Breakers L1 -> Motor Hyperliquid L1 (Post-Only ALO)"
          >
            <Power className={`w-3.5 h-3.5 ${isMasterEngineRunning ? 'animate-pulse' : ''}`} />
            <span>{isMasterEngineRunning ? 'DETENER ARES-X L1' : 'INICIAR ARES-X L1'}</span>
          </button>

          {/* SINGLE KILL SWITCH */}
          <button
            type="button"
            disabled={killBusy}
            onClick={async () => {
              tacticalAudio.playKlaxon();
              setKillBusy(true);
              try {
                await onKillSwitch();
              } finally {
                setKillBusy(false);
              }
            }}
            className="px-3 py-1.5 rounded bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white font-warfare font-bold text-xs uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            title="Cancela todas las órdenes abiertas y cierra todas las posiciones reales on-chain en Hyperliquid L1"
          >
            <OctagonAlert className="w-3.5 h-3.5" />
            <span>{killBusy ? 'LIQUIDANDO L1...' : 'Kill Switch (Cerrar Todo)'}</span>
          </button>

          {/* OMS 45s RECONCILE BUTTON */}
          <button
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              onReconcileOms();
            }}
            className={`px-2.5 py-1.5 rounded border text-[11px] font-mono-military font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              omsHealthy
                ? 'bg-[#091320] hover:bg-slate-800 border-slate-700 text-slate-200'
                : 'bg-amber-950/70 hover:bg-amber-900/70 border-amber-500/70 text-amber-200'
            }`}
            title="Reconciliación OMS on-chain cada 45s: valida triggers TP/SL reduceOnly y detecta órdenes huérfanas"
          >
            <RefreshCw className="w-3 h-3 text-cyan-400" />
            <span>
              OMS 45s
              {lastOmsSyncAt
                ? ` · ${new Date(lastOmsSyncAt).toLocaleTimeString('es-ES', { hour12: false })}`
                : ''}
            </span>
          </button>
        </div>

        {/* Right: Compact Collapsible Live Connections Indicator + Vault/Alerts */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setDrawerOpen((prev) => (prev === 'CONNECTIONS' ? 'NONE' : 'CONNECTIONS'))
            }
            aria-expanded={drawerOpen === 'CONNECTIONS'}
            className={`px-2.5 py-1.5 rounded border text-[11px] font-mono-military font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
              drawerOpen === 'CONNECTIONS'
                ? 'bg-cyan-950/90 border-cyan-500 text-cyan-200'
                : diagnostics?.coreHealthy
                ? 'bg-[#08131e] hover:bg-slate-900 border-emerald-600/50 text-emerald-300'
                : 'bg-[#08131e] hover:bg-slate-900 border-amber-600/50 text-amber-300'
            }`}
            title="Expandir auditoría de latencias y pruebas reales en vivo contra Hyperliquid L1 y Arbitrum One"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>
              Conexiones en Vivo ({diagnostics ? `${connectedChannels}/${totalChannels}` : '...'})
            </span>
            {drawerOpen === 'CONNECTIONS' ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen((prev) => (prev === 'VAULT' ? 'NONE' : 'VAULT'))}
            aria-expanded={drawerOpen === 'VAULT'}
            className={`px-2.5 py-1.5 rounded border text-[11px] font-mono-military font-semibold inline-flex items-center gap-1 cursor-pointer whitespace-nowrap transition-colors ${
              drawerOpen === 'VAULT'
                ? 'bg-slate-800 border-slate-500 text-white'
                : 'bg-[#08131e] hover:bg-slate-900 border-slate-800 text-slate-300'
            }`}
            title="Bóveda API AES-256-GCM y Alertas Telegram/Discord"
          >
            <Lock className="w-3 h-3 text-cyan-400" />
            <span>Bóveda API y Alertas</span>
          </button>
        </div>
      </div>

      {/* Row 2: Compact Unified Circuit Breakers L1 + Real On-Chain Equity Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-1.5 border-t border-slate-800/80 text-[11px] font-mono-military tabular-nums">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
          <span className="inline-flex items-center gap-1 font-bold text-white">
            {circuitBreaker.allowed ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
            )}
            <span>Circuit Breakers L1:</span>
          </span>

          <span className="text-slate-300">
            Equity L1:{' '}
            <strong className="text-white">
              ${liveEquityUsd.toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
            </strong>
          </span>

          <span className={circuitBreaker.dailyLossTripped ? 'text-rose-400 font-bold' : 'text-slate-300'}>
            Día: {circuitBreaker.dailyPnlPct >= 0 ? '+' : ''}
            {circuitBreaker.dailyPnlPct}% (máx -{riskLimits.maxDailyLossPct}%)
          </span>

          <span className={circuitBreaker.hwmDrawdownTripped ? 'text-rose-400 font-bold' : 'text-slate-300'}>
            HWM DD: -{circuitBreaker.drawdownFromHwmPct}% (máx -{riskLimits.maxDrawdownHwmPct}%)
          </span>

          <span className={circuitBreaker.maxExposureTripped ? 'text-amber-300 font-bold' : 'text-slate-300'}>
            Exposición L1: {openPositionsCount}/{riskLimits.maxConcurrentPositions}
          </span>

          <span className={executionQuality.passed ? 'text-emerald-400' : 'text-amber-300'}>
            Spread: {executionQuality.spreadPct.toFixed(3)}%
          </span>
        </div>

        <div className="flex items-center gap-2 text-[10px]">
          {isReconnecting && (
            <span className="text-amber-300 font-bold animate-pulse">
              Reconectando clearinghouse L1...
            </span>
          )}
          <span className="text-slate-400">
            Flujo:{' '}
            <strong className="text-cyan-300">
              ARES-X → Circuit Breakers → L1 ALO (On-Chain Only)
            </strong>
          </span>
        </div>
      </div>

      {/* Collapsible Drawer: Live Connections Diagnostics (collapsed by default) */}
      {drawerOpen === 'CONNECTIONS' && (
        <div className="pt-2 border-t border-slate-800">
          <BotProLiveConnectionsPanel
            report={diagnostics}
            loading={loadingDiagnostics}
            reconnectingWs={reconnectingWs}
            syncingWallet={syncingWallet}
            walletAddress={walletAddress}
            agentAuthorized={agentAuthorized}
            onRunDiagnostics={runLiveDiagnostics}
            onReconnectWs={handleReconnectWs}
            onSyncWallet={handleSyncWalletClick}
          />
        </div>
      )}

      {/* Collapsible Drawer: API Vault & Alerts */}
      {drawerOpen === 'VAULT' && (
        <div className="pt-2 border-t border-slate-800">
          <BotProSecurityAlertsPanel
            walletAddress={walletAddress}
            credential={credential}
            alertChannel={alertChannel}
            license={license}
            onCredentialUpdated={setCredential}
            onAlertsUpdated={setAlertChannel}
            onLicenseUpdated={setLicense}
            onAppendLog={(_cat, severity, msg) =>
              onPushAlert(severity === 'ERROR' ? 'error' : 'success', msg)
            }
          />
        </div>
      )}
    </div>
  );
};
