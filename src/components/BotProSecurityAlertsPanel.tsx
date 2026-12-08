import React, { useState } from 'react';
import { safeReadJson } from '../utils/safeFetch';
import {
  KeyRound,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  Bell,
  Server,
  CreditCard,
  Send,
} from 'lucide-react';

export interface BotProClientCredential {
  exchange: string;
  label: string;
  maskedKey: string;
  permissions: { canRead: boolean; canTrade: boolean; canWithdraw: boolean };
  algorithm: string;
  keyFingerprint: string;
  verifiedAt: number;
}

export interface BotProClientAlerts {
  provider: 'DISCORD' | 'TELEGRAM';
  enabled: boolean;
  notifyOnOpen: boolean;
  notifyOnClose: boolean;
  notifyOnCircuitBreaker: boolean;
  notifyOnApiError: boolean;
  maskedTarget: string;
  telegramChatId: string;
  configured: boolean;
  lastTestAt?: number;
  lastTestOk?: boolean;
  lastTestMessage?: string;
}

export interface BotProClientLicense {
  tier: 'STARTER' | 'PRO' | 'INSTITUTIONAL';
  status: 'ACTIVE' | 'TRIAL' | 'EXPIRED';
  licenseKey: string;
  workerContainerId: string;
  isolatedWorkerStatus: 'RUNNING' | 'PAUSED';
  activatedAt: number;
  paymentProvider: string;
}

interface BotProSecurityAlertsPanelProps {
  walletAddress: string | null;
  credential: BotProClientCredential | null;
  alertChannel: BotProClientAlerts;
  license: BotProClientLicense;
  onCredentialUpdated: (cred: BotProClientCredential) => void;
  onAlertsUpdated: (alerts: BotProClientAlerts) => void;
  onLicenseUpdated: (lic: BotProClientLicense) => void;
  onAppendLog: (category: 'SECURITY' | 'ALERT', severity: 'INFO' | 'SUCCESS' | 'WARN' | 'ERROR', msg: string) => void;
}

