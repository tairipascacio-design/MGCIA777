import React, { Component, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { auth } from './firebase';
import { AuthGateScreen } from './components/AuthGateScreen';
import {
  AresXPersistedState,
  ensureUserProfileDoc,
  getUserScopedItem,
  loadUserAresXState,
  purgeLegacySharedStorage,
  removeUserScopedItem,
  saveUserAresXState,
  setUserScopedItem,
} from './services/userStateService';
import { useMarketStream } from './hooks/useMarketStream';
import { OrderSide, MarginMode, TradingSkill } from './types/trading';
import { ProtocolId, Web3WalletState } from './types/protocols';
import { TRADING_SKILLS_DATABASE } from './data/skillsDatabase';
import { HeaderHUD } from './components/HeaderHUD';
import { ChartHUD } from './components/ChartHUD';
import { OrderBookTapeHUD } from './components/OrderBookTapeHUD';
import { OrderExecutionPanel } from './components/OrderExecutionPanel';
import { TacticalAiPanel } from './components/TacticalAiPanel';
import { PositionsManager } from './components/PositionsManager';
import { SkillsDatabaseModal } from './components/SkillsDatabaseModal';
import { LiquidationRadar } from './components/LiquidationRadar';
import { AiCommsChat } from './components/AiCommsChat';
import { MetaMaskVaultModal } from './components/MetaMaskVaultModal';
import { BtcOracleTab } from './components/BtcOracleTab';
import { SweepHunterTab } from './components/SweepHunterTab';
import { UnifiedL1CommandBar } from './components/UnifiedL1CommandBar';
import { BtcOracleEngine, BtcOracleData, OracleVerdictType } from './services/btcOracleEngine';
import { SweepDetectorEngine } from './services/sweepDetector';
import {
  clearStoredAgentCredentials,
  connectMetaMask,
  DEFAULT_WALLET_STATE,
  getEthereumProvider,
} from './utils/web3Wallet';
import { HyperliquidExchangeService } from './utils/hyperliquidExchange';
import { fetchHyperliquidDirectInfo } from './utils/hyperliquidDirectClient';
import {
  EMPTY_ONCHAIN_SNAPSHOT,
  OnChainPositionsSnapshot,
  OnChainPositionView,
  mapHyperliquidToOnChainPositions,
  resolveOnChainPositionsSnapshot,
} from './utils/onChainPositions';
import {
  DEFAULT_PRO_RISK_LIMITS,
  ProBotPosition,
  ReconciliationReport,
  evaluateCircuitBreakers,
  evaluateExecutionQuality,
  reconcileOrdersAndPositions,
} from './services/proBotRiskEngine';
import { tacticalAudio } from './utils/audio';
import { TacticalNotificationService } from './utils/browserNotifications';
import { useSweepHunterAutonomous } from './hooks/useSweepHunterAutonomous';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useBackgroundKeepAlive } from './hooks/useBackgroundKeepAlive';
import { useVoiceCommander } from './hooks/useVoiceCommander';
import { SweepHunterTradeLog } from './types/sweepHunter';
import { safeReadJson } from './utils/safeFetch';
import { ARES_RISK_CONFIG } from './config/aresRiskConfig';
import { AlertTriangle, CheckCircle, X, Mic, Layers, Coins, Volume2, Crosshair, LogOut } from 'lucide-react';

interface TacticalErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

class TacticalErrorBoundary extends Component<
  { children: React.ReactNode },
  TacticalErrorBoundaryState
