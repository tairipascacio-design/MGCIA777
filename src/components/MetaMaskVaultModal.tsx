import React, { useState } from 'react';
import { Web3WalletState, ProtocolId, PROTOCOLS } from '../types/protocols';
import {
  Wallet,
  X,
  Copy,
  Check,
  ShieldCheck,
  Zap,
  RefreshCw,
  Key,
  Bell,
  Trash2,
  AlertTriangle,
  Activity,
} from 'lucide-react';
import {
  switchMetaMaskChain,
  generateAgentWallet,
  getEthereumProvider,
  saveStoredAgentCredentials,
  clearStoredAgentCredentials,
} from '../utils/web3Wallet';
import {
  HyperliquidExchangeService,
  deriveAgentAddressFromKey,
} from '../utils/hyperliquidExchange';
import { tacticalAudio } from '../utils/audio';
import { TacticalNotificationService } from '../utils/browserNotifications';
import { safeReadJson } from '../utils/safeFetch';

interface MetaMaskVaultModalProps {
  isOpen: boolean;
  onClose: () => void;
  walletState: Web3WalletState;
  onConnectWallet: () => void;
  onDisconnectWallet: () => void;
  selectedProtocol: ProtocolId;
  onSelectProtocol: (protocol: ProtocolId) => void;
  onUpdateAgentWallet: (agent: Web3WalletState['agentWallet']) => void;
  onImportWallet?: (address: string) => Promise<boolean>;
}