export const BotProSecurityAlertsPanel: React.FC<BotProSecurityAlertsPanelProps> = ({
  walletAddress,
  credential,
  alertChannel,
  license,
  onCredentialUpdated,
  onAlertsUpdated,
  onLicenseUpdated,
  onAppendLog,
}) => {
  // Guided API Key Form State
  const [exchange, setExchange] = useState<'HYPERLIQUID' | 'BINANCE_FUTURES' | 'BYBIT' | 'OKX'>('HYPERLIQUID');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [canRead, setCanRead] = useState(true);
  const [canTrade, setCanTrade] = useState(true);
  const [canWithdraw, setCanWithdraw] = useState(false);
  const [testingApi, setTestingApi] = useState(false);
  const [apiTestResult, setApiTestResult] = useState<{
    ok: boolean;
    message: string;
    checks?: {
      formatValid: boolean;
      tradingPermitted: boolean;
      withdrawBlocked: boolean;
      encryptedAtRest: boolean;
      exchangeReachable?: boolean;
      liveLatencyMs?: number;
      detectedBalanceUsd?: number | null;
    };
  } | null>(null);

  // Outbound Alerts Form State
  const [alertProvider, setAlertProvider] = useState<'DISCORD' | 'TELEGRAM'>(alertChannel.provider || 'DISCORD');
  const [webhookOrToken, setWebhookOrToken] = useState('');
  const [telegramChatId, setTelegramChatId] = useState(alertChannel.telegramChatId || '');
  const [notifyOpen, setNotifyOpen] = useState(alertChannel.notifyOnOpen);
  const [notifyClose, setNotifyClose] = useState(alertChannel.notifyOnClose);
  const [notifyBreaker, setNotifyBreaker] = useState(alertChannel.notifyOnCircuitBreaker);
  const [notifyApiErr, setNotifyApiErr] = useState(alertChannel.notifyOnApiError);
  const [savingAlert, setSavingAlert] = useState(false);
  const [alertStatus, setAlertStatus] = useState<{ ok: boolean; message: string } | null>(null);

  // License activation webhook tester
  const [selectedTier, setSelectedTier] = useState<'STARTER' | 'PRO' | 'INSTITUTIONAL'>(license.tier);
  const [activatingLic, setActivatingLic] = useState(false);
  const [licMessage, setLicMessage] = useState<string | null>(null);

  const handleTestApiConnection = async (e: React.FormEvent) => {
    e.preventDefault();
    setTestingApi(true);
    setApiTestResult(null);
    try {
      const res = await fetch('/api/bot-pro/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          exchange,
          apiKey,
          apiSecret,
          walletAddress: walletAddress || '',
          permissions: { canRead, canTrade, canWithdraw },
          persist: true,
        }),
      });
      const data = await safeReadJson(res, 'API Key Verification');
      setApiTestResult({
        ok: Boolean(data?.ok),
        message: data?.message || 'Verificación completada.',
        checks: data?.checks,
      });
      if (data?.ok && data?.credential) {
        onCredentialUpdated(data.credential);
        setApiKey('');
        setApiSecret('');
        onAppendLog(
          'SECURITY',
          'SUCCESS',
          `Conexión API ${exchange} verificada y cifrada (AES-256-GCM). Trading habilitado y Retiros bloqueados.`
        );
      } else {
        onAppendLog('SECURITY', 'ERROR', data?.message || 'Llave API rechazada por política de seguridad.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Error probando conexión API.';
      setApiTestResult({ ok: false, message: msg });
      onAppendLog('SECURITY', 'ERROR', msg);
    } finally {
      setTestingApi(false);
    }
  };

  const handleSaveOrTestAlerts = async (sendTest: boolean) => {
    setSavingAlert(true);
    setAlertStatus(null);
    try {
      const res = await fetch('/api/bot-pro/alerts/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          provider: alertProvider,
          enabled: true,
          webhookOrToken,
          telegramChatId,
          notifyOnOpen: notifyOpen,
          notifyOnClose: notifyClose,
          notifyOnCircuitBreaker: notifyBreaker,
          notifyOnApiError: notifyApiErr,
          sendTest,
        }),
      });
      const data = await safeReadJson(res, 'Alerts Config');
      setAlertStatus({
        ok: Boolean(data?.ok),
        message: data?.message || 'Actualizado.',
      });
      if (data?.alertChannel) {
        onAlertsUpdated(data.alertChannel);
      }
      if (data?.ok) {
        setWebhookOrToken('');
        onAppendLog('ALERT', 'SUCCESS', data.message);
      } else {
        onAppendLog('ALERT', 'WARN', data?.message || 'Error guardando webhook de alertas.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Error configurando alertas.';
      setAlertStatus({ ok: false, message: msg });
      onAppendLog('ALERT', 'ERROR', msg);
    } finally {
      setSavingAlert(false);
    }
  };

  const handleActivateLicenseWebhook = async () => {
    setActivatingLic(true);
    setLicMessage(null);
    try {
      const res = await fetch('/api/bot-pro/license/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tier: selectedTier,
          paymentProvider: 'STRIPE_WEBHOOK',
          eventType: 'checkout.session.completed',
        }),
      });
      const data = await safeReadJson(res, 'License Webhook');
      if (data?.ok && data?.license) {
        onLicenseUpdated(data.license);
        setLicMessage(data.message);
        onAppendLog('SECURITY', 'SUCCESS', data.message);
      }
    } catch (err: any) {
      setLicMessage(err?.message || 'Error en webhook de licencia.');
    } finally {
      setActivatingLic(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
      {/* Left: Guided API Connection & AES-256-GCM Vault (7 cols) */}
      <form
        onSubmit={handleTestApiConnection}
        className="lg:col-span-7 bg-[#050a11] border border-slate-800 rounded p-4 space-y-3"
      >
        <div className="flex items-center justify-between border-b border-slate-800 pb-2">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-cyan-400" />
            <h3 className="text-sm font-semibold text-white">Conexión Guiada de API y Bóveda AES-256-GCM</h3>
          </div>
          {credential && (
            <span className="text-xs text-emerald-400 font-mono">
              {credential.exchange} · {credential.maskedKey}
            </span>
          )}
        </div>

        <p className="text-xs text-slate-400">
          Las llaves se cifran en reposo con AES-256-GCM en el servidor. El motor exige permiso de Trading y rechaza automáticamente cualquier llave con permiso de Retiro (Withdraw).
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end text-xs">
          <label className="flex flex-col justify-between gap-1.5 h-full">
            <span className="text-slate-300 leading-tight">Exchange</span>
            <select
              value={exchange}
              onChange={(e) => setExchange(e.target.value as any)}
              className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-2 text-white"
            >
              <option value="HYPERLIQUID">Hyperliquid L1</option>
              <option value="BINANCE_FUTURES">Binance Futures</option>
              <option value="BYBIT">Bybit Perpetual</option>
              <option value="OKX">OKX Futures</option>
            </select>
          </label>

          <label className="flex flex-col justify-between gap-1.5 h-full">
            <span className="text-slate-300 leading-tight">API Key / Agent</span>
            <input
              type="text"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Ej: hl_api_9a8f7c6d5e4b..."
              className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-2 text-white font-mono"
            />
          </label>

          <label className="flex flex-col justify-between gap-1.5 h-full">
            <span className="text-slate-300 leading-tight">API Secret</span>
            <input
              type="password"
              value={apiSecret}
              onChange={(e) => setApiSecret(e.target.value)}
              placeholder="••••••••••••••••"
              className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-2 text-white font-mono"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-slate-300">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={canRead}
              onChange={(e) => setCanRead(e.target.checked)}
              className="accent-cyan-500"
            />
            <span>Lectura de Saldo</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={canTrade}
              onChange={(e) => setCanTrade(e.target.checked)}
              className="accent-emerald-500"
            />
            <span>Permiso de Trading</span>
          </label>

          <label className="inline-flex items-center gap-2 cursor-pointer text-rose-300">
            <input
              type="checkbox"
              checked={canWithdraw}
              onChange={(e) => setCanWithdraw(e.target.checked)}
              className="accent-rose-500"
            />
            <span>Permiso de Retiro (Withdraw)</span>
          </label>
        </div>

        <button
          type="submit"
          disabled={testingApi}
          className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-semibold text-xs inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
        >
          <ShieldCheck className="w-4 h-4" />
          <span>{testingApi ? 'Verificando permisos y cifrando...' : 'Probar Conexión y Permisos'}</span>
        </button>

        {apiTestResult && (
          <div
            className={`p-3 rounded border text-xs space-y-2 ${
              apiTestResult.ok
                ? 'bg-emerald-950/35 border-emerald-500/50 text-emerald-200'
                : 'bg-rose-950/45 border-rose-500/60 text-rose-200'
            }`}
          >
            <div className="flex items-start gap-2 font-medium">
              {apiTestResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              )}
              <span>{apiTestResult.message}</span>
            </div>

            {apiTestResult.checks && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-white/10 text-[11px] font-mono tabular-nums">
                <div className={apiTestResult.checks.exchangeReachable ? 'text-emerald-300' : 'text-amber-300'}>
                  Conexión: {apiTestResult.checks.exchangeReachable ? `OK (${apiTestResult.checks.liveLatencyMs}ms)` : 'Offline'}
                </div>
                <div className={apiTestResult.checks.tradingPermitted ? 'text-emerald-300' : 'text-rose-300'}>
                  Trading: {apiTestResult.checks.tradingPermitted ? 'OK' : 'FALTA'}
                </div>
                <div className={apiTestResult.checks.withdrawBlocked ? 'text-emerald-300' : 'text-rose-400 font-bold'}>
                  Retiro: {apiTestResult.checks.withdrawBlocked ? 'Bloqueado' : 'RECHAZADO'}
                </div>
                <div className={apiTestResult.checks.encryptedAtRest ? 'text-emerald-300' : 'text-slate-400'}>
                  Cifrado: {apiTestResult.checks.encryptedAtRest ? 'AES-256-GCM' : 'No guardado'}
                </div>
              </div>
            )}
          </div>
        )}
      </form>

      {/* Right: Outbound Alerts (Discord / Telegram) & License / Isolated Worker (5 cols) */}
      <div className="lg:col-span-5 space-y-4">
        <div className="bg-[#050a11] border border-slate-800 rounded p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">Alertas Salientes (Telegram / Discord)</h3>
            </div>
            <span className="text-[11px] text-slate-400">
              {alertChannel.configured ? `${alertChannel.provider} configurado` : 'Sin configurar'}
            </span>
          </div>

          <div className="flex items-center gap-2 text-xs">
            {(['DISCORD', 'TELEGRAM'] as const).map((prov) => (
              <button
                key={prov}
                type="button"
                onClick={() => setAlertProvider(prov)}
                className={`px-3 py-1.5 rounded border text-xs font-medium cursor-pointer transition-colors ${
                  alertProvider === prov
                    ? 'bg-slate-800 border-cyan-500/70 text-white'
                    : 'bg-[#08101b] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {prov === 'DISCORD' ? 'Discord Webhook' : 'Telegram Bot'}
              </button>
            ))}
          </div>

          <div className="space-y-2 text-xs">
            <label className="block space-y-1">
              <span className="text-slate-300">
                {alertProvider === 'DISCORD' ? 'URL del Webhook de Discord' : 'Token de Bot de Telegram'}
              </span>
              <input
                type="password"
                value={webhookOrToken}
                onChange={(e) => setWebhookOrToken(e.target.value)}
                placeholder={
                  alertProvider === 'DISCORD'
                    ? 'https://discord.com/api/webhooks/...'
                    : '123456789:ABCdefGHIjklMNO...'
                }
                className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
              />
            </label>

            {alertProvider === 'TELEGRAM' && (
              <label className="block space-y-1">
                <span className="text-slate-300">Telegram Chat ID</span>
                <input
                  type="text"
                  value={telegramChatId}
                  onChange={(e) => setTelegramChatId(e.target.value)}
                  placeholder="-1001234567890"
                  className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono"
                />
              </label>
            )}

            <div className="grid grid-cols-2 gap-2 pt-1 text-[11px] text-slate-300">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={notifyOpen} onChange={(e) => setNotifyOpen(e.target.checked)} className="accent-cyan-500" />
                <span>Aperturas</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={notifyClose} onChange={(e) => setNotifyClose(e.target.checked)} className="accent-cyan-500" />
                <span>Cierres y PnL</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={notifyBreaker} onChange={(e) => setNotifyBreaker(e.target.checked)} className="accent-amber-500" />
                <span>Circuit Breakers</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={notifyApiErr} onChange={(e) => setNotifyApiErr(e.target.checked)} className="accent-rose-500" />
                <span>Fallos de API</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={savingAlert}
              onClick={() => handleSaveOrTestAlerts(false)}
              className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              Guardar Canal
            </button>
            <button
              type="button"
              disabled={savingAlert}
              onClick={() => handleSaveOrTestAlerts(true)}
              className="px-3 py-1.5 rounded bg-amber-600 hover:bg-amber-500 text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Enviar Alerta de Prueba</span>
            </button>
          </div>

          {alertStatus && (
            <p className={`text-xs ${alertStatus.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
              {alertStatus.message}
            </p>
          )}
        </div>

        {/* Cloud Worker Isolation & License Activation Webhook */}
        <div className="bg-[#050a11] border border-slate-800 rounded p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div className="flex items-center gap-2">
              <Server className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Worker Aislado y Licencia</h3>
            </div>
            <span className="text-xs font-mono text-emerald-400">
              {license.tier} · {license.status}
            </span>
          </div>

          <div className="text-xs text-slate-300 space-y-1 font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-400">Contenedor dedicado:</span>
              <span>{license.workerContainerId}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Clave de licencia:</span>
              <span>{license.licenseKey}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-400">Activación pasarela:</span>
              <span>{license.paymentProvider}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-1">
            <select
              aria-label="Nivel de licencia"
              value={selectedTier}
              onChange={(e) => setSelectedTier(e.target.value as any)}
              className="bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white text-xs flex-1"
            >
              <option value="STARTER">Starter (1 Worker · 1 Estrategia)</option>
              <option value="PRO">Pro (Worker Aislado · 3 Estrategias)</option>
              <option value="INSTITUTIONAL">Institutional (Multi-Cuenta + OMS)</option>
            </select>
            <button
              type="button"
              disabled={activatingLic}
              onClick={handleActivateLicenseWebhook}
              className="px-3 py-1.5 rounded bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <CreditCard className="w-3.5 h-3.5" />
              <span>Activar vía Webhook</span>
            </button>
          </div>
          {licMessage && <p className="text-xs text-emerald-300">{licMessage}</p>}
        </div>
      </div>
    </div>
  );
};