> {
  state: TacticalErrorBoundaryState = { hasError: false, errorMessage: null };

  static getDerivedStateFromError(error: Error): TacticalErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Error inesperado en la terminal ARES-X.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('ARES-X ErrorBoundary:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen w-full bg-[#04070b] text-slate-100 flex items-center justify-center p-4 font-mono-military">
          <div className="max-w-md w-full bg-[#070d14] border border-rose-500/60 rounded-lg p-6 space-y-4">
            <div className="flex items-center gap-2 text-rose-400 font-warfare font-bold uppercase text-sm">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span>Falla Táctica Recuperable</span>
            </div>
            <p className="text-xs text-slate-300 break-words leading-relaxed">
              {this.state.errorMessage}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => this.setState({ hasError: false, errorMessage: null })}
                className="flex-1 py-2 px-3 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold uppercase cursor-pointer"
              >
                Reintentar
              </button>
              <button
                type="button"
                onClick={() => signOut(auth).catch(() => {})}
                className="py-2 px-3 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold uppercase cursor-pointer"
              >
                Cerrar sesión
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [hydrationState, setHydrationState] = useState<{
    uid: string;
    persisted: AresXPersistedState | null;
    hasExistingDoc: boolean;
  } | null>(null);
  const [hydrationError, setHydrationError] = useState<string | null>(null);
  const [hydrationAttempt, setHydrationAttempt] = useState<number>(0);

  useEffect(() => {
    purgeLegacySharedStorage();
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (!user) {
        clearStoredAgentCredentials();
        setHydrationState(null);
        setHydrationError(null);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authUser) return;
    let cancelled = false;
    setHydrationError(null);
    setHydrationState((prev) => (prev?.uid === authUser.uid ? prev : null));

    (async () => {
      try {
        await ensureUserProfileDoc(authUser);
        const persisted = await loadUserAresXState(authUser.uid);
        if (!cancelled) {
          setHydrationState({
            uid: authUser.uid,
            persisted,
            hasExistingDoc: Boolean(persisted),
          });
        }
      } catch (err: any) {
        if (!cancelled) {
          setHydrationError(err?.message || 'Error cargando memoria privada del usuario en Firestore.');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [authUser, hydrationAttempt]);

  if (!authReady) {
    return (
      <div className="min-h-screen w-full bg-[#04070b] text-slate-100 flex items-center justify-center p-4 font-mono-military">
        <div className="flex flex-col items-center gap-3 text-center">
          <Crosshair className="w-8 h-8 text-cyan-400 animate-spin" style={{ animationDuration: '6s' }} />
          <p className="text-xs text-cyan-300 uppercase tracking-widest">
            VERIFICANDO SESIÓN ARES-X...
          </p>
        </div>
      </div>
    );
  }

  if (!authUser) {
    return <AuthGateScreen />;
  }

  if (hydrationError) {
    return (
      <div className="min-h-screen w-full bg-[#04070b] text-slate-100 flex items-center justify-center p-4 font-mono-military">
        <div className="max-w-md w-full bg-[#070d14] border border-rose-500/60 rounded-lg p-6 space-y-4">
          <div className="flex items-center gap-2 text-rose-400 font-warfare font-bold uppercase text-sm">
            <AlertTriangle className="w-5 h-5 shrink-0" />
            <span>Error de Sincronización Firestore</span>
          </div>
          <p className="text-xs text-slate-300 break-words leading-relaxed">{hydrationError}</p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHydrationAttempt((n) => n + 1)}
              className="flex-1 py-2 px-3 rounded bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold uppercase cursor-pointer"
            >
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => signOut(auth).catch(() => {})}
              className="flex items-center gap-1.5 py-2 px-3 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold uppercase cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Cerrar sesión</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!hydrationState || hydrationState.uid !== authUser.uid) {
    return (
      <div className="min-h-screen w-full bg-[#04070b] text-slate-100 flex items-center justify-center p-4 font-mono-military">
        <div className="flex flex-col items-center gap-3 text-center">
          <Crosshair className="w-8 h-8 text-cyan-400 animate-spin" style={{ animationDuration: '6s' }} />
          <p className="text-xs text-cyan-300 uppercase tracking-widest">
            CARGANDO MEMORIA AISLADA ({authUser.email || authUser.uid})...
          </p>
        </div>
      </div>
    );
  }

  return (
    <TacticalErrorBoundary>
      <AresTerminalWorkspace
        key={authUser.uid}
        authUser={authUser}
        initialPersistedState={hydrationState.persisted}
        hasExistingDocInitial={hydrationState.hasExistingDoc}
      />
    </TacticalErrorBoundary>
  );
}

interface AresTerminalWorkspaceProps {
  authUser: User;
  initialPersistedState: AresXPersistedState | null;
  hasExistingDocInitial: boolean;
}

function AresTerminalWorkspace({
  authUser,
  initialPersistedState,
  hasExistingDocInitial,
}: AresTerminalWorkspaceProps) {
  const uid = authUser.uid;
  const isLoggingOutRef = useRef<boolean>(false);
  const hasExistingDocRef = useRef<boolean>(hasExistingDocInitial);
  const lastSavedSignatureRef = useRef<string>('');

  const initialSymbol = initialPersistedState?.preferences?.selectedSymbol || 'BTC-PERP';
  const initialTimeframe = initialPersistedState?.preferences?.timeframe || '15m';

  // Live Market Stream
  const {
    assets,
    activeAsset,
    selectedSymbol,
    setSelectedSymbol,
    timeframe,
    setTimeframe,
    candles,
    btcCandles1h,
    btcCandles15m,
    bids,
    asks,
    trades,
    rsi,
    cvdDelta,
    orderbookImbalance,
    isLivePriceSynced,
    isDataStale,
    lastFeedUpdateAt,
    wsConnected,
    cloudTelemetry,
    disconnectStreams,
  } = useMarketStream(initialSymbol, uid);

  useEffect(() => {
    if (initialTimeframe && initialTimeframe !== '15m') {
      setTimeframe(initialTimeframe);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Main Workspace Tab: Chart vs BTC Oracle vs Sweeps/SFP Hunter (unified L1 system, zero duplicate Bot Pro tab)
  const [mainWorkspaceTab, setMainWorkspaceTab] = useState<'CHART' | 'ORACLE' | 'SWEEPS'>('CHART');

  // Protocol Engine Selection (Hyperliquid L1 Mainnet)
  const [selectedProtocol, setSelectedProtocol] = useState<ProtocolId>(() => {
    const p = initialPersistedState?.selectedProtocol;
    return p && (p === 'HYPERLIQUID' || p === 'GMX_V2' || p === 'DYDX') ? p : 'HYPERLIQUID';
  });

  // Web3 Wallet / MetaMask State with anti-zero shielded rehydration
  const [walletState, setWalletState] = useState<Web3WalletState>(() => {
    let saved = null;
    try {
      saved = localStorage.getItem('aresx_wallet_address');
      if (!saved) saved = getUserScopedItem(uid, 'imported_address');
      if (!saved) saved = initialPersistedState?.walletAddress || null;
    } catch {}

    let cachedL1: any = null;
    try {
      const rawL1 = localStorage.getItem('aresx_last_l1_state');
      if (rawL1) cachedL1 = JSON.parse(rawL1);
    } catch {}

    if (saved && /^0x[0-9a-fA-F]{40}$/.test(saved)) {
      const hlState = cachedL1?.hyperliquid || null;
      const eq = Number(hlState?.withdrawable ?? hlState?.accountValue ?? 0);
      return {
        ...DEFAULT_WALLET_STATE,
        address: saved,
        isConnected: true,
        isImported: true,
        usdcBalance: eq > 0 ? `${eq.toFixed(2)} USDC` : '0.00 USDC',
        hyperliquidState: hlState,
      };
    }
    return DEFAULT_WALLET_STATE;
  });

  // 100% On-Chain Single Source of Truth Snapshot with anti-zero rehydration
  const [onChainSnapshot, setOnChainSnapshot] = useState<OnChainPositionsSnapshot>(() => {
    try {
      const rawL1 = localStorage.getItem('aresx_last_l1_state');
      if (rawL1) {
        const parsed = JSON.parse(rawL1);
        if (parsed?.hyperliquid) {
          return {
            ...EMPTY_ONCHAIN_SNAPSHOT,
            isReconnecting: false,
            lastSyncedAt: parsed.timestamp || Date.now(),
            rawAssetPositions: parsed.hyperliquid.positions || [],
            openOrders: parsed.hyperliquid.openOrders || [],
          };
        }
      }
    } catch {}
    return EMPTY_ONCHAIN_SNAPSHOT;
  });
  const [closedCount, setClosedCount] = useState<number>(
    () => initialPersistedState?.closedCount ?? 0
  );
  const [totalRealizedPnl, setTotalRealizedPnl] = useState<number>(
    () => initialPersistedState?.totalRealizedPnl ?? 0
  );

  // Circuit Breaker Equity Anchors (real L1 equity only) & 45s OMS Reconciliation Report
  const [dailyStartEquityUsd, setDailyStartEquityUsd] = useState<number>(0);
  const [highWaterMarkUsd, setHighWaterMarkUsd] = useState<number>(0);
  const [omsReport, setOmsReport] = useState<ReconciliationReport | null>(null);
  const [lastOmsSyncAt, setLastOmsSyncAt] = useState<number | null>(null);

  // Dismissible inline + floating red toast alert (zero window.alert)
  const [terminalNotice, setTerminalNotice] = useState<{
    type: 'error' | 'success';
    message: string;
  } | null>(null);

  const pushTerminalAlert = useCallback((type: 'error' | 'success', message: string) => {
    setTerminalNotice({ type, message });
  }, []);

  // Trading Skills state
  const [skills, setSkills] = useState<TradingSkill[]>(() => {
    const savedActive = initialPersistedState?.strategies?.activeSkillIds;
    if (Array.isArray(savedActive)) {
      const activeSet = new Set(savedActive);
      return TRADING_SKILLS_DATABASE.map((s) => ({
        ...s,
        activeInRadar: activeSet.has(s.id),
      }));
    }
    return TRADING_SKILLS_DATABASE;
  });

  // AI Presets
  const [aiPreset, setAiPreset] = useState<{
    side: OrderSide;
    leverage: number;
    takeProfit: number;
    stopLoss: number;
  } | null>(null);

  // Modals & Connectivity
  const [showVaultModal, setShowVaultModal] = useState<boolean>(false);
  const [showSkillsModal, setShowSkillsModal] = useState<boolean>(false);
  const [showRadarModal, setShowRadarModal] = useState<boolean>(false);
  const [showCommsModal, setShowCommsModal] = useState<boolean>(false);
  const isOnline = useOnlineStatus();

  const memoryLoadedRef = useRef<boolean>(false);
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  const isLivePriceSyncedRef = useRef(isLivePriceSynced);
  isLivePriceSyncedRef.current = isLivePriceSynced;
  const recordTradeRef = useRef<((trade: SweepHunterTradeLog) => Promise<void>) | null>(null);

  // Live-marked On-Chain Positions derived exclusively from Hyperliquid clearinghouseState snapshot
  const onChainPositions: OnChainPositionView[] = useMemo(() => {
    return mapHyperliquidToOnChainPositions(
      onChainSnapshot.rawAssetPositions,
      onChainSnapshot.openOrders,
      assets
    );
  }, [onChainSnapshot.rawAssetPositions, onChainSnapshot.openOrders, assets]);

  const onChainPositionsRef = useRef<OnChainPositionView[]>(onChainPositions);
  onChainPositionsRef.current = onChainPositions;

  const isWalletReconnecting =
    Boolean(walletState.address) && (onChainSnapshot.isReconnecting || !isOnline || isDataStale);

  const liveEquityUsd = useMemo(() => {
    const eq = Number(walletState.hyperliquidState?.accountValue ?? 0);
    if (Number.isFinite(eq) && eq > 0) return eq;
    const w = Number(walletState.hyperliquidState?.withdrawable ?? 0);
    return Number.isFinite(w) && w > 0 ? w : 0;
  }, [walletState.hyperliquidState?.accountValue, walletState.hyperliquidState?.withdrawable]);

  useEffect(() => {
    if (liveEquityUsd <= 0) return;
    setDailyStartEquityUsd((prev) => (prev > 0 ? prev : liveEquityUsd));
    setHighWaterMarkUsd((prev) => Math.max(prev, liveEquityUsd));
  }, [liveEquityUsd]);

  const proBotOpenPositions: ProBotPosition[] = useMemo(
    () =>
      onChainPositions.map((p) => ({
        id: p.id,
        clientOrderId: p.id,
        symbol: p.symbol,
        side: p.side,
        strategy: 'BREAKOUT_MOMENTUM',
        mode: 'LIVE',
        entryPrice: p.entryPrice,
        markPrice: p.markPrice,
        quantity: p.absSzi,
        notionalUsd: p.notionalUsd,
        marginUsd: p.margin,
        leverage: p.leverage,
        stopLoss: p.stopLoss ?? 0,
        takeProfit: p.takeProfit ?? 0,
        initialStopLoss: p.stopLoss ?? 0,
        reduceOnlyProtected: p.hasOnChainSl,
        breakEvenMoved: Boolean(p.breakEvenActivated),
        partialClosed50: false,
        feesPaidUsd: 0,
        fundingPaidUsd: 0,
        unrealizedPnlUsd: p.pnl,
        openedAt: p.openedAt,
      })),
    [onChainPositions]
  );

  const circuitBreaker = useMemo(
    () =>
      evaluateCircuitBreakers({
        currentEquityUsd: liveEquityUsd,
        dailyStartEquityUsd,
        highWaterMarkUsd,
        openPositions: proBotOpenPositions,
        limits: DEFAULT_PRO_RISK_LIMITS,
      }),
    [liveEquityUsd, dailyStartEquityUsd, highWaterMarkUsd, proBotOpenPositions]
  );

  const executionQuality = useMemo(
    () =>
      evaluateExecutionQuality({
        symbol: activeAsset.symbol,
        bestBid: bids[0]?.price || activeAsset.currentPrice,
        bestAsk: asks[asks.length - 1]?.price || activeAsset.currentPrice,
        volume24hUsd: activeAsset.volume24h || 20_000_000,
        maxSpreadPct: DEFAULT_PRO_RISK_LIMITS.maxSpreadPct,
        minVolume24hUsd: DEFAULT_PRO_RISK_LIMITS.minVolume24hUsd,
      }),
    [activeAsset.symbol, activeAsset.currentPrice, activeAsset.volume24h, bids, asks]
  );

  // UI Settings & Full-App Voice Narrator
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    const initial = initialPersistedState?.preferences?.soundEnabled ?? true;
    tacticalAudio.isMuted = !initial;
    return initial;
  });
  const [scanlinesEnabled, setScanlinesEnabled] = useState<boolean>(
    () => initialPersistedState?.preferences?.scanlinesEnabled ?? true
  );
  const [voiceNarratorEnabled, setVoiceNarratorEnabled] = useState<boolean>(() => {
    if (typeof initialPersistedState?.preferences?.voiceNarratorEnabled === 'boolean') {
      const initial = initialPersistedState.preferences.voiceNarratorEnabled;
      tacticalAudio.voiceNarratorEnabled = initial;
      return initial;
    }
    const saved = getUserScopedItem(uid, 'voice_narrator');
    const initial = saved === null ? true : saved === 'true';
    tacticalAudio.voiceNarratorEnabled = initial;
    return initial;
  });

  const walletAddressRef = useRef<string | null>(walletState.address);
  walletAddressRef.current = walletState.address;
  const updateOracleRef = useRef<(() => void) | null>(null);
  const backgroundTickRef = useRef<number>(0);
  const lastHiddenAtRef = useRef<number>(0);

  // BTC Price from assets (or activeAsset if BTC is active)
  const btcAsset = assets.find((a) => a.symbol === 'BTC-PERP') || activeAsset;

  const effectiveBtc1h = btcCandles1h.length >= 2 ? btcCandles1h : candles;
  const effectiveBtc15m = btcCandles15m.length >= 2 ? btcCandles15m : candles;

  // Quantitative BTC Oracle Data (Direccional ±0.30% + candado DATA_STALE)
  const [oracleData, setOracleData] = useState<BtcOracleData>(() =>
    BtcOracleEngine.evaluateOracle(
      btcAsset.currentPrice,
      effectiveBtc1h,
      effectiveBtc15m,
      isDataStale ? 'DATA_STALE' : 'LIVE_HYPERLIQUID'
    )
  );

  // Oracle 5-second high-frequency reevaluation interval
  const updateOracleCalculations = useCallback(() => {
    const activeBtcSweep =
      effectiveBtc15m.length >= 22
        ? SweepDetectorEngine.detectLiquiditySweep(effectiveBtc15m, 20, 'BTC-PERP')
        : null;
    const updated = BtcOracleEngine.evaluateOracle(
      btcAsset.currentPrice,
      effectiveBtc1h,
      effectiveBtc15m,
      isDataStale ? 'DATA_STALE' : 'LIVE_HYPERLIQUID',
      activeBtcSweep
        ? {
            hasConfirmedSslSweep: activeBtcSweep.type === 'SSL_SWEEP_BULLISH',
            hasConfirmedBslSweep: activeBtcSweep.type === 'BSL_SWEEP_BEARISH',
          }
        : undefined
    );
    setOracleData(updated);
  }, [btcAsset.currentPrice, effectiveBtc1h, effectiveBtc15m, isDataStale]);

  useEffect(() => {
    updateOracleRef.current = updateOracleCalculations;
  }, [updateOracleCalculations]);

  useEffect(() => {
    updateOracleCalculations();
    const oracleTimer = setInterval(updateOracleCalculations, 5000);
    return () => clearInterval(oracleTimer);
  }, [updateOracleCalculations]);

  // Import or silently refresh wallet address (Hyperliquid L1 Direct + Arbitrum One fallback)
  const handleImportWallet = useCallback(
    async (address: string, silent = false): Promise<boolean> => {
      if (isLoggingOutRef.current) return false;
      if (!address || !address.trim()) {
        try {
          localStorage.removeItem('aresx_wallet_address');
          localStorage.removeItem('aresx_last_l1_state');
        } catch {}
        removeUserScopedItem(uid, 'imported_address');
        setWalletState({
          ...DEFAULT_WALLET_STATE,
        });
        setOnChainSnapshot((prev) => resolveOnChainPositionsSnapshot(prev, { type: 'DISCONNECT' }));
        return false;
      }
      try {
        let data: any = null;
        let syncSuccess = false;
        try {
          const res = await fetch('/api/wallet/sync-imported', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ address }),
          });
          const contentType = res.headers.get('content-type') || '';
          if (res.ok && contentType.includes('application/json')) {
            const parsed = await safeReadJson(res, 'Wallet Sync');
            if (parsed?.success) {
              data = parsed;
              syncSuccess = true;
            }
          }
        } catch {}

        if (!syncSuccess) {
          // Direct fallback to Hyperliquid Mainnet Info API (no proxy 503 HTML issues)
          const [chState, opOrders] = await Promise.all([
            fetchHyperliquidDirectInfo({ type: 'clearinghouseState', user: address }),
            fetchHyperliquidDirectInfo({ type: 'openOrders', user: address }),
          ]);
          data = {
            success: true,
            address,
            ethBalance: '0.0000 ETH',
            arbUsdcBalance: '0.00 USDC',
            hyperliquid: {
              accountValue: parseFloat(chState?.marginSummary?.accountValue || '0'),
              totalRawUsd: parseFloat(chState?.marginSummary?.totalRawUsd || '0'),
              withdrawable: parseFloat(chState?.withdrawable || '0'),
              totalMarginUsed: parseFloat(chState?.marginSummary?.totalMarginUsed || '0'),
              positions: chState?.assetPositions || [],
              openOrders: Array.isArray(opOrders) ? opOrders : [],
              recentFills: [],
              registeredAgents: [],
            },
          };
        }

        if (isLoggingOutRef.current) return false;

        const hlWithdrawable = Number(data?.hyperliquid?.withdrawable ?? 0);
        const hlEquity = Number(data?.hyperliquid?.accountValue ?? 0);
        const availableReal = hlWithdrawable > 0 ? hlWithdrawable : hlEquity;
        const formattedUsdc = `${Math.max(0, availableReal).toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })} USDC`;

        try {
          localStorage.setItem('aresx_wallet_address', data.address);
          localStorage.setItem(
            'aresx_last_l1_state',
            JSON.stringify({
              address: data.address,
              hyperliquid: data.hyperliquid,
              ethBalance: data.ethBalance,
              arbUsdcBalance: data.arbUsdcBalance,
              timestamp: Date.now(),
            })
          );
        } catch {}

        setUserScopedItem(uid, 'imported_address', data.address);
        const registeredAgents: any[] = Array.isArray(data?.hyperliquid?.registeredAgents)
          ? data.hyperliquid.registeredAgents
          : [];

        setOnChainSnapshot((prev) =>
          resolveOnChainPositionsSnapshot(prev, {
            type: 'SYNC_SUCCESS',
            walletAddress: data.address,
            rawAssetPositions: Array.isArray(data?.hyperliquid?.positions)
              ? data.hyperliquid.positions
              : [],
            openOrders: Array.isArray(data?.hyperliquid?.openOrders)
              ? data.hyperliquid.openOrders
              : [],
            liveAssets: assetsRef.current,
          })
        );

        setWalletState((prev) => {
          const updatedAgent = prev.agentWallet
            ? {
                ...prev.agentWallet,
                onChainApproved: registeredAgents.some(
                  (a: any) =>
                    (a?.address || '').toLowerCase() === prev.agentWallet?.address?.toLowerCase()
                ),
              }
            : null;

          return {
            ...prev,
            isConnected: true,
            address: data.address,
            chainId: 42161,
            chainName: 'Arbitrum One / Hyperliquid L1',
            ethBalance: data.ethBalance || prev.ethBalance || '0.0000 ETH',
            arbUsdcBalance: data.arbUsdcBalance || prev.arbUsdcBalance || '0.00 USDC',
            usdcBalance: formattedUsdc,
            isAuthorized: true,
            isImported: true,
            hyperliquidState: data.hyperliquid,
            agentWallet: updatedAgent,
          };
        });

        if (!silent) {
          tacticalAudio.playWalletSync();
          tacticalAudio.speakTacticalVoice('Billetera real sincronizada con Hyperliquid y Arbitrum.', {
            priority: 'high',
          });
          setTerminalNotice({
            type: 'success',
            message: `Billetera ${data.address.slice(0, 8)}... sincronizada on-chain (${formattedUsdc} disponibles en Hyperliquid L1).`,
          });
        }
        return true;
      } catch (e: any) {
        // Anti-Zero Rule: Never wipe equity or positions to 0 on sync error; preserve last valid cached L1 state
        try {
          const cachedLast = localStorage.getItem('aresx_last_l1_state');
          if (cachedLast) {
            const parsed = JSON.parse(cachedLast);
            if (parsed?.hyperliquid) {
              const cachedEq = Number(parsed.hyperliquid.withdrawable || parsed.hyperliquid.accountValue || 0);
              setWalletState((prev) => ({
                ...prev,
                isConnected: true,
                address: address,
                usdcBalance: `${cachedEq.toFixed(2)} USDC`,
                hyperliquidState: parsed.hyperliquid,
              }));
              setOnChainSnapshot((prev) =>
                resolveOnChainPositionsSnapshot(prev, {
                  type: 'SYNC_SUCCESS',
                  walletAddress: address,
                  rawAssetPositions: parsed.hyperliquid.positions || [],
                  openOrders: parsed.hyperliquid.openOrders || [],
                  liveAssets: assetsRef.current,
                })
              );
            }
          }
        } catch {}

        setOnChainSnapshot((prev) =>
          resolveOnChainPositionsSnapshot(prev, {
            type: 'SYNC_ERROR',
            walletAddress: address,
            errorMessage: e?.message || 'Pérdida temporal de enlace con Hyperliquid L1',
          })
        );
        if (!silent) {
          setTerminalNotice({
            type: 'error',
            message: `Error de enlace L1 (manteniendo último estado seguro): ${e?.message || e}`,
          });
        }
        return false;
      }
    },
    [uid]
  );

  // Real-time background wallet & Hyperliquid positions sync every 4 seconds
  useEffect(() => {
    if (!walletState.address || !walletState.isConnected) return;
    const addr = walletState.address;
    const walletPoll = setInterval(() => {
      handleImportWallet(addr, true);
    }, 4000);
    return () => clearInterval(walletPoll);
  }, [walletState.address, walletState.isConnected, handleImportWallet]);

  // Auto-sync saved user address or detected MetaMask account on load
  useEffect(() => {
    const saved =
      getUserScopedItem(uid, 'imported_address') ||
      initialPersistedState?.walletAddress ||
      null;
    if (saved && saved.startsWith('0x') && saved.length === 42) {
      handleImportWallet(saved, true);
      return;
    }

    const provider = getEthereumProvider();
    if (provider) {
      if (provider.selectedAddress) {
        handleImportWallet(provider.selectedAddress, true);
      } else {
        provider.request?.({ method: 'eth_accounts' }).then((accs: string[]) => {
          if (!isLoggingOutRef.current && accs && accs[0]) {
            handleImportWallet(accs[0], true);
          }
        }).catch(() => {});
      }

      const onAccountsChanged = (accounts: string[]) => {
        if (isLoggingOutRef.current) return;
        if (!accounts || accounts.length === 0) {
          setWalletState((prev) => ({ ...prev, isConnected: false, address: null, isImported: false }));
          removeUserScopedItem(uid, 'imported_address');
        } else {
          handleImportWallet(accounts[0]);
        }
      };
      const onChainChanged = (chainIdHex: string) => {
        if (isLoggingOutRef.current) return;
        const chainId = parseInt(chainIdHex, 16);
        setWalletState((prev) => ({ ...prev, chainId }));
      };

      provider.on?.('accountsChanged', onAccountsChanged);
      provider.on?.('chainChanged', onChainChanged);
      return () => {
        provider.removeListener?.('accountsChanged', onAccountsChanged);
        provider.removeListener?.('chainChanged', onChainChanged);
      };
    }
  }, [handleImportWallet, initialPersistedState?.walletAddress, uid]);

  // Connect MetaMask handler
  const handleConnectWallet = async () => {
    try {
      const state = await connectMetaMask();
      setWalletState((prev) => ({ ...prev, ...state }));
      if (state.address) {
        setUserScopedItem(uid, 'imported_address', state.address);
      }
      tacticalAudio.playWalletSync();
      tacticalAudio.speakTacticalVoice('Billetera MetaMask conectada al terminal.');
    } catch (e: any) {
      tacticalAudio.playKlaxon();
      setTerminalNotice({
        type: 'error',
        message: `MetaMask: ${e?.message || e}`,
      });
    }
  };

  const handleDisconnectWallet = () => {
    removeUserScopedItem(uid, 'imported_address');
    clearStoredAgentCredentials();
    setWalletState(DEFAULT_WALLET_STATE);
    setOnChainSnapshot((prev) => resolveOnChainPositionsSnapshot(prev, { type: 'DISCONNECT' }));
    tacticalAudio.playToggle(false);
    tacticalAudio.speakTacticalVoice('Billetera desconectada del terminal.');
  };

  // Toggle Sound (Arcade + Cash Register)
  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    tacticalAudio.isMuted = !next;
    if (next) {
      tacticalAudio.unlockAudio();
      tacticalAudio.playToggle(true);
      tacticalAudio.speakTacticalVoice('Audio de maquinitas y alertas activado.', { force: true });
    }
  };

  // Toggle Full-App Voice Narrator
  const handleToggleVoiceNarrator = useCallback(
    (force?: boolean) => {
      const next = typeof force === 'boolean' ? force : !voiceNarratorEnabled;
      setVoiceNarratorEnabled(next);
      tacticalAudio.voiceNarratorEnabled = next;
      setUserScopedItem(uid, 'voice_narrator', String(next));
      tacticalAudio.playToggle(next);
      if (next) {
        tacticalAudio.speakTacticalVoice(
          'Narrador de voz activado. Escucharás todo lo que ocurra en la terminal.',
          { priority: 'high', force: true }
        );
      } else {
        tacticalAudio.stopSpeaking();
      }
    },
    [uid, voiceNarratorEnabled]
  );

  // Toggle skill active state in radar
  const handleToggleSkill = (skillId: string) => {
    const current = skills.find((s) => s.id === skillId);
    tacticalAudio.playToggle(!(current?.activeInRadar ?? false));
    setSkills((prev) =>
      prev.map((s) => (s.id === skillId ? { ...s, activeInRadar: !s.activeInRadar } : s))
    );
  };

  // Record confirmed REAL on-chain execution into learning log & immediately resync clearinghouseState (ZERO local positions)
  const handleExecuteOrder = useCallback(
    (order: {
      id?: string;
      symbol: string;
      side: OrderSide;
      margin: number;
      leverage: number;
      marginMode: MarginMode;
      takeProfit?: number;
      stopLoss?: number;
      initialStopLoss?: number;
      protocol: ProtocolId;
      source?: 'AUTONOMOUS_AI' | 'MANUAL_OPERATOR';
      txHash?: string;
      cloid?: string;
      entryPriceOverride?: number;
    }) => {
      const clampedLeverage = Math.min(ARES_RISK_CONFIG.maxLeverage, Math.max(1, order.leverage));
      const orderId = order.id || order.txHash || `hl_${Date.now().toString(36)}`;
      const targetAsset = assetsRef.current.find((a) => a.symbol === order.symbol) || activeAsset;
      const execPrice = order.entryPriceOverride || targetAsset.currentPrice;
      const defaultProtectiveSl =
        order.stopLoss && order.stopLoss > 0
          ? order.stopLoss
          : Number((order.side === 'LONG' ? execPrice * 0.985 : execPrice * 1.015).toFixed(2));

      if (order.source !== 'AUTONOMOUS_AI') {
        tacticalAudio.speakTacticalVoice(
          `Orden ${order.side} enviada a Hyperliquid en ${order.symbol.replace('-PERP', '')} a ${execPrice.toFixed(2)} dólares.`
        );
      }

      // Immediately refresh clearinghouseState & openOrders from Hyperliquid L1 (single source of truth)
      if (walletState.address) {
        const addr = walletState.address;
        handleImportWallet(addr, true);
        setTimeout(() => {
          handleImportWallet(addr, true);
        }, 1200);
      }

      if (order.source !== 'AUTONOMOUS_AI' && recordTradeRef.current) {
        const sweepSig = SweepDetectorEngine.detectLiquiditySweep(candles, 20, order.symbol);
        const fbSig = SweepDetectorEngine.detectFalseBreakout(candles, cvdDelta);
        recordTradeRef.current({
          id: orderId,
          timestamp: Date.now(),
          symbol: order.symbol,
          side: order.side,
          entryPrice: execPrice,
          margin: order.margin,
          leverage: clampedLeverage,
          takeProfit:
            order.takeProfit ||
            Number((execPrice * (order.side === 'LONG' ? 1.035 : 0.965)).toFixed(2)),
          stopLoss: defaultProtectiveSl,
          status: 'OPEN',
          strategyUsed: 'Ejecución Real Operador On-Chain',
          reason: `Orden real en ${order.protocol} (${clampedLeverage}x ${order.marginMode} · ${order.txHash || orderId}) · TP/SL On-Chain`,
          protocol: order.protocol,
          txHash: order.txHash || orderId,
          cloid: order.cloid,
          isBotSession: false,
          source: 'MANUAL_OPERATOR',
          sweepType: sweepSig.type !== 'NONE' ? sweepSig.type : 'MANUAL_OPERATOR',
          wickRatio: sweepSig.wickRatio,
          volumeMultiplier: sweepSig.volumeMultiplier,
          falseBreakoutStatus: fbSig.status,
          rsi15m: oracleData.rsi15m.value,
          atr1h: oracleData.atr1h.value,
          orderbookImbalance,
          cvdDelta,
        });
      }
    },
    [activeAsset, candles, cvdDelta, handleImportWallet, oracleData, orderbookImbalance, walletState.address]
  );

  // Direct on-chain reduceOnly close for Hyperliquid positions
  const handleCloseHyperliquidPosition = useCallback(async (coin: string, szi: number, markPrice: number) => {
    const agentPk = walletState.agentWallet?.privateKey;
    if (!agentPk) {
      setShowVaultModal(true);
      throw new Error('Configura o autoriza tu Agent Wallet Key en BÓVEDA WEB3 -> AGENT WALLET L1 antes de cerrar on-chain.');
    }

    const hlPositions = walletState.hyperliquidState?.positions || [];
    const matchingHl = hlPositions.find(
      (item: any) => String(item?.position?.coin || '').toUpperCase() === coin.toUpperCase()
    );
    const hlUnrealized = parseFloat(matchingHl?.position?.unrealizedPnl || '0') || 0;

    const closeSide: OrderSide = szi > 0 ? 'SHORT' : 'LONG';
    const result = await HyperliquidExchangeService.placeOrder({
      symbol: `${coin}-PERP`,
      side: closeSide,
      marginUsdc: 0,
      leverage: 1,
      marginMode: ARES_RISK_CONFIG.marginMode,
      price: markPrice,
      reduceOnly: true,
      exactCoinSize: Math.abs(szi),
      agentPrivateKey: agentPk,
      userAddress: walletState.address || undefined,
    });

    if (result.alreadyClosedOnChain) {
      tacticalAudio.playClick();
      setTerminalNotice({
        type: 'success',
        message: result.protocolResponse,
      });
      if (walletState.address) {
        await handleImportWallet(walletState.address, true);
      }
      return;
    }

    if (hlUnrealized > 0) {
      tacticalAudio.playCashRegister();
      tacticalAudio.speakTacticalVoice(
        `¡Cachín! Trade positivo cerrado en ${coin}. Ganancia de ${hlUnrealized.toFixed(2)} dólares.`,
        { priority: 'high' }
      );
      TacticalNotificationService.notify(
        `💰 ¡CACHÍN! +$${hlUnrealized.toFixed(2)} en ${coin}`,
        `Posición cerrada en positivo en Hyperliquid L1.`
      );
    } else {
      tacticalAudio.playClick();
      tacticalAudio.speakTacticalVoice(`Posición ${coin} cerrada en Hyperliquid.`);
    }
    setTerminalNotice({
      type: 'success',
      message: result.protocolResponse,
    });
    if (walletState.address) {
      await handleImportWallet(walletState.address, true);
    }
  }, [handleImportWallet, walletState.address, walletState.agentWallet?.privateKey, walletState.hyperliquidState?.positions]);

  // Direct on-chain order cancel on Hyperliquid L1
  const handleCancelHyperliquidOrder = useCallback(async (coin: string, oid: number) => {
    const agentPk = walletState.agentWallet?.privateKey;
    if (!agentPk) {
      setShowVaultModal(true);
      throw new Error('Configura o autoriza tu Agent Wallet L1 en BÓVEDA WEB3 antes de cancelar órdenes.');
    }
    const res = await HyperliquidExchangeService.cancelOrder({
      coin,
      oid,
      agentPrivateKey: agentPk,
    });
    tacticalAudio.playVictory();
    setTerminalNotice({
      type: 'success',
      message: res.message,
    });
    if (walletState.address) {
      await handleImportWallet(walletState.address, true);
    }
  }, [handleImportWallet, walletState.address, walletState.agentWallet?.privateKey]);

  // Direct on-chain Break-Even trigger order for any Hyperliquid position
  const handleActivateBreakEvenOnChain = useCallback(
    async (coin: string, szi: number, entryPrice: number, silent = false) => {
      const agentPk = walletState.agentWallet?.privateKey;
      if (!agentPk) {
        if (!silent) {
          setShowVaultModal(true);
          throw new Error('Configura o autoriza tu Agent Wallet L1 en BÓVEDA WEB3 para blindar Break-Even on-chain.');
        }
        return;
      }
      const posSide: OrderSide = szi >= 0 ? 'LONG' : 'SHORT';
      const feeCoveredBePrice = Number(
        (posSide === 'LONG'
          ? entryPrice * (1 + ARES_RISK_CONFIG.feeBufferPct)
          : entryPrice * (1 - ARES_RISK_CONFIG.feeBufferPct)
        ).toFixed(2)
      );
      const openOrdersForCoin = (walletState.hyperliquidState?.openOrders || []).filter(
        (ord: any) => String(ord?.coin || '').toUpperCase() === coin.replace('-PERP', '').toUpperCase() && ord?.reduceOnly
      );
      const staleSlOids = openOrdersForCoin
        .filter((ord: any) => {
          const trigPx = parseFloat(ord?.triggerPx || ord?.limitPx || '0');
          if (!trigPx) return false;
          // Cancel older inferior reduceOnly SL orders (keep TP orders above/below entry on winning side)
          return posSide === 'LONG' ? trigPx < feeCoveredBePrice : trigPx > feeCoveredBePrice;
        })
        .map((ord: any) => Number(ord.oid))
        .filter((oid: number) => Number.isFinite(oid) && oid > 0);

      const res = await HyperliquidExchangeService.placeStopLossTrigger({
        coin,
        positionSide: posSide,
        coinSize: Math.abs(szi),
        stopPrice: feeCoveredBePrice,
        agentPrivateKey: agentPk,
        userAddress: walletState.address || undefined,
        cancelOrderOids: staleSlOids,
      });
      if (res.alreadyClosedOnChain) {
        tacticalAudio.playClick();
        setTerminalNotice({
          type: 'success',
          message: res.message,
        });
        if (walletState.address) {
          await handleImportWallet(walletState.address, true);
        }
        return;
      }
      tacticalAudio.playVictory();
      setTerminalNotice({
        type: 'success',
        message: res.message,
      });
      if (walletState.address) {
        await handleImportWallet(walletState.address, true);
      }
    },
    [handleImportWallet, walletState.address, walletState.agentWallet?.privateKey, walletState.hyperliquidState?.openOrders]
  );

  // Direct on-chain 50% partial close for Hyperliquid positions
  const handlePartialCloseHyperliquidPosition = useCallback(
    async (coin: string, szi: number, markPrice: number) => {
      const agentPk = walletState.agentWallet?.privateKey;
      if (!agentPk) {
        setShowVaultModal(true);
        const msg =
          'Autoriza tu Agent Wallet L1 en la barra superior antes de cerrar 50% on-chain.';
        setTerminalNotice({ type: 'error', message: msg });
        throw new Error(msg);
      }

      const closeSide: OrderSide = szi > 0 ? 'SHORT' : 'LONG';
      const result = await HyperliquidExchangeService.placeOrder({
        symbol: `${coin}-PERP`,
        side: closeSide,
        marginUsdc: 0,
        leverage: 1,
        marginMode: ARES_RISK_CONFIG.marginMode,
        price: markPrice,
        reduceOnly: true,
        exactCoinSize: Math.abs(szi) * 0.5,
        agentPrivateKey: agentPk,
        userAddress: walletState.address || undefined,
      });

      tacticalAudio.playCashRegister();
      setTerminalNotice({
        type: 'success',
        message: `Parcial 50% ejecutada on-chain (${coin}): ${result.protocolResponse}`,
      });
      if (walletState.address) {
        await handleImportWallet(walletState.address, true);
      }
    },
    [handleImportWallet, walletState.address, walletState.agentWallet?.privateKey]
  );

  // OMS 45s Automatic Reconciliation against real Hyperliquid clearinghouseState + openOrders
  const handleReconcileOms = useCallback(() => {
    const rawOrders = onChainSnapshot.openOrders || [];
    const exchangeOrders = rawOrders.map((ord: any) => {
      const coin = String(ord?.coin || '').replace(/-PERP$/i, '').toUpperCase();
      const explicit = String(ord?.tpsl || ord?.orderType || '').toLowerCase();
      const type: 'SL' | 'TP' | 'LIMIT' = ord?.reduceOnly
        ? explicit.includes('tp') || explicit.includes('take profit')
          ? 'TP'
          : 'SL'
        : 'LIMIT';
      return {
        oid: String(ord?.oid || ''),
        symbol: `${coin}-PERP`,
        reduceOnly: Boolean(ord?.reduceOnly),
        type,
      };
    });
    const report = reconcileOrdersAndPositions(proBotOpenPositions, exchangeOrders, Date.now());
    setOmsReport(report);
    setLastOmsSyncAt(report.checkedAt);
  }, [onChainSnapshot.openOrders, proBotOpenPositions]);

  useEffect(() => {
    handleReconcileOms();
    const omsTimer = setInterval(handleReconcileOms, 45000);
    return () => clearInterval(omsTimer);
  }, [handleReconcileOms]);

  // Autonomous Sweep Hunter Trading Engine (CEREBRO ÚNICO ARES-X -> Circuit Breakers L1 -> Motor L1)
  const {
    isAiAutonomyEnabled,
    toggleAiAutonomy,
    geminiVetoEnabled,
    toggleGeminiVeto,
    autonomousStatus,
    unifiedVerdict,
    shieldStatusMessage,
    tradeLogs,
    lastDecision,
    decisionHistory,
    learningProfile,
    sessionStats,
    totalAutonomousPnl,
    winRatePct,
    signalTtlMs,
    setSignalTtlMs,
    armCloudAutonomy,
    disarmCloudAutonomy,
    executeUnifiedStrike,
    recordTradeEvent,
    resetLearnedMemory,
    resetBotSession,
  } = useSweepHunterAutonomous({
    uid,
    hydratedUserState: initialPersistedState,
    assets,
    activeAsset,
    isLivePriceSynced,
    candles,
    cvdDelta,
    oracleData,
    orderbookImbalance,
    selectedProtocol,
    walletState,
    positions: onChainPositions,
    circuitBreakerGate: {
      allowed: circuitBreaker.allowed,
      reasons: circuitBreaker.reasons,
    },
    onExecuteOrder: handleExecuteOrder,
    onOrderError: (exactError) => {
      tacticalAudio.playKlaxon();
      setTerminalNotice({ type: 'error', message: exactError });
    },
    onSyncWallet: async () => {
      if (walletState.address) {
        await handleImportWallet(walletState.address, true);
      }
    },
    btcCandles15m: effectiveBtc15m,
    btcPrice: btcAsset.currentPrice,
    cloudTelemetry,
    bestBid: bids[0]?.price,
    bestAsk: asks[asks.length - 1]?.price,
  });

  useEffect(() => {
    recordTradeRef.current = recordTradeEvent;
  }, [recordTradeEvent]);

  // Background Keep-Alive (Worker Heartbeat + Silent Audio + MediaSession + WakeLock + Foreground Resync)
  const keepAlive = useBackgroundKeepAlive({
    uid,
    onBackgroundTick: () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        if (!lastHiddenAtRef.current) {
          lastHiddenAtRef.current = Date.now();
        }
        backgroundTickRef.current += 1;
        updateOracleRef.current?.();
        if (walletAddressRef.current && backgroundTickRef.current % 4 === 0) {
          handleImportWallet(walletAddressRef.current, true);
        }
      }
    },
    onResumeFromBackground: () => {
      const hiddenDuration = lastHiddenAtRef.current ? Date.now() - lastHiddenAtRef.current : 0;
      lastHiddenAtRef.current = 0;
      updateOracleRef.current?.();
      if (walletAddressRef.current) {
        handleImportWallet(walletAddressRef.current, true);
      }
      if (hiddenDuration > 12000) {
        tacticalAudio.playRadarPing();
        tacticalAudio.speakTacticalVoice('Regresando a primer plano. Terminal resincronizada con Hyperliquid.');
      }
    },
  });

  useEffect(() => {
    if (typeof initialPersistedState?.preferences?.backgroundModeEnabled === 'boolean') {
      keepAlive.setBackgroundModeEnabled(initialPersistedState.preferences.backgroundModeEnabled);
      setUserScopedItem(
        uid,
        'background_mode',
        String(initialPersistedState.preferences.backgroundModeEnabled)
      );
    }
    memoryLoadedRef.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist user-isolated state EXCLUSIVELY to Firestore users/{uid}/aresx_state/main (NEVER private keys)
  useEffect(() => {
    if (!memoryLoadedRef.current || isLoggingOutRef.current) return;

    const payload: Omit<AresXPersistedState, 'uid' | 'createdAt' | 'updatedAt'> = {
      walletAddress: walletState.address,
      selectedProtocol,
      config: {
        signalTtlMs,
        isAiAutonomyEnabled,
        geminiVetoEnabled,
        maxLeverage: ARES_RISK_CONFIG.maxLeverage,
        marginMode: ARES_RISK_CONFIG.marginMode,
      },
      preferences: {
        selectedSymbol,
        timeframe,
        soundEnabled,
        scanlinesEnabled,
        voiceNarratorEnabled,
        backgroundModeEnabled: keepAlive.backgroundModeEnabled,
      },
      strategies: {
        activeSkillIds: skills.filter((s) => s.activeInRadar).map((s) => s.id),
        activeStrategyMode: 'CEREBRO_UNICO_5_MOTORES',
      },
      decisionHistory,
      tradeHistory: tradeLogs,
      learningProfile,
      sessionStats,
      closedCount,
      totalRealizedPnl,
    };

    const sig = JSON.stringify(payload);
    if (lastSavedSignatureRef.current === sig) return;
    if (hasExistingDocInitial && lastSavedSignatureRef.current === '') {
      // Capture initial hydrated signature first so we avoid an unnecessary boot write
      lastSavedSignatureRef.current = sig;
      return;
    }

    const timer = setTimeout(() => {
      if (isLoggingOutRef.current) return;
      saveUserAresXState(uid, payload, hasExistingDocRef.current)
        .then(() => {
          hasExistingDocRef.current = true;
          lastSavedSignatureRef.current = sig;
        })
        .catch((err) => {
          console.error('Firestore persistence warning:', err);
        });
    }, 1200);

    return () => clearTimeout(timer);
  }, [
    closedCount,
    decisionHistory,
    geminiVetoEnabled,
    hasExistingDocInitial,
    isAiAutonomyEnabled,
    keepAlive.backgroundModeEnabled,
    learningProfile,
    scanlinesEnabled,
    selectedProtocol,
    selectedSymbol,
    sessionStats,
    signalTtlMs,
    skills,
    soundEnabled,
    timeframe,
    totalRealizedPnl,
    tradeLogs,
    uid,
    voiceNarratorEnabled,
    walletState.address,
  ]);

  const handleLogout = useCallback(async () => {
    isLoggingOutRef.current = true;
    try {
      disconnectStreams();
      fetch('/api/cloud/disarm', { method: 'POST' }).catch(() => {});
      clearStoredAgentCredentials();
      setWalletState(DEFAULT_WALLET_STATE);
      setOnChainSnapshot(EMPTY_ONCHAIN_SNAPSHOT);
      setClosedCount(0);
      setTotalRealizedPnl(0);
      setDailyStartEquityUsd(0);
      setHighWaterMarkUsd(0);
      setOmsReport(null);
      setLastOmsSyncAt(null);
      setAiPreset(null);
      tacticalAudio.stopSpeaking();
      tacticalAudio.stopSilentKeepAlive();
      await signOut(auth);
    } catch (err: any) {
      isLoggingOutRef.current = false;
      setTerminalNotice({
        type: 'error',
        message: `Error al cerrar sesión: ${err?.message || err}`,
      });
    }
  }, [disconnectStreams]);

  const handleResetAllMemory = useCallback(async () => {
    await resetLearnedMemory();
    setClosedCount(0);
    setTotalRealizedPnl(0);
  }, [resetLearnedMemory]);

  const hasDanger = onChainPositions.some(
    (p) =>
      p.liquidationPrice > 0 &&
      ((p.side === 'LONG' && p.markPrice <= p.liquidationPrice * 1.05) ||
        (p.side === 'SHORT' && p.markPrice >= p.liquidationPrice * 0.95))
  );
  const defconLevel =
    isDataStale || (!oracleData.gate.allowLong && !oracleData.gate.allowShort)
      ? 1
      : hasDanger
      ? 1
      : !oracleData.gate.allowLong || !oracleData.gate.allowShort || Math.abs(activeAsset.change24h) > 5
      ? 2
      : 3;

  const activeSkillsNames = skills.filter((s) => s.activeInRadar).map((s) => s.name);
  const currentNumericBalance = parseFloat(walletState.usdcBalance.replace(/[^0-9.]/g, '')) || 0;

  const handleApplyVerdictToOrder = useCallback(
    (verdict: OracleVerdictType) => {
      if (verdict === 'LONG') {
        setAiPreset({
          side: 'LONG',
          leverage: ARES_RISK_CONFIG.maxLeverage,
          takeProfit: Number((btcAsset.currentPrice * 1.035).toFixed(2)),
          stopLoss: Number((btcAsset.currentPrice * 0.985).toFixed(2)),
        });
        tacticalAudio.playVictory();
      } else if (verdict === 'SHORT') {
        setAiPreset({
          side: 'SHORT',
          leverage: ARES_RISK_CONFIG.maxLeverage,
          takeProfit: Number((btcAsset.currentPrice * 0.965).toFixed(2)),
          stopLoss: Number((btcAsset.currentPrice * 1.015).toFixed(2)),
        });
        tacticalAudio.playStrikeLaunch('SHORT');
      }
    },
    [btcAsset.currentPrice]
  );

  // Symbol & Workspace Tab wrappers with retro arcade SFX + voice feedback
  const handleSelectSymbolWithVoice = useCallback(
    (sym: string) => {
      setSelectedSymbol(sym);
      tacticalAudio.playCoinSelect();
      tacticalAudio.speakTacticalVoice(`Moneda cambiada a ${sym.replace('-PERP', '')}.`);
    },
    [setSelectedSymbol]
  );

  const handleSwitchWorkspaceTab = useCallback((tab: 'CHART' | 'ORACLE' | 'SWEEPS') => {
    tacticalAudio.playTabSwitch();
    setMainWorkspaceTab(tab);
  }, []);

  // Emergency Kill Switch: 100% On-Chain Hyperliquid L1 (Fail-Closed if Agent L1 not authorized)
  const handleKillSwitchLive = useCallback(async (): Promise<number> => {
    const agentPk = walletState.agentWallet?.privateKey;
    const hlOrders = onChainSnapshot.openOrders || [];
    const currentOnChain = [...onChainPositionsRef.current];

    if (!agentPk) {
      setShowVaultModal(true);
      setTerminalNotice({
        type: 'error',
        message:
          'FAIL-CLOSED: Conecta tu Wallet y autoriza tu Agent L1 en la barra superior para ejecutar el Kill Switch on-chain.',
      });
      return 0;
    }

    let closedCountTotal = 0;
    let canceledCount = 0;
    const errors: string[] = [];

    for (const ord of hlOrders) {
      try {
        await handleCancelHyperliquidOrder(String(ord.coin || 'BTC'), Number(ord.oid));
        canceledCount += 1;
      } catch (e: any) {
        errors.push(`OID ${ord.oid}: ${e?.message || e}`);
      }
    }

    for (const pos of currentOnChain) {
      try {
        await handleCloseHyperliquidPosition(pos.coin, pos.szi, pos.markPrice);
        closedCountTotal += 1;
      } catch (e: any) {
        errors.push(`${pos.coin}: ${e?.message || e}`);
      }
    }

    if (walletState.address) {
      await handleImportWallet(walletState.address, true);
    }

    setTerminalNotice({
      type: errors.length > 0 ? 'error' : 'success',
      message:
        errors.length > 0
          ? `KILL SWITCH L1 PARCIAL (${closedCountTotal} cerradas, ${canceledCount} canceladas). Errores: ${errors.join(' | ')}`
          : `KILL SWITCH L1 EJECUTADO ON-CHAIN: ${closedCountTotal} posición(es) cerrada(s) y ${canceledCount} orden(es) cancelada(s).`,
    });
    return closedCountTotal;
  }, [
    handleCancelHyperliquidOrder,
    handleCloseHyperliquidPosition,
    handleImportWallet,
    onChainSnapshot.openOrders,
    walletState.address,
    walletState.agentWallet?.privateKey,
  ]);



  // Spanish Voice Commander (talk to app & ask AI Commander hands-free)
  const voice = useVoiceCommander({
    activeAsset,
    assets,
    oracleData,
    positions: onChainPositions,
    usdcBalance: walletState.usdcBalance,
    isAiAutonomyEnabled,
    backgroundModeEnabled: keepAlive.backgroundModeEnabled,
    selectedProtocol,
    onToggleAutonomy: toggleAiAutonomy,
    onToggleBackgroundMode: (force) => keepAlive.toggleBackgroundMode(force),
    onSelectSymbol: (sym) => setSelectedSymbol(sym),
    onSwitchWorkspaceTab: (tab) => setMainWorkspaceTab(tab),
    onOpenModal: (modal) => {
      if (modal === 'VAULT') setShowVaultModal(true);
      else if (modal === 'SKILLS') setShowSkillsModal(true);
      else if (modal === 'RADAR') setShowRadarModal(true);
      else if (modal === 'COMMS') setShowCommsModal(true);
    },
    onToggleNarrator: handleToggleVoiceNarrator,
    onPreparePreset: (side) => {
      handleApplyVerdictToOrder(side === 'LONG' ? 'LONG' : 'SHORT');
      setMainWorkspaceTab('CHART');
    },
  });

  // Global Retro Arcade ("Maquinitas") SFX for EVERY interactive control across the entire app
  useEffect(() => {
    const handleGlobalPointerDown = (ev: PointerEvent) => {
      tacticalAudio.unlockAudio();
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const interactive = target.closest(
        'button, [role="button"], select, summary, input[type="checkbox"], input[type="range"]'
      );
      if (interactive) {
        tacticalAudio.playClick();
      }
    };
    window.addEventListener('pointerdown', handleGlobalPointerDown, { passive: true });
    return () => window.removeEventListener('pointerdown', handleGlobalPointerDown);
  }, []);

  // Full-App Voice Narrator: Oracle Verdict transitions
  const prevOracleVerdictRef = useRef<OracleVerdictType | null>(null);
  useEffect(() => {
    const current = oracleData.verdict.type;
    if (prevOracleVerdictRef.current === null) {
      prevOracleVerdictRef.current = current;
      return;
    }
    if (prevOracleVerdictRef.current !== current) {
      prevOracleVerdictRef.current = current;
      if (current === 'BLOQUEADO') {
        tacticalAudio.playKlaxon();
        tacticalAudio.speakTacticalVoice(
          'Atención. Oráculo BTC bloqueado por movimiento extremo o pérdida de sincronía.',
          { priority: 'high' }
        );
      } else if (current === 'LONG') {
        tacticalAudio.playSweepAlert();
        tacticalAudio.speakTacticalVoice(
          `Oráculo BTC cambió a señal LONG. Tendencia 1 hora ${oracleData.trend1h.variationPct} por ciento.`
        );
      } else if (current === 'SHORT') {
        tacticalAudio.playSweepAlert();
        tacticalAudio.speakTacticalVoice(
          `Oráculo BTC cambió a señal SHORT. Tendencia 1 hora ${oracleData.trend1h.variationPct} por ciento.`
        );
      } else {
        tacticalAudio.speakTacticalVoice('Oráculo BTC en modo espera.');
      }
    }
  }, [oracleData.verdict.type, oracleData.trend1h.variationPct]);

  // Full-App Voice Narrator: Connection / Stale Feed alerts
  const prevStaleRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (prevStaleRef.current === null) {
      prevStaleRef.current = isDataStale;
      return;
    }
    if (prevStaleRef.current !== isDataStale) {
      prevStaleRef.current = isDataStale;
      if (isDataStale) {
        tacticalAudio.playKlaxon();
        tacticalAudio.speakTacticalVoice(
          'Alerta. Datos de mercado desactualizados. Candado de seguridad activado.'
        );
      } else {
        tacticalAudio.playVictory();
        tacticalAudio.speakTacticalVoice('Conexión en vivo con Hyperliquid L1 restaurada.');
      }
    }
  }, [isDataStale]);

  // Full-App Voice Narrator: 24/7 Cloud Autonomous Execution Logs
  const lastCloudLogIdRef = useRef<string | null>(null);
  const cloudLogInitRef = useRef<boolean>(false);
  useEffect(() => {
    const latest = cloudTelemetry.executionLogs[0];
    if (!cloudLogInitRef.current) {
      cloudLogInitRef.current = true;
      lastCloudLogIdRef.current = latest?.id || null;
      return;
    }
    if (latest && latest.id !== lastCloudLogIdRef.current) {
      lastCloudLogIdRef.current = latest.id;
      const statusUp = String(latest.status || '').toUpperCase();
      if (statusUp.includes('FILL') || statusUp.includes('REST') || statusUp.includes('EXEC') || statusUp.includes('OK')) {
        tacticalAudio.playStrikeLaunch(latest.side);
        tacticalAudio.speakTacticalVoice(
          `Ejecución automática en nube: ${latest.side} en ${latest.symbol.replace('-PERP', '')} a ${latest.price.toFixed(2)} dólares.`,
          { priority: 'high' }
        );
        TacticalNotificationService.notify(
          `⚡ ARES CLOUD 24/7: ${latest.side} ${latest.symbol}`,
          latest.message
        );
      } else if (statusUp.includes('ERR') || statusUp.includes('FAIL') || statusUp.includes('REJECT')) {
        tacticalAudio.playKlaxon();
        tacticalAudio.speakTacticalVoice(
          `Aviso en nube sobre ${latest.symbol.replace('-PERP', '')}: ${latest.message}`
        );
      }
    }
  }, [cloudTelemetry.executionLogs]);

  return (
    <div className="relative min-h-screen w-full max-w-full overflow-x-hidden bg-[#04070b] text-slate-100 flex flex-col font-mono-military selection:bg-cyan-500 selection:text-black">
      {scanlinesEnabled && <div className="fixed inset-0 scanlines pointer-events-none z-50 opacity-30" />}

      {!isOnline && (
        <div className="bg-amber-950/95 border-b border-amber-500 text-amber-200 px-3 py-1 text-center text-xs font-mono-military font-bold">
          SIN CONEXIÓN A INTERNET · LOS TRADES REALES REQUIEREN ENLACE CON HYPERLIQUID L1
        </div>
      )}

      {/* Military HUD Header */}
      <HeaderHUD
        walletState={walletState}
        onOpenVault={() => setShowVaultModal(true)}
        selectedProtocol={selectedProtocol}
        onSelectProtocol={setSelectedProtocol}
        soundEnabled={soundEnabled}
        onToggleSound={handleToggleSound}
        voiceNarratorEnabled={voiceNarratorEnabled}
        onToggleVoiceNarrator={() => handleToggleVoiceNarrator()}
        voiceListening={voice.isListening}
        voiceSupported={voice.isSupported}
        onToggleVoiceMic={voice.toggleListening}
        backgroundModeEnabled={keepAlive.backgroundModeEnabled}
        onToggleBackgroundMode={() => keepAlive.toggleBackgroundMode()}
        onOpenSkills={() => setShowSkillsModal(true)}
        onOpenRadar={() => setShowRadarModal(true)}
        onOpenComms={() => setShowCommsModal(true)}
        scanlinesEnabled={scanlinesEnabled}
        onToggleScanlines={() => setScanlinesEnabled((prev) => !prev)}
        defconLevel={defconLevel}
        oracleVerdict={oracleData.verdict.type}
        onOpenOracle={() => handleSwitchWorkspaceTab('ORACLE')}
        wsConnected={wsConnected}
        cloudWsConnected={cloudTelemetry.wsConnected}
        cloudArmed={cloudTelemetry.armedState.armed}
        activeTransportRoute={cloudTelemetry.transport.activeRoute}
        authUser={{
          uid: authUser.uid,
          email: authUser.email,
          displayName: authUser.displayName,
          photoURL: authUser.photoURL,
        }}
        onSignOut={handleLogout}
      />

      {/* Voice Command & Background Keep-Alive Telemetry Strip */}
      {(voice.isListening || voice.lastTranscript || voice.lastReply || voice.voiceError || keepAlive.backgroundModeEnabled) && (
        <div className="mx-2 mt-1.5 px-2.5 py-1.5 rounded border border-cyan-900/60 bg-[#07111c]/95 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-military">
          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
            {keepAlive.backgroundModeEnabled && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/90 border border-emerald-500/50 text-emerald-300 text-[10px] font-bold shrink-0">
                <Layers className="w-3 h-3" />
                2º PLANO 24/7{keepAlive.keepAliveAudioActive ? ' · AUDIO LOCK' : ''}
              </span>
            )}
            {voice.isListening && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-950 border border-rose-500 text-rose-200 text-[10px] font-bold animate-pulse shrink-0">
                <Mic className="w-3 h-3" />
                ESCUCHANDO COMANDO...
              </span>
            )}
            {voice.isProcessing && (
              <span className="text-[10px] text-amber-300 font-bold animate-pulse shrink-0">
                PROCESANDO IA...
              </span>
            )}
            {voice.voiceError && (
              <span className="text-[10px] text-rose-400 truncate">{voice.voiceError}</span>
            )}
            {voice.lastTranscript && (
              <span className="text-slate-300 truncate max-w-[260px] sm:max-w-xs">
                <strong className="text-cyan-400">TÚ:</strong> “{voice.lastTranscript}”
              </span>
            )}
            {voice.lastReply && (
              <span className="text-emerald-300 truncate max-w-[320px] sm:max-w-md flex items-center gap-1">
                <Volume2 className="w-3 h-3 shrink-0 text-emerald-400" />
                <span>{voice.lastReply}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 flex-wrap shrink-0">
            <button
              type="button"
              onClick={() => voice.processVoiceCommand('resumen')}
              className="px-1.5 py-0.5 rounded bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-600/40 text-cyan-200 text-[10px] cursor-pointer"
              title="Ejecutar comando de voz rápido: Resumen"
            >
              “Resumen”
            </button>
            <button
              type="button"
              onClick={() => voice.processVoiceCommand('oráculo')}
              className="px-1.5 py-0.5 rounded bg-purple-950/80 hover:bg-purple-900 border border-purple-600/40 text-purple-200 text-[10px] cursor-pointer"
              title="Ejecutar comando de voz rápido: Oráculo"
            >
              “Oráculo”
            </button>
            <button
              type="button"
              onClick={() => voice.processVoiceCommand('probar cachín')}
              className="px-1.5 py-0.5 rounded bg-amber-950/80 hover:bg-amber-900 border border-amber-500/50 text-amber-300 text-[10px] flex items-center gap-1 cursor-pointer"
              title="Probar sonido de dinero cayendo estilo Banco Azteca"
            >
              <Coins className="w-3 h-3" />
              “Cachín”
            </button>
          </div>
        </div>
      )}

      {/* Floating Fail-Closed Red Toast Alert (always visible even when scrolled) */}
      {terminalNotice && terminalNotice.type === 'error' && (
        <div
          role="alert"
          aria-live="assertive"
          className="fixed bottom-4 right-4 z-[60] max-w-md bg-rose-950/95 border-2 border-rose-500 text-rose-100 px-3.5 py-2.5 rounded-lg shadow-[0_0_24px_rgba(244,63,94,0.5)] flex items-start gap-2.5 text-xs font-mono-military"
        >
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <div className="font-bold text-rose-300 text-[10px] uppercase tracking-wider">
              ERROR ON-CHAIN · OPERACIÓN ABORTADA (FAIL-CLOSED)
            </div>
            <p className="text-rose-100 break-words leading-snug mt-0.5">
              {terminalNotice.message}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setTerminalNotice(null)}
            aria-label="Cerrar alerta"
            className="text-rose-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Inline Tactical Notice Banner */}
      {terminalNotice && (
        <div
          role={terminalNotice.type === 'error' ? 'alert' : 'status'}
          className={`mx-2 mt-1.5 px-3 py-1.5 rounded border text-xs flex items-center justify-between gap-2 ${
            terminalNotice.type === 'error'
              ? 'bg-rose-950/90 border-rose-500 text-rose-200'
              : 'bg-emerald-950/85 border-emerald-500 text-emerald-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {terminalNotice.type === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            ) : (
              <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            )}
            <span className="truncate">{terminalNotice.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setTerminalNotice(null)}
            className="text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Warfare Terminal Workspace */}
      <main className="flex-1 p-2 max-w-[1920px] mx-auto w-full flex flex-col gap-2.5 min-w-0">
        {/* UNIFIED MASTER L1 COMMAND BAR (Single Master Switch + Kill Switch + OMS 45s + Circuit Breakers L1 + Collapsible Conexiones en Vivo) */}
        <UnifiedL1CommandBar
          isMasterEngineRunning={isAiAutonomyEnabled}
          onToggleMasterEngine={toggleAiAutonomy}
          onKillSwitch={handleKillSwitchLive}
          onReconcileOms={handleReconcileOms}
          onSyncWallet={async () => {
            if (walletState.address) {
              await handleImportWallet(walletState.address, true);
            }
          }}
          walletAddress={walletState.address}
          agentAuthorized={Boolean(walletState.agentWallet?.privateKey)}
          liveEquityUsd={liveEquityUsd}
          openPositionsCount={onChainPositions.length}
          circuitBreaker={circuitBreaker}
          riskLimits={DEFAULT_PRO_RISK_LIMITS}
          executionQuality={executionQuality}
          omsReport={omsReport}
          lastOmsSyncAt={lastOmsSyncAt}
          isReconnecting={isWalletReconnecting}
          onPushAlert={pushTerminalAlert}
        />

        {/* Responsive Grid: Fits cleanly within viewport on Laptop/Desktop/Mobile */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
          {/* Main Area (8 cols on LG+) */}
          <div className="lg:col-span-8 flex flex-col gap-2.5 min-w-0">
            {/* Top Workspace Tab Switcher (3 unified tabs, zero duplicate Bot Pro tab) */}
            <div className="flex flex-wrap items-center justify-between bg-[#08121d] p-1 rounded border border-cyan-900/60 gap-1.5">
              <div className="flex flex-wrap items-center gap-1 text-xs">
                <button
                  type="button"
                  onClick={() => handleSwitchWorkspaceTab('CHART')}
                  className={`px-2.5 py-1 rounded font-warfare font-bold text-[11px] uppercase transition-all cursor-pointer ${
                    mainWorkspaceTab === 'CHART'
                      ? 'bg-cyan-600 text-white shadow-[0_0_8px_rgba(6,182,212,0.4)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  📈 GRÁFICO BÉLICO
                </button>

                <button
                  type="button"
                  onClick={() => handleSwitchWorkspaceTab('ORACLE')}
                  className={`px-2.5 py-1 rounded font-warfare font-bold text-[11px] uppercase flex items-center gap-1 transition-all cursor-pointer ${
                    mainWorkspaceTab === 'ORACLE'
                      ? 'bg-purple-600 text-white shadow-[0_0_10px_rgba(168,85,247,0.4)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <span>🔮 ORÁCULO BTC</span>
                  <span
                    className={`text-[9px] px-1 rounded font-mono font-extrabold ${
                      oracleData.verdict.type === 'BLOQUEADO'
                        ? 'bg-rose-950 text-rose-300 border border-rose-500 animate-pulse'
                        : oracleData.verdict.type === 'LONG'
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-500'
                        : oracleData.verdict.type === 'SHORT'
                        ? 'bg-rose-950 text-rose-300 border border-rose-500'
                        : 'bg-black text-amber-300 border border-amber-600'
                    }`}
                  >
                    {oracleData.verdict.type}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => handleSwitchWorkspaceTab('SWEEPS')}
                  className={`px-2.5 py-1 rounded font-warfare font-bold text-[11px] uppercase flex items-center gap-1 transition-all cursor-pointer ${
                    mainWorkspaceTab === 'SWEEPS'
                      ? 'bg-amber-600 text-black shadow-[0_0_8px_rgba(245,158,11,0.4)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <span>🎯 SWEEP HUNTER</span>
                  <span
                    className={`text-[9px] px-1 rounded font-mono font-extrabold ${
                      isAiAutonomyEnabled
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-500 animate-pulse'
                        : 'bg-black text-slate-400 border border-slate-700'
                    }`}
                  >
                    {isAiAutonomyEnabled ? 'L1 ON' : 'L1 OFF'}
                  </span>
                </button>
              </div>

              {/* Rule Status Indicator */}
              <div className="hidden sm:flex items-center gap-1.5 text-[10px] text-slate-400 pr-1">
                <span>1H:</span>
                <span
                  className={`font-bold ${
                    isDataStale || (!oracleData.gate.allowLong && !oracleData.gate.allowShort)
                      ? 'text-rose-400 animate-pulse'
                      : !oracleData.gate.allowLong || !oracleData.gate.allowShort
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                  }`}
                >
                  {isDataStale || (!oracleData.gate.allowLong && !oracleData.gate.allowShort)
                    ? '⛔ DATA_STALE'
                    : !oracleData.gate.allowLong
                    ? '⚠️ LONG PAUSADO · SHORT OK'
                    : !oracleData.gate.allowShort
                    ? '⚠️ SHORT PAUSADO · LONG OK'
                    : '✅ LONG/SHORT OK'}
                </span>
              </div>
            </div>

            {/* Dynamic View based on Workspace Tab */}
            <div className="min-w-0 min-h-[300px]">
              {mainWorkspaceTab === 'CHART' && (
                <ChartHUD
                  assets={assets}
                  activeAsset={activeAsset}
                  onSelectSymbol={handleSelectSymbolWithVoice}
                  candles={candles}
                  timeframe={timeframe}
                  onChangeTimeframe={setTimeframe}
                  rsi={rsi}
                  cvdDelta={cvdDelta}
                />
              )}

              {mainWorkspaceTab === 'ORACLE' && (
                <BtcOracleTab
                  btcPrice={btcAsset.currentPrice}
                  candles1h={effectiveBtc1h}
                  candles15m={effectiveBtc15m}
                  oracleData={oracleData}
                  onRefreshData={updateOracleCalculations}
                  onApplyVerdictToOrder={handleApplyVerdictToOrder}
                />
              )}

              {mainWorkspaceTab === 'SWEEPS' && (
                <SweepHunterTab
                  activeAsset={activeAsset}
                  candles={candles}
                  cvdDelta={cvdDelta}
                  selectedProtocol={selectedProtocol}
                  walletState={walletState}
                  oracleData={oracleData}
                  isAiAutonomyEnabled={isAiAutonomyEnabled}
                  autonomousStatus={autonomousStatus}
                  unifiedVerdict={unifiedVerdict}
                  shieldStatusMessage={shieldStatusMessage}
                  onExecuteUnified={() => executeUnifiedStrike(unifiedVerdict, geminiVetoEnabled)}
                  geminiVetoEnabled={geminiVetoEnabled}
                  onToggleGeminiVeto={toggleGeminiVeto}
                  tradeLogs={tradeLogs}
                  lastDecision={lastDecision}
                  decisionHistory={decisionHistory}
                  totalAutonomousPnl={totalAutonomousPnl}
                  winRatePct={winRatePct}
                  sessionStats={sessionStats}
                  onResetBotSession={resetBotSession}
                  learningProfile={learningProfile}
                  onResetMemory={handleResetAllMemory}
                  onOpenVault={() => setShowVaultModal(true)}
                  cloudTelemetry={cloudTelemetry}
                  signalTtlMs={signalTtlMs}
                  onChangeSignalTtlMs={setSignalTtlMs}
                  onArmCloud={armCloudAutonomy}
                  onDisarmCloud={disarmCloudAutonomy}
                />
              )}
            </div>

            {/* SINGLE Unified Positions Table (100% Hyperliquid On-Chain clearinghouseState + OMS 45s) */}
            <div className="min-w-0">
              <PositionsManager
                onChainPositions={onChainPositions}
                hyperliquidOpenOrders={onChainSnapshot.openOrders}
                hyperliquidFills={walletState.hyperliquidState?.recentFills || []}
                lastFeedUpdateAt={lastFeedUpdateAt}
                lastWalletSyncAt={onChainSnapshot.lastSyncedAt}
                wsConnected={wsConnected}
                isReconnecting={isWalletReconnecting}
                reconnectError={onChainSnapshot.reconnectError}
                omsReport={omsReport}
                onCloseHyperliquidPosition={handleCloseHyperliquidPosition}
                onPartialCloseHyperliquidPosition={handlePartialCloseHyperliquidPosition}
                onCancelHyperliquidOrder={handleCancelHyperliquidOrder}
                onActivateBreakEvenHyperliquid={(coin, szi, entryPx) =>
                  handleActivateBreakEvenOnChain(coin, szi, entryPx, false)
                }
                onSyncWalletNow={async () => {
                  if (walletState.address) {
                    await handleImportWallet(walletState.address, true);
                  }
                }}
                closedPositionsCount={closedCount}
                totalPnl={totalRealizedPnl}
                tradeLogs={tradeLogs}
                learningProfile={learningProfile}
                sessionStats={sessionStats}
              />
            </div>
          </div>

          {/* Right Operational Control Column (4 cols on LG+) */}
          <div className="lg:col-span-4 flex flex-col gap-2.5 min-w-0">
            <TacticalAiPanel
              activeAsset={activeAsset}
              rsi={rsi}
              cvdDelta={cvdDelta}
              orderbookImbalance={orderbookImbalance}
              timeframe={timeframe}
              activeSkillsNames={activeSkillsNames}
              protocol={selectedProtocol}
              candles={candles}
              oracleData={oracleData}
              unifiedVerdict={unifiedVerdict}
              shieldStatusMessage={shieldStatusMessage}
              onExecuteUnified={() => executeUnifiedStrike(unifiedVerdict, geminiVetoEnabled)}
              geminiVetoEnabled={geminiVetoEnabled}
              onToggleGeminiVeto={toggleGeminiVeto}
              onApplyAiSetup={(setup) => setAiPreset(setup)}
              autoPilotEnabled={isAiAutonomyEnabled}
              onToggleAutoPilot={toggleAiAutonomy}
            />

            <OrderExecutionPanel
              activeAsset={activeAsset}
              balance={currentNumericBalance}
              selectedProtocol={selectedProtocol}
              walletState={walletState}
              onExecuteOrder={handleExecuteOrder}
              onOrderError={(exactError) => {
                tacticalAudio.playKlaxon();
                setTerminalNotice({ type: 'error', message: exactError });
              }}
              circuitBreakerAllowed={circuitBreaker.allowed}
              circuitBreakerReasons={circuitBreaker.reasons}
              isOracleBlocked={isDataStale || (!oracleData.gate.allowLong && !oracleData.gate.allowShort)}
              oracleBlockReason={oracleData.gate.reason}
              oracleGate={oracleData.gate}
              isDataStale={isDataStale}
              learnedTrades={learningProfile.closedTradesCount}
              bestBid={bids[0]?.price}
              bestAsk={asks[asks.length - 1]?.price}
              aiPreset={aiPreset}
            />

            <div className="min-h-[260px]">
              <OrderBookTapeHUD
                bids={bids}
                asks={asks}
                trades={trades}
                currentPrice={activeAsset.currentPrice}
                imbalance={orderbookImbalance}
              />
            </div>
          </div>
        </div>
      </main>

      {/* MODALS */}
      <MetaMaskVaultModal
        isOpen={showVaultModal}
        onClose={() => setShowVaultModal(false)}
        walletState={walletState}
        onConnectWallet={handleConnectWallet}
        onDisconnectWallet={handleDisconnectWallet}
        selectedProtocol={selectedProtocol}
        onSelectProtocol={setSelectedProtocol}
        onUpdateAgentWallet={(agent) =>
          setWalletState((prev) => ({ ...prev, agentWallet: agent }))
        }
        onImportWallet={handleImportWallet}
      />

      <SkillsDatabaseModal
        isOpen={showSkillsModal}
        onClose={() => setShowSkillsModal(false)}
        skills={skills}
        onToggleSkill={handleToggleSkill}
      />

      <LiquidationRadar
        isOpen={showRadarModal}
        onClose={() => setShowRadarModal(false)}
        onSelectSymbol={handleSelectSymbolWithVoice}
      />

      <AiCommsChat
        isOpen={showCommsModal}
        onClose={() => setShowCommsModal(false)}
        marketContext={{
          symbol: activeAsset.symbol,
          price: activeAsset.currentPrice,
          change24h: activeAsset.change24h,
          rsi,
          cvdDelta,
          orderbookImbalance,
          protocol: selectedProtocol,
          oracleVerdict: oracleData.verdict.type,
          isOracleBlocked: oracleData.trend1h.isBlocked,
        }}
        positions={onChainPositions}
      />
    </div>
  );
}
