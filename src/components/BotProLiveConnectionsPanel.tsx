import React, { useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  RefreshCw,
  Wifi,
  Wallet,
  Copy,
  Check,
  ShieldCheck,
  Activity,
} from 'lucide-react';

export interface LiveConnectionChannelProof {
  id: string;
  name: string;
  endpoint: string;
  status: 'CONNECTED' | 'DEGRADED' | 'ERROR' | 'AWAITING_WALLET';
  ok: boolean;
  latencyMs: number;
  proof: string;
  details: Record<string, any> | null;
}

export interface LiveDiagnosticsReport {
  checkedAt: number;
  checkedAtIso: string;
  coreHealthy: boolean;
  proofHash: string;
  channels: LiveConnectionChannelProof[];
  vault: {
    encryption: string;
    credentialConfigured: boolean;
    maskedKey: string | null;
    withdrawStrictlyBlocked: boolean;
    workerContainerId: string;
  };
}

interface BotProLiveConnectionsPanelProps {
  report: LiveDiagnosticsReport | null;
  loading: boolean;
  reconnectingWs: boolean;
  syncingWallet: boolean;
  walletAddress: string | null;
  agentAuthorized: boolean;
  onRunDiagnostics: () => void;
  onReconnectWs: () => void;
  onSyncWallet: () => void;
}

export const BotProLiveConnectionsPanel: React.FC<BotProLiveConnectionsPanelProps> = ({
  report,
  loading,
  reconnectingWs,
  syncingWallet,
  walletAddress,
  agentAuthorized,
  onRunDiagnostics,
  onReconnectWs,
  onSyncWallet,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyProof = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback silently ignored in sandboxed iframe
    }
  };

  const connectedCount = report ? report.channels.filter((c) => c.ok).length : 0;
  const totalCount = report ? report.channels.length : 5;

  return (
    <div className="space-y-4">
      {/* Management & Verification Control Bar */}
      <div className="bg-[#050a11] border border-slate-800 rounded p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                Verificación y Gestión de Conexiones Reales en Vivo
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Pruebas reales directas contra Hyperliquid L1 (Info, WebSocket 24/7, Exchange) y Arbitrum One Mainnet. Cero simulación.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading}
              onClick={onRunDiagnostics}
              className="px-3.5 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{loading ? 'Verificando...' : 'Verificar Ahora'}</span>
            </button>

            <button
              type="button"
              disabled={reconnectingWs}
              onClick={onReconnectWs}
              className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Wifi className={`w-3.5 h-3.5 text-cyan-400 ${reconnectingWs ? 'animate-pulse' : ''}`} />
              <span>{reconnectingWs ? 'Reconectando WS...' : 'Reconectar WS L1'}</span>
            </button>

            {walletAddress && (
              <button
                type="button"
                disabled={syncingWallet}
                onClick={onSyncWallet}
                className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-slate-100 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                <Wallet className="w-3.5 h-3.5 text-emerald-400" />
                <span>{syncingWallet ? 'Sincronizando...' : 'Sincronizar Cuenta L1'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={!report}
              onClick={handleCopyProof}
              className="px-3 py-1.5 rounded bg-slate-900 hover:bg-slate-800 border border-slate-700 disabled:opacity-40 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Prueba Copiada' : 'Copiar Prueba JSON'}</span>
            </button>
          </div>
        </div>

        {/* Cryptographic Summary Strip */}
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs tabular-nums">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              {report?.coreHealthy ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span className="text-emerald-400">Infraestructura L1 Verificada ({connectedCount}/{totalCount})</span>
                </>
              ) : loading ? (
                <span className="text-cyan-300">Ejecutando pruebas de red en vivo...</span>
              ) : (
                <>
                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                  <span className="text-amber-300">Atención en canales ({connectedCount}/{totalCount})</span>
                </>
              )}
            </span>

            <span className="text-slate-400">
              Firma Agent L1:{' '}
              <strong className={agentAuthorized ? 'text-emerald-400' : 'text-amber-300'}>
                {agentAuthorized ? 'Autorizada' : 'Pendiente'}
              </strong>
            </span>

            <span className="text-slate-400">
              Bóveda:{' '}
              <strong className="text-cyan-300">
                {report?.vault.encryption || 'AES-256-GCM'} · Retiros Bloqueados
              </strong>
            </span>
          </div>

          {report && (
            <div className="text-[11px] font-mono text-slate-400">
              SHA-256: <span className="text-slate-200">{report.proofHash}</span> ·{' '}
              {new Date(report.checkedAt).toLocaleTimeString('es-ES', { hour12: false })} UTC
            </div>
          )}
        </div>
      </div>

      {/* Live Proofs Table */}
      <div className="bg-[#050a11] border border-slate-800 rounded p-4">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse tabular-nums">
            <thead>
              <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                <th className="py-2 pr-3">Canal Real</th>
                <th className="py-2 px-3">Estado</th>
                <th className="py-2 px-3 text-right">Latencia</th>
                <th className="py-2 pl-3">Evidencia en Vivo (Timestamp Real)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {(report?.channels || []).map((ch) => (
                <tr key={ch.id} className="hover:bg-slate-900/40">
                  <td className="py-2.5 pr-3 align-top">
                    <div className="font-semibold text-white whitespace-nowrap">{ch.name}</div>
                    <div className="text-[11px] font-mono text-slate-500 whitespace-nowrap">{ch.endpoint}</div>
                  </td>
                  <td className="py-2.5 px-3 align-top whitespace-nowrap">
                    {ch.status === 'CONNECTED' ? (
                      <span className="inline-flex items-center gap-1.5 text-emerald-400 font-semibold">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>EN VIVO</span>
                      </span>
                    ) : ch.status === 'AWAITING_WALLET' ? (
                      <span className="inline-flex items-center gap-1.5 text-amber-300 font-medium">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>SIN WALLET</span>
                      </span>
                    ) : ch.status === 'DEGRADED' ? (
                      <span className="inline-flex items-center gap-1.5 text-amber-400 font-semibold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        <span>DEGRADADO</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-rose-400 font-semibold">
                        <XCircle className="w-3.5 h-3.5" />
                        <span>ERROR</span>
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono align-top whitespace-nowrap text-slate-200">
                    {ch.latencyMs > 0 ? `${ch.latencyMs} ms` : '—'}
                  </td>
                  <td className="py-2.5 pl-3 align-top font-mono text-[11px] text-slate-200">
                    {ch.proof}
                  </td>
                </tr>
              ))}
              {!report && (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-400">
                    Ejecutando diagnóstico real contra Hyperliquid L1 y Arbitrum One...
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