export const MetaMaskVaultModal: React.FC<MetaMaskVaultModalProps> = ({
  isOpen,
  onClose,
  walletState,
  onConnectWallet,
  onDisconnectWallet,
  selectedProtocol,
  onSelectProtocol,
  onUpdateAgentWallet,
  onImportWallet,
}) => {
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'IMPORT_WALLET' | 'METAMASK' | 'PROTOCOLS' | 'AGENT_WALLET'>('IMPORT_WALLET');
  const [inputAddress, setInputAddress] = useState<string>(walletState.address || '');
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [verifyReport, setVerifyReport] = useState<any | null>(null);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);

  const [agentSpendingLimit, setAgentSpendingLimit] = useState<number>(25000);
  const [agentExpiryHours, setAgentExpiryHours] = useState<number>(24);
  const [manualAgentPk, setManualAgentPk] = useState<string>('');
  const [isApprovingAgent, setIsApprovingAgent] = useState<boolean>(false);
  const [agentStatusMsg, setAgentStatusMsg] = useState<string | null>(null);

  const [notificationPerm, setNotificationPerm] = useState<NotificationPermission>(
    TacticalNotificationService.getPermission()
  );
  const [detectedMetaMaskAccount, setDetectedMetaMaskAccount] = useState<string | null>(null);

  React.useEffect(() => {
    const provider = getEthereumProvider();
    if (provider) {
      if (provider.selectedAddress) {
        setDetectedMetaMaskAccount(provider.selectedAddress);
      } else {
        provider.request?.({ method: 'eth_accounts' }).then((accs: string[]) => {
          if (accs && accs.length > 0) setDetectedMetaMaskAccount(accs[0]);
        }).catch(() => {});
      }
    }
    if (walletState.address) {
      setInputAddress(walletState.address);
    }
  }, [isOpen, walletState.address]);

  if (!isOpen) return null;

  const registeredAgents = walletState.hyperliquidState?.registeredAgents || [];
  const isAgentRegisteredOnChain = Boolean(
    walletState.agentWallet?.address &&
      registeredAgents.some(
        (a: any) =>
          (a?.address || '').toLowerCase() === walletState.agentWallet?.address?.toLowerCase()
      )
  );

  const handleUseMetaMaskAddress = () => {
    tacticalAudio.playClick();
    setVaultError(null);
    if (detectedMetaMaskAccount) {
      setInputAddress(detectedMetaMaskAccount);
    } else if (walletState.address) {
      setInputAddress(walletState.address);
    } else {
      const provider = getEthereumProvider();
      if (!provider) {
        setVaultError('MetaMask no detectado en esta pestaña. Abre la URL directa con tu extensión activa o pega tu dirección 0x abajo.');
      } else {
        provider
          .request({ method: 'eth_requestAccounts' })
          .then((accs: string[]) => {
            if (accs && accs[0]) {
              setInputAddress(accs[0]);
              setDetectedMetaMaskAccount(accs[0]);
            }
          })
          .catch((err: any) => setVaultError(err?.message || 'Error solicitando cuentas a MetaMask'));
      }
    }
  };

  const handleRunLiveVerification = async (targetAddr?: string) => {
    setIsVerifying(true);
    setVaultError(null);
    try {
      const addr = targetAddr || walletState.address || inputAddress.trim();
      const qs = addr && addr.startsWith('0x') && addr.length === 42 ? `?address=${encodeURIComponent(addr)}` : '';
      const res = await fetch(`/api/protocols/verify${qs}`);
      const json = await safeReadJson(res, 'Verificación de Red');
      if (!res.ok) {
        throw new Error(json?.error || `HTTP ${res.status}`);
      }
      setVerifyReport(json);
      tacticalAudio.playVictory();
    } catch (e: any) {
      setVaultError(e?.message || 'Error verificando enlaces en vivo.');
    } finally {
      setIsVerifying(false);
    }
  };

  const handleRequestNotifications = async () => {
    tacticalAudio.playClick();
    const granted = await TacticalNotificationService.requestPermission();
    setNotificationPerm(TacticalNotificationService.getPermission());
    if (granted) {
      TacticalNotificationService.notify(
        '🔔 ARES-X: NOTIFICACIONES ACTIVAS',
        'El sistema te alertará sobre ejecuciones reales, Take Profit y Stop Loss.'
      );
      tacticalAudio.playVictory();
    }
  };

  const handleExecuteImport = async () => {
    setVaultError(null);
    if (!inputAddress.trim() || !inputAddress.startsWith('0x') || inputAddress.length !== 42) {
      setVaultError('Introduce una dirección válida de Ethereum/Arbitrum (0x... de 42 caracteres).');
      return;
    }
    if (onImportWallet) {
      setIsSyncing(true);
      setImportMessage(null);
      const ok = await onImportWallet(inputAddress.trim());
      setIsSyncing(false);
      if (ok) {
        setImportMessage('Balances reales sincronizados con Hyperliquid L1 y Arbitrum One.');
        await handleRunLiveVerification(inputAddress.trim());
      }
    }
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    tacticalAudio.playClick();
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSwitchNetwork = async (chainId: number) => {
    tacticalAudio.playClick();
    await switchMetaMaskChain(chainId);
  };

  const handleAuthorizeAgentWithMetaMask = async () => {
    setVaultError(null);
    setAgentStatusMsg(null);
    const userAddress = detectedMetaMaskAccount || walletState.address;
    if (!userAddress) {
      setVaultError('Primero conecta o importa tu dirección principal (0x...).');
      return;
    }

    const provider = getEthereumProvider();
    if (!provider) {
      setVaultError(
        'MetaMask no está inyectado en esta vista. Usa la opción de abajo para pegar tu API Wallet Key creada en app.hyperliquid.xyz/API.'
      );
      return;
    }

    setIsApprovingAgent(true);
    try {
      const agent = walletState.agentWallet?.privateKey
        ? walletState.agentWallet
        : generateAgentWallet(agentSpendingLimit, agentExpiryHours);

      const res = await HyperliquidExchangeService.approveAgentWithMetaMask({
        userAddress,
        agentAddress: agent.address,
        agentName: 'ARES-X',
        provider,
      });

      if (!res.ok) {
        setVaultError(`Hyperliquid L1 rechazó autorización: ${res.message}`);
        tacticalAudio.playKlaxon();
        return;
      }

      onUpdateAgentWallet({
        ...agent,
        isAuthorized: true,
        onChainApproved: true,
      });
      setAgentStatusMsg(res.message);
      tacticalAudio.playVictory();
      if (onImportWallet) await onImportWallet(userAddress);
    } catch (e: any) {
      tacticalAudio.playKlaxon();
      setVaultError(e?.message || 'MetaMask canceló o falló la firma EIP-712 ApproveAgent.');
    } finally {
      setIsApprovingAgent(false);
    }
  };

  const handleImportManualAgentKey = async () => {
    setVaultError(null);
    setAgentStatusMsg(null);
    try {
      const cleanPk = manualAgentPk.trim();
      const normalizedPk = cleanPk.startsWith('0x') ? cleanPk : `0x${cleanPk}`;
      if (normalizedPk.length !== 66) {
        setVaultError('La API/Agent Private Key debe tener 64 caracteres hexadecimales (66 con 0x).');
        return;
      }
      const derivedAddr = deriveAgentAddressFromKey(normalizedPk);
      saveStoredAgentCredentials(derivedAddr, normalizedPk);
      onUpdateAgentWallet({
        address: derivedAddr,
        privateKey: normalizedPk,
        isAuthorized: true,
        spendingLimitUsdc: agentSpendingLimit,
        expiresInHours: agentExpiryHours,
      });
      setManualAgentPk('');
      setAgentStatusMsg(`Agent Key vinculada: ${derivedAddr}. Sincronizando verificación on-chain...`);
      tacticalAudio.playVictory();
      if (walletState.address && onImportWallet) {
        await onImportWallet(walletState.address);
      }
    } catch (e: any) {
      setVaultError(`Clave privada de Agent Wallet inválida: ${e?.message || e}`);
    }
  };

  const handleRevokeAgent = () => {
    tacticalAudio.playClick();
    clearStoredAgentCredentials();
    onUpdateAgentWallet(null);
    setAgentStatusMsg(null);
  };

  const hlAccountValue = walletState.hyperliquidState?.accountValue ?? 0;
  const hlWithdrawable = walletState.hyperliquidState?.withdrawable ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/85 backdrop-blur-md">
      <div className="relative w-full max-w-3xl max-h-[92dvh] bg-[#070d14] border-2 border-cyan-500/60 rounded-lg tactical-box flex flex-col shadow-[0_0_35px_rgba(6,182,212,0.3)] overflow-hidden font-mono-military text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-cyan-900/60 bg-[#091522] px-3 sm:px-4 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <div className="p-1.5 rounded bg-cyan-950 border border-cyan-500/50 text-cyan-400 shrink-0">
              <Wallet className="w-4 h-4 animate-pulse" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-warfare text-xs sm:text-sm font-bold text-white uppercase tracking-wider truncate">
                  BÓVEDA WEB3 REAL: HYPERLIQUID & ARBITRUM
                </h2>
                <span
                  className={`text-[9px] px-1.5 py-0.2 rounded font-bold uppercase ${
                    walletState.isConnected
                      ? 'bg-emerald-950 text-emerald-300 border border-emerald-500'
                      : 'bg-rose-950 text-rose-300 border border-rose-500'
                  }`}
                >
                  {walletState.isConnected ? 'VINCULADA ON-CHAIN' : 'DESCONECTADA'}
                </span>
              </div>
            </div>
          </div>

          <button
            onClick={() => {
              tacticalAudio.playClick();
              onClose();
            }}
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-4 border-b border-slate-800 bg-black/40 text-[11px]">
          <button
            onClick={() => {
              tacticalAudio.playClick();
              setActiveTab('IMPORT_WALLET');
            }}
            className={`py-2 px-2 font-warfare font-bold text-center border-b-2 transition-colors cursor-pointer ${
              activeTab === 'IMPORT_WALLET'
                ? 'border-cyan-400 text-cyan-300 bg-cyan-950/40'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            📥 BILLETERA & VERIFICACIÓN
          </button>

          <button
            onClick={() => {
              tacticalAudio.playClick();
              setActiveTab('METAMASK');
            }}
            className={`py-2 px-2 font-warfare font-bold text-center border-b-2 transition-colors cursor-pointer ${
              activeTab === 'METAMASK'
                ? 'border-cyan-400 text-cyan-300 bg-cyan-950/30'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            🦊 METAMASK L2
          </button>

          <button
            onClick={() => {
              tacticalAudio.playClick();
              setActiveTab('AGENT_WALLET');
            }}
            className={`py-2 px-2 font-warfare font-bold text-center border-b-2 transition-colors cursor-pointer ${
              activeTab === 'AGENT_WALLET'
                ? 'border-cyan-400 text-cyan-300 bg-cyan-950/30'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            🔑 AGENT WALLET L1
          </button>

          <button
            onClick={() => {
              tacticalAudio.playClick();
              setActiveTab('PROTOCOLS');
            }}
            className={`py-2 px-2 font-warfare font-bold text-center border-b-2 transition-colors cursor-pointer ${
              activeTab === 'PROTOCOLS'
                ? 'border-cyan-400 text-cyan-300 bg-cyan-950/30'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            ⚡ MOTORES (3)
          </button>
        </div>

        {/* Inline Error Alert */}
        {vaultError && (
          <div className="mx-3 mt-2.5 p-2.5 rounded bg-rose-950/80 border border-rose-500 text-rose-200 text-[11px] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span className="flex-1">{vaultError}</span>
            <button onClick={() => setVaultError(null)} className="text-rose-300 hover:text-white cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* TAB 1: Import Wallet & Live Verification */}
        {activeTab === 'IMPORT_WALLET' && (
          <div className="p-3 sm:p-4 flex-1 overflow-y-auto space-y-3 text-xs">
            <div className="bg-black/60 p-3 rounded border border-slate-800 space-y-2">
              <div className="flex items-center justify-between flex-wrap gap-1">
                <label className="text-[11px] text-slate-300 font-bold">
                  DIRECCIÓN PÚBLICA (ETHEREUM / ARBITRUM / HYPERLIQUID):
                </label>
                {detectedMetaMaskAccount && (
                  <span className="text-[10px] text-emerald-400">MetaMask detectado</span>
                )}
              </div>

              <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap">
                <input
                  type="text"
                  value={inputAddress}
                  onChange={(e) => setInputAddress(e.target.value)}
                  placeholder="0x..."
                  className="flex-1 min-w-0 w-full bg-black/80 border border-cyan-900/80 focus:border-cyan-400 text-white font-mono px-2.5 py-2 rounded text-xs focus:outline-none"
                />
                {inputAddress && (
                  <button
                    onClick={() => setInputAddress('')}
                    className="p-2 rounded bg-slate-800 hover:bg-rose-950/60 text-slate-400 cursor-pointer"
                    title="Limpiar"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleUseMetaMaskAddress}
                  className="px-2.5 py-2 rounded bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-500/50 text-cyan-300 text-[10px] font-bold cursor-pointer shrink-0"
                >
                  🦊 Usar MetaMask
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  onClick={handleExecuteImport}
                  disabled={isSyncing}
                  className="py-2 rounded bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 text-white font-warfare font-bold text-xs uppercase flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>{isSyncing ? 'SINCRONIZANDO...' : 'SINCRONIZAR BALANCES REALES'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleRunLiveVerification()}
                  disabled={isVerifying}
                  className="py-2 rounded bg-emerald-950/80 hover:bg-emerald-900 border border-emerald-500/60 text-emerald-300 font-warfare font-bold text-xs uppercase flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Activity className={`w-3.5 h-3.5 ${isVerifying ? 'animate-spin' : ''}`} />
                  <span>{isVerifying ? 'VERIFICANDO...' : 'VERIFICAR CONEXIÓN EN VIVO'}</span>
                </button>
              </div>

              {importMessage && (
                <div className="p-2 rounded bg-emerald-950/60 border border-emerald-500/60 text-emerald-300 text-[11px] flex items-center gap-1.5">
                  <Check className="w-4 h-4 shrink-0" />
                  <span>{importMessage}</span>
                </div>
              )}
            </div>

            {/* Real On-Chain Balances */}
            <div className="bg-[#08121d] p-3 rounded border border-cyan-900/50 space-y-2.5">
              <div className="flex items-center justify-between border-b border-slate-800 pb-1.5">
                <span className="font-warfare font-bold text-xs text-white uppercase flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  LECTURA ON-CHAIN EN TIEMPO REAL
                </span>
                {walletState.address && (
                  <button
                    onClick={() => handleCopy(walletState.address || '')}
                    className="text-[10px] text-cyan-300 hover:text-white flex items-center gap-1 cursor-pointer"
                  >
                    <span>{walletState.address.slice(0, 8)}...{walletState.address.slice(-6)}</span>
                    {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div className="bg-black/80 p-2 rounded border border-cyan-900/60">
                  <span className="text-slate-400 text-[9px] block">EQUITY HYPERLIQUID L1</span>
                  <span className="font-warfare text-sm font-bold text-cyan-300">
                    ${hlAccountValue.toFixed(2)} USDC
                  </span>
                </div>

                <div className="bg-black/80 p-2 rounded border border-slate-800">
                  <span className="text-slate-400 text-[9px] block">DISPONIBLE HL L1</span>
                  <span className="font-warfare text-sm font-bold text-emerald-400">
                    ${hlWithdrawable.toFixed(2)} USDC
                  </span>
                </div>

                <div className="bg-black/80 p-2 rounded border border-slate-800">
                  <span className="text-slate-400 text-[9px] block">USDC EN ARBITRUM</span>
                  <span className="font-warfare text-sm font-bold text-blue-300">
                    {walletState.arbUsdcBalance || '0.00 USDC'}
                  </span>
                </div>

                <div className="bg-black/80 p-2 rounded border border-slate-800">
                  <span className="text-slate-400 text-[9px] block">ETH GAS (ARBITRUM)</span>
                  <span className="font-warfare text-sm font-bold text-amber-300">
                    {walletState.ethBalance}
                  </span>
                </div>
              </div>

              {/* Live Verification Report Output */}
              {verifyReport && (
                <div className="bg-black/80 p-2.5 rounded border border-emerald-500/40 text-[10px] space-y-1">
                  <div className="font-bold text-emerald-300 uppercase">
                    DIAGNÓSTICO DE RED VERIFICADO ({verifyReport.totalLatencyMs}ms):
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-slate-300">
                    <div>
                      • Hyperliquid Info API:{' '}
                      <strong className={verifyReport.hyperliquidInfo?.ok ? 'text-emerald-400' : 'text-rose-400'}>
                        {verifyReport.hyperliquidInfo?.ok
                          ? `OK (${verifyReport.hyperliquidInfo.latencyMs}ms · BTC $${verifyReport.hyperliquidInfo.btcPrice})`
                          : 'ERROR'}
                      </strong>
                    </div>
                    <div>
                      • Arbitrum One RPC:{' '}
                      <strong className={verifyReport.arbitrumRpc?.ok ? 'text-emerald-400' : 'text-rose-400'}>
                        {verifyReport.arbitrumRpc?.ok
                          ? `OK (Bloque #${verifyReport.arbitrumRpc.blockNumber})`
                          : 'ERROR'}
                      </strong>
                    </div>
                    <div>
                      • Cuenta HL L1:{' '}
                      <strong className="text-cyan-300">
                        ${verifyReport.hyperliquidAccount?.accountValue?.toFixed(2) ?? '0.00'} USDC ({verifyReport.hyperliquidAccount?.openPositionsCount ?? 0} pos. abiertas)
                      </strong>
                    </div>
                    <div>
                      • Agents Autorizados en L1:{' '}
                      <strong className="text-amber-300">
                        {verifyReport.hyperliquidAccount?.registeredAgentsCount ?? 0} registrados
                      </strong>
                    </div>
                    <div className="sm:col-span-2">
                      • Gemini API:{' '}
                      <strong className={verifyReport.geminiApi?.quotaCooldownActive ? 'text-amber-400' : 'text-emerald-400'}>
                        {verifyReport.geminiApi?.tacticalModel} ·{' '}
                        {verifyReport.geminiApi?.quotaCooldownActive
                          ? `Cooldown 429 (${verifyReport.geminiApi.cooldownRemainingSec}s)`
                          : verifyReport.geminiApi?.configured
                          ? 'Key Configurada'
                          : 'Sin GEMINI_API_KEY'}
                      </strong>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Browser Notifications */}
            <div className="bg-black/70 p-3 rounded border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-amber-400" />
                <span className="text-slate-300">Notificaciones en segundo plano:</span>
                <span className="font-bold text-cyan-300">
                  {notificationPerm === 'granted' ? 'PERMITIDAS' : 'PENDIENTES'}
                </span>
              </div>
              {notificationPerm !== 'granted' && (
                <button
                  type="button"
                  onClick={handleRequestNotifications}
                  className="px-3 py-1 rounded bg-amber-600 hover:bg-amber-500 text-black font-bold text-[10px] uppercase cursor-pointer"
                >
                  ACTIVAR ALERTAS
                </button>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: MetaMask Connection & Networks */}
        {activeTab === 'METAMASK' && (
          <div className="p-3 sm:p-4 flex-1 overflow-y-auto space-y-3 text-xs">
            <div className="bg-[#091522] p-3 rounded border border-cyan-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <span className="text-[10px] text-slate-400 uppercase block">ESTADO METAMASK:</span>
                <span className="font-bold text-sm text-white block mt-0.5">
                  {walletState.isConnected ? 'WALLET CONECTADA' : 'WALLET DESCONECTADA'}
                </span>
                {walletState.address && (
                  <span className="text-[11px] text-cyan-300 font-mono break-all">{walletState.address}</span>
                )}
              </div>

              <div>
                {walletState.isConnected ? (
                  <button
                    onClick={() => {
                      tacticalAudio.playClick();
                      onDisconnectWallet();
                    }}
                    className="px-3.5 py-1.5 rounded bg-rose-950/80 hover:bg-rose-900 border border-rose-500/60 text-rose-300 font-bold cursor-pointer"
                  >
                    DESCONECTAR
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      tacticalAudio.playClick();
                      onConnectWallet();
                    }}
                    className="px-4 py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-warfare font-bold text-xs uppercase cursor-pointer"
                  >
                    CONECTAR METAMASK
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div
                onClick={() => handleSwitchNetwork(42161)}
                className={`p-3 rounded border cursor-pointer flex items-center justify-between ${
                  walletState.chainId === 42161 ? 'bg-blue-950/60 border-blue-500' : 'bg-black/50 border-slate-800'
                }`}
              >
                <div>
                  <span className="font-bold text-white block">Arbitrum One (ChainId 42161)</span>
                  <span className="text-[10px] text-blue-300">Requerida para firmar Hyperliquid & GMX v2</span>
                </div>
                {walletState.chainId === 42161 && (
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-blue-500 text-white font-bold">ACTIVA</span>
                )}
              </div>

              <div
                onClick={() => handleSwitchNetwork(1)}
                className={`p-3 rounded border cursor-pointer flex items-center justify-between ${
                  walletState.chainId === 1 ? 'bg-cyan-950/60 border-cyan-500' : 'bg-black/50 border-slate-800'
                }`}
              >
                <div>
                  <span className="font-bold text-white block">Ethereum Mainnet (ChainId 1)</span>
                  <span className="text-[10px] text-slate-400">Red principal ERC-20</span>
                </div>
                {walletState.chainId === 1 && (
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500 text-black font-bold">ACTIVA</span>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: Real Hyperliquid Agent Wallet Delegation */}
        {activeTab === 'AGENT_WALLET' && (
          <div className="p-3 sm:p-4 flex-1 overflow-y-auto space-y-3 text-xs">
            <div className="bg-[#091522] p-3 rounded border border-amber-500/40">
              <h3 className="font-warfare text-xs font-bold text-amber-300 uppercase mb-1 flex items-center gap-1.5">
                <Key className="w-4 h-4 text-amber-400" />
                FIRMA REAL DE ÓRDENES EN HYPERLIQUID L1 (AGENT WALLET)
              </h3>
              <p className="text-[11px] text-slate-300 leading-relaxed">
                Para ejecutar compras/ventas reales en Hyperliquid L1 sin exponer retiros de tu wallet: autoriza una <strong>Agent Wallet</strong> firmando en MetaMask (EIP-712) o pega la API Wallet Key generada en <code>app.hyperliquid.xyz/API</code>.
              </p>
            </div>

            {agentStatusMsg && (
              <div className="p-2.5 rounded bg-emerald-950/60 border border-emerald-500/60 text-emerald-300 text-[11px]">
                {agentStatusMsg}
              </div>
            )}

            {walletState.agentWallet?.privateKey ? (
              <div className="bg-black/70 p-3 rounded border border-emerald-500/50 space-y-2.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <span className="text-emerald-300 font-bold block">AGENT WALLET ACTIVA EN SESIÓN</span>
                    <span className="font-mono text-[11px] text-slate-300 break-all">
                      {walletState.agentWallet.address}
                    </span>
                    <span className={`block text-[10px] mt-0.5 font-bold ${isAgentRegisteredOnChain || walletState.agentWallet.onChainApproved ? 'text-emerald-400' : 'text-amber-300'}`}>
                      {isAgentRegisteredOnChain || walletState.agentWallet.onChainApproved
                        ? '✅ VERIFICADA ON-CHAIN EN HYPERLIQUID L1'
                        : '⚠️ Generada localmente: firma ApproveAgent con MetaMask o verifica en app.hyperliquid.xyz/API'}
                    </span>
                  </div>

                  <button
                    onClick={handleRevokeAgent}
                    className="px-2.5 py-1 rounded bg-rose-950 border border-rose-500/60 text-rose-300 text-[10px] font-bold cursor-pointer"
                  >
                    REVOCAR LOCAL
                  </button>
                </div>

                {!isAgentRegisteredOnChain && (
                  <button
                    type="button"
                    onClick={handleAuthorizeAgentWithMetaMask}
                    disabled={isApprovingAgent}
                    className="w-full py-2 rounded bg-amber-600 hover:bg-amber-500 text-black font-warfare font-bold text-xs uppercase cursor-pointer disabled:opacity-50"
                  >
                    {isApprovingAgent
                      ? 'ESPERANDO FIRMA METAMASK...'
                      : '🦊 FIRMAR Y APROBAR EN HYPERLIQUID L1 CON METAMASK'}
                  </button>
                )}
              </div>
            ) : (
              <div className="bg-black/70 p-3 rounded border border-slate-800 space-y-2.5">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">LÍMITE USDC:</span>
                    <input
                      type="number"
                      value={agentSpendingLimit}
                      onChange={(e) => setAgentSpendingLimit(Number(e.target.value))}
                      className="w-full bg-black/90 border border-slate-700 text-white px-2 py-1.5 rounded text-xs"
                    />
                  </div>
                  <div>
                    <span className="text-[10px] text-slate-400 block mb-1">VALIDEZ (HORAS):</span>
                    <input
                      type="number"
                      value={agentExpiryHours}
                      onChange={(e) => setAgentExpiryHours(Number(e.target.value))}
                      className="w-full bg-black/90 border border-slate-700 text-white px-2 py-1.5 rounded text-xs"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleAuthorizeAgentWithMetaMask}
                  disabled={isApprovingAgent}
                  className="w-full py-2 rounded bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-500 hover:to-amber-600 text-black font-warfare font-bold text-xs uppercase cursor-pointer"
                >
                  {isApprovingAgent
                    ? 'FIRMANDO APPROVEAGENT EN METAMASK...'
                    : '🦊 CREAR Y APROBAR AGENT WALLET CON METAMASK'}
                </button>
              </div>
            )}

            {/* Option B: Direct API Wallet Private Key import from app.hyperliquid.xyz/API */}
            <div className="bg-black/60 p-3 rounded border border-slate-800 space-y-2">
              <span className="text-[10px] text-cyan-300 font-bold block uppercase">
                O IMPORTAR API WALLET PRIVATE KEY (DESDE APP.HYPERLIQUID.XYZ/API):
              </span>
              <div className="flex gap-2 flex-wrap sm:flex-nowrap">
                <input
                  type="password"
                  value={manualAgentPk}
                  onChange={(e) => setManualAgentPk(e.target.value)}
                  placeholder="0x... clave privada delegada (solo trading, sin permiso de retiro)"
                  className="flex-1 min-w-0 bg-black/90 border border-slate-700 text-white font-mono px-2.5 py-1.5 rounded text-xs focus:outline-none focus:border-cyan-400"
                />
                <button
                  type="button"
                  onClick={handleImportManualAgentKey}
                  disabled={!manualAgentPk.trim()}
                  className="px-3 py-1.5 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-[10px] uppercase cursor-pointer disabled:opacity-40 shrink-0"
                >
                  VINCULAR API KEY
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: Protocols */}
        {activeTab === 'PROTOCOLS' && (
          <div className="p-3 sm:p-4 flex-1 overflow-y-auto space-y-2.5 text-xs">
            {Object.values(PROTOCOLS).map((p) => (
              <div
                key={p.id}
                onClick={() => {
                  tacticalAudio.playClick();
                  onSelectProtocol(p.id);
                }}
                className={`p-3 rounded border cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                  selectedProtocol === p.id
                    ? 'bg-[#091824] border-cyan-400'
                    : 'bg-black/40 border-slate-800/80 hover:border-slate-700'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <span
                      className="text-[9px] px-1.5 py-0.2 rounded font-bold uppercase"
                      style={{ backgroundColor: `${p.color}25`, color: p.color, border: `1px solid ${p.color}60` }}
                    >
                      {p.badge}
                    </span>
                    <h3 className="font-warfare text-sm font-bold text-white">{p.name}</h3>
                    <span className="text-[10px] text-slate-500">| Max {p.maxLeverage}x</span>
                  </div>
                  <p className="text-[11px] text-slate-300">{p.description}</p>
                </div>
                <span className={`px-2.5 py-1 rounded text-[10px] font-bold shrink-0 ${selectedProtocol === p.id ? 'bg-cyan-500 text-black' : 'bg-black border border-slate-700 text-slate-300'}`}>
                  {selectedProtocol === p.id ? 'ACTIVO' : 'SELECCIONAR'}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Modal Footer */}
        <div className="border-t border-cyan-900/60 bg-[#091522] px-3 sm:px-4 py-2 flex items-center justify-between text-xs">
          <span className="text-[10px] text-slate-400">
            MOTOR: <strong className="text-cyan-400">{(PROTOCOLS[selectedProtocol] || PROTOCOLS.HYPERLIQUID).name}</strong>
          </span>
          <button
            onClick={() => {
              tacticalAudio.playClick();
              onClose();
            }}
            className="px-3 py-1 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs uppercase cursor-pointer"
          >
            VOLVER AL HUD
          </button>
        </div>
      </div>
    </div>
  );
};
