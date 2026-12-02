import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useMarketStream } from './hooks/useMarketStream';
import { Position, OrderSide, MarginMode, TradingSkill } from './types/trading';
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
import { BtcOracleEngine, BtcOracleData, OracleVerdictType } from './services/btcOracleEngine';
import { SweepDetectorEngine } from './services/sweepDetector';
import { connectMetaMask, DEFAULT_WALLET_STATE, getEthereumProvider } from './utils/web3Wallet';
import { HyperliquidExchangeService } from './utils/hyperliquidExchange';
import { tacticalAudio } from './utils/audio';
import { TacticalNotificationService } from './utils/browserNotifications';
import { useSweepHunterAutonomous } from './hooks/useSweepHunterAutonomous';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useBackgroundKeepAlive } from './hooks/useBackgroundKeepAlive';
import { useVoiceCommander } from './hooks/useVoiceCommander';
import { SweepHunterTradeLog } from './types/sweepHunter';
import { safeReadJson } from './utils/safeFetch';
import { ARES_RISK_CONFIG } from './config/aresRiskConfig';
import { AlertTriangle, CheckCircle, X, Mic, Layers, Coins, Volume2 } from 'lucide-react';

export default function App() {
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
  } = useMarketStream('BTC-PERP');

  // Main Workspace Tab: Chart vs BTC Oracle vs Sweeps/SFP Hunter
  const [mainWorkspaceTab, setMainWorkspaceTab] = useState<'CHART' | 'ORACLE' | 'SWEEPS'>('CHART');

  // Protocol Engine Selection (Hyperliquid, GMX v2 Arbitrum, dYdX)
  const [selectedProtocol, setSelectedProtocol] = useState<ProtocolId>('HYPERLIQUID');

  // Web3 Wallet / MetaMask State
  const [walletState, setWalletState] = useState<Web3WalletState>(() => {
    try {
      const saved = typeof window !== 'undefined' ? localStorage.getItem('ares_imported_address') : null;
      if (saved) {
        return {
          ...DEFAULT_WALLET_STATE,
          address: saved,
          isConnected: true,
          isImported: true,
          usdcBalance: '0.00 USDC',
        };
      }
    } catch {
      // Ignore storage restriction
    }
    return DEFAULT_WALLET_STATE;
  });

  const [positions, setPositions] = useState<Position[]>([]);
  const [closedCount, setClosedCount] = useState<number>(0);
  const [totalRealizedPnl, setTotalRealizedPnl] = useState<number>(0);

  // Dismissible inline notification banner (zero window.alert)
  const [terminalNotice, setTerminalNotice] = useState<{
    type: 'error' | 'success';
    message: string;
  } | null>(null);

  // Trading Skills state
  const [skills, setSkills] = useState<TradingSkill[]>(TRADING_SKILLS_DATABASE);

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
  const positionsRef = useRef<Position[]>(positions);
  positionsRef.current = positions;
  const assetsRef = useRef(assets);
  assetsRef.current = assets;
  const isLivePriceSyncedRef = useRef(isLivePriceSynced);
  isLivePriceSyncedRef.current = isLivePriceSynced;
  const recordTradeRef = useRef<((trade: SweepHunterTradeLog) => Promise<void>) | null>(null);
  const tradeLogsRef = useRef<SweepHunterTradeLog[]>([]);

  // UI Settings & Full-App Voice Narrator
  const [soundEnabled, setSoundEnabled] = useState<boolean>(true);
  const [scanlinesEnabled, setScanlinesEnabled] = useState<boolean>(true);
  const [voiceNarratorEnabled, setVoiceNarratorEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('ares_voice_narrator');
      const initial = saved === null ? true : saved === 'true';
      tacticalAudio.voiceNarratorEnabled = initial;
      return initial;
    } catch {
      return true;
    }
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

  // Import or silently refresh wallet address (Hyperliquid L1 + Arbitrum One real sync)
  const handleImportWallet = useCallback(
    async (address: string, silent = false): Promise<boolean> => {
      if (!address || !address.trim()) {
        localStorage.removeItem('ares_imported_address');
        setWalletState({
          ...DEFAULT_WALLET_STATE,
        });
        return false;
      }
      try {
        const res = await fetch('/api/wallet/sync-imported', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ address }),
        });
        const data = await safeReadJson(res, 'Wallet Sync');
        if (!res.ok) {
          throw new Error(data?.error || 'Error al sincronizar billetera');
        }
        const hlWithdrawable = Number(data?.hyperliquid?.withdrawable ?? 0);
        const hlEquity = Number(data?.hyperliquid?.accountValue ?? 0);
        const availableReal = hlWithdrawable > 0 ? hlWithdrawable : hlEquity;
        const formattedUsdc = `${Math.max(0, availableReal).toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })} USDC`;

        localStorage.setItem('ares_imported_address', data.address);
        const registeredAgents: any[] = Array.isArray(data?.hyperliquid?.registeredAgents)
          ? data.hyperliquid.registeredAgents
          : [];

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
            ethBalance: data.ethBalance || '0.0000 ETH',
            arbUsdcBalance: data.arbUsdcBalance || '0.00 USDC',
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
        if (!silent) {
          setTerminalNotice({
            type: 'error',
            message: `Error al importar billetera: ${e?.message || e}`,
          });
        }
        return false;
      }
    },
    []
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

  // Auto-sync saved or detected MetaMask account on load
  useEffect(() => {
    const saved = localStorage.getItem('ares_imported_address');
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
          if (accs && accs[0]) {
            handleImportWallet(accs[0], true);
          }
        }).catch(() => {});
      }

      provider.on?.('accountsChanged', (accounts: string[]) => {
        if (!accounts || accounts.length === 0) {
          setWalletState((prev) => ({ ...prev, isConnected: false, address: null, isImported: false }));
          localStorage.removeItem('ares_imported_address');
        } else {
          handleImportWallet(accounts[0]);
        }
      });
      provider.on?.('chainChanged', (chainIdHex: string) => {
        const chainId = parseInt(chainIdHex, 16);
        setWalletState((prev) => ({ ...prev, chainId }));
      });
    }
  }, [handleImportWallet]);

  // Connect MetaMask handler
  const handleConnectWallet = async () => {
    try {
      const state = await connectMetaMask();
      setWalletState((prev) => ({ ...prev, ...state }));
      if (state.address) {
        localStorage.setItem('ares_imported_address', state.address);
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
    localStorage.removeItem('ares_imported_address');
    setWalletState(DEFAULT_WALLET_STATE);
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
      try {
        localStorage.setItem('ares_voice_narrator', String(next));
      } catch {}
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
    [voiceNarratorEnabled]
  );

  // Toggle skill active state in radar
  const handleToggleSkill = (skillId: string) => {
    const current = skills.find((s) => s.id === skillId);
    tacticalAudio.playToggle(!(current?.activeInRadar ?? false));
    setSkills((prev) =>
      prev.map((s) => (s.id === skillId ? { ...s, activeInRadar: !s.activeInRadar } : s))
    );
  };

  // Record confirmed real execution into tactical HUD & learning log
  const handleExecuteOrder = useCallback((order: {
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
    if (isDataStale || (!oracleData.gate.allowLong && !oracleData.gate.allowShort)) {
      tacticalAudio.playKlaxon();
      setTerminalNotice({
        type: 'error',
        message: `ORDEN BLOQUEADA: ${oracleData.gate.reason || 'DATA_STALE: conexión L1 degradada'}`,
      });
      return;
    }

    if ((order.side === 'LONG' && !oracleData.gate.allowLong) || (order.side === 'SHORT' && !oracleData.gate.allowShort)) {
      tacticalAudio.playKlaxon();
      setTerminalNotice({
        type: 'error',
        message: `ORDEN ${order.side} PAUSADA POR ORÁCULO: ${oracleData.gate.reason}`,
      });
      return;
    }

    if (!isLivePriceSyncedRef.current) {
      if (order.source !== 'AUTONOMOUS_AI') {
        tacticalAudio.playKlaxon();
        setTerminalNotice({
          type: 'error',
          message: 'Sincronizando feeds en vivo de Hyperliquid L1... intenta en 1 segundo.',
        });
      }
      return;
    }

    const clampedLeverage = Math.min(ARES_RISK_CONFIG.maxLeverage, Math.max(1, order.leverage));
    const orderId = order.id || order.txHash || `hl_${Date.now().toString(36)}`;
    const targetAsset = assetsRef.current.find((a) => a.symbol === order.symbol) || activeAsset;
    const execPrice = order.entryPriceOverride || targetAsset.currentPrice;
    const estLiqPrice =
      order.side === 'LONG'
        ? Math.max(0, execPrice * (1 - (1 / clampedLeverage) * 0.9))
        : execPrice * (1 + (1 / clampedLeverage) * 0.9);

    // Every newly opened position gets protective SL + Escudo Verde Plus (+1.0R -> +0.15% BE)
    const defaultProtectiveSl =
      order.stopLoss && order.stopLoss > 0
        ? order.stopLoss
        : Number((order.side === 'LONG' ? execPrice * 0.985 : execPrice * 1.015).toFixed(2));
    const greenBreakEvenPrice = Number(
      (order.side === 'LONG'
        ? execPrice * (1 + ARES_RISK_CONFIG.feeBufferPct)
        : execPrice * (1 - ARES_RISK_CONFIG.feeBufferPct)
      ).toFixed(2)
    );

    const newPosition: Position = {
      id: orderId,
      symbol: order.symbol,
      side: order.side,
      entryPrice: execPrice,
      markPrice: targetAsset.currentPrice,
      size: (order.margin * clampedLeverage) / (execPrice || 1),
      margin: order.margin,
      leverage: clampedLeverage,
      liquidationPrice: Number(estLiqPrice.toFixed(2)),
      takeProfit: order.takeProfit,
      stopLoss: defaultProtectiveSl,
      initialStopLoss: order.initialStopLoss || defaultProtectiveSl,
      marginMode: order.marginMode,
      protocol: order.protocol,
      pnl: 0,
      roe: 0,
      openedAt: Date.now(),
      autoBreakEvenEnabled: true,
      breakEvenActivated: false,
      breakEvenPrice: greenBreakEvenPrice,
      partialTaken: false,
    };

    setPositions((prev) => [newPosition, ...prev]);

    if (order.source !== 'AUTONOMOUS_AI') {
      tacticalAudio.speakTacticalVoice(
        `Orden ${order.side} ejecutada en ${order.symbol.replace('-PERP', '')} a ${execPrice.toFixed(2)} dólares.`
      );
    }

    // Sync real account clearinghouse after real fill
    if (walletState.address) {
      handleImportWallet(walletState.address, true);
    }

    if (order.source !== 'AUTONOMOUS_AI' && recordTradeRef.current) {
      const sweepSig = SweepDetectorEngine.detectLiquiditySweep(candles, 20, order.symbol);
      const fbSig = SweepDetectorEngine.detectFalseBreakout(candles, cvdDelta);
      recordTradeRef.current({
        id: orderId,
        timestamp: newPosition.openedAt,
        symbol: order.symbol,
        side: order.side,
        entryPrice: execPrice,
        margin: order.margin,
        leverage: clampedLeverage,
        takeProfit: order.takeProfit || Number((execPrice * (order.side === 'LONG' ? 1.035 : 0.965)).toFixed(2)),
        stopLoss: defaultProtectiveSl,
        status: 'OPEN',
        strategyUsed: 'Ejecución Real Operador On-Chain',
        reason: `Orden real en ${order.protocol} (${clampedLeverage}x ${order.marginMode} · ${order.txHash || orderId}) · Escudo Verde Plus (+1.0R BE)`,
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
  }, [activeAsset, candles, cvdDelta, handleImportWallet, isDataStale, oracleData, orderbookImbalance, walletState.address]);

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

  // Close tracked position (100% real on-chain reduceOnly execution for Hyperliquid, no phantom closes)
  const handleClosePosition = useCallback((id: string, partial = false) => {
    const target = positionsRef.current.find((p) => p.id === id);
    if (!target) return;

    const finalizeCloseLocally = () => {
      if (partial) {
        setTotalRealizedPnl((p) => p + target.pnl * 0.5);
        setPositions((prev) =>
          prev.map((p) =>
            p.id === id
              ? {
                  ...p,
                  margin: p.margin * 0.5,
                  size: p.size * 0.5,
                  pnl: p.pnl * 0.5,
                  partialTaken: true,
                }
              : p
          )
        );
      } else {
        setTotalRealizedPnl((p) => p + target.pnl);
        setClosedCount((c) => c + 1);
        setPositions((prev) => prev.filter((p) => p.id !== id));

        if (recordTradeRef.current) {
          const existing = tradeLogsRef.current.find((t) => t.id === target.id);
          if (!existing || existing.status === 'OPEN') {
            recordTradeRef.current({
              id: target.id,
              timestamp: existing?.timestamp || target.openedAt,
              closedAt: Date.now(),
              symbol: target.symbol,
              side: target.side,
              entryPrice: target.entryPrice,
              exitPrice: target.markPrice,
              margin: target.margin,
              leverage: target.leverage,
              takeProfit: target.takeProfit || existing?.takeProfit || 0,
              stopLoss: target.stopLoss || existing?.stopLoss || 0,
              status: 'CLOSED_MANUAL',
              pnl: Number(target.pnl.toFixed(2)),
              roe: Number(target.roe.toFixed(2)),
              strategyUsed: existing?.strategyUsed || 'Cierre Táctico Real',
              reason: existing?.reason || 'Posición cerrada on-chain por el operador.',
              protocol: (target.protocol || selectedProtocol) as ProtocolId,
              txHash: existing?.txHash || target.id,
              cloid: existing?.cloid,
              oid: existing?.oid,
              isBotSession: existing?.isBotSession,
              source: existing?.source || 'MANUAL_OPERATOR',
              sweepType: existing?.sweepType || 'MANUAL_OPERATOR',
              wickRatio: existing?.wickRatio,
              volumeMultiplier: existing?.volumeMultiplier,
              falseBreakoutStatus: existing?.falseBreakoutStatus,
              rsi15m: existing?.rsi15m,
              atr1h: existing?.atr1h,
              orderbookImbalance: existing?.orderbookImbalance,
              cvdDelta: existing?.cvdDelta,
            });
          }
        }
      }
    };

    const agentPk = walletState.agentWallet?.privateKey;
    if (target.protocol === 'HYPERLIQUID') {
      if (!agentPk) {
        setShowVaultModal(true);
        setTerminalNotice({
          type: 'error',
          message: 'Autoriza o importa tu Agent Wallet L1 en BÓVEDA WEB3 para cerrar esta posición en Hyperliquid.',
        });
        return;
      }

      const closeSide: OrderSide = target.side === 'LONG' ? 'SHORT' : 'LONG';
      const qtyToClose = partial ? target.size * 0.5 : target.size;
      HyperliquidExchangeService.placeOrder({
        symbol: target.symbol,
        side: closeSide,
        marginUsdc: 0,
        leverage: 1,
        marginMode: target.marginMode,
        price: target.markPrice,
        reduceOnly: true,
        exactCoinSize: qtyToClose,
        agentPrivateKey: agentPk,
        userAddress: walletState.address || undefined,
      })
        .then((res) => {
          finalizeCloseLocally();
          if (res.alreadyClosedOnChain) {
            tacticalAudio.playClick();
            setTerminalNotice({ type: 'success', message: res.protocolResponse });
            if (walletState.address) handleImportWallet(walletState.address, true);
            return;
          }
          const closedPnl = partial ? target.pnl * 0.5 : target.pnl;
          if (target.pnl > 0) {
            tacticalAudio.playCashRegister();
            tacticalAudio.speakTacticalVoice(
              `¡Cachín! ${partial ? 'Toma parcial' : 'Trade positivo'} en ${target.symbol.replace('-PERP', '')} con ganancia de ${closedPnl.toFixed(2)} dólares.`,
              { priority: 'high' }
            );
            TacticalNotificationService.notify(
              `💰 ¡CACHÍN! +$${closedPnl.toFixed(2)} (${target.symbol})`,
              `${partial ? 'Toma parcial 50%' : 'Cierre en positivo'} ejecutado.`
            );
          } else {
            tacticalAudio.playKlaxon();
            tacticalAudio.speakTacticalVoice(
              `Posición ${target.symbol.replace('-PERP', '')} cerrada.`
            );
          }
          setTerminalNotice({ type: 'success', message: res.protocolResponse });
          if (walletState.address) handleImportWallet(walletState.address, true);
        })
        .catch((err) => {
          tacticalAudio.playKlaxon();
          setTerminalNotice({
            type: 'error',
            message: `Error cerrando on-chain en Hyperliquid: ${err?.message || err}`,
          });
        });
      return;
    }

    const closedPnl = partial ? target.pnl * 0.5 : target.pnl;
    if (target.pnl > 0) {
      tacticalAudio.playCashRegister();
      tacticalAudio.speakTacticalVoice(
        `¡Cachín! Trade positivo en ${target.symbol.replace('-PERP', '')} con ganancia de ${closedPnl.toFixed(2)} dólares.`,
        { priority: 'high' }
      );
    } else {
      tacticalAudio.playKlaxon();
      tacticalAudio.speakTacticalVoice(
        `Posición ${target.symbol.replace('-PERP', '')} cerrada.`
      );
    }
    finalizeCloseLocally();
  }, [handleImportWallet, selectedProtocol, walletState.address, walletState.agentWallet?.privateKey]);

  // Set Break Even (covers entry + fees on-chain & locally)
  const handleSetBreakEven = useCallback((id: string) => {
    tacticalAudio.playClick();
    const target = positionsRef.current.find((p) => p.id === id);
    if (!target) return;
    const feeCoveredBePrice = Number(
      (target.side === 'LONG'
        ? target.entryPrice * (1 + ARES_RISK_CONFIG.feeBufferPct)
        : target.entryPrice * (1 - ARES_RISK_CONFIG.feeBufferPct)
      ).toFixed(2)
    );
    setPositions((prev) =>
      prev.map((p) =>
        p.id === id
          ? {
              ...p,
              stopLoss: feeCoveredBePrice,
              autoBreakEvenEnabled: true,
              breakEvenActivated: true,
              breakEvenPrice: feeCoveredBePrice,
            }
          : p
      )
    );
    if (target.protocol === 'HYPERLIQUID' && walletState.agentWallet?.privateKey) {
      const signedSz = target.side === 'LONG' ? target.size : -target.size;
      handleActivateBreakEvenOnChain(target.symbol.replace('-PERP', ''), signedSz, target.entryPrice, true).catch(() => {});
    }
  }, [handleActivateBreakEvenOnChain, walletState.agentWallet?.privateKey]);

  // Update Stop Loss dynamically (used by Escudo Verde Plus Auto Break-Even)
  const handleUpdateStopLoss = useCallback((id: string, newStopLoss: number) => {
    const target = positionsRef.current.find((p) => p.id === id);
    setPositions((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const isAtOrBetterThanBe =
          p.side === 'LONG' ? newStopLoss >= p.entryPrice : newStopLoss <= p.entryPrice;
        return {
          ...p,
          stopLoss: newStopLoss,
          autoBreakEvenEnabled: true,
          breakEvenActivated: p.breakEvenActivated || isAtOrBetterThanBe,
          breakEvenPrice: isAtOrBetterThanBe ? newStopLoss : p.breakEvenPrice,
        };
      })
    );
    if (target && target.protocol === 'HYPERLIQUID' && walletState.agentWallet?.privateKey) {
      const isAtOrBetterThanBe =
        target.side === 'LONG' ? newStopLoss >= target.entryPrice : newStopLoss <= target.entryPrice;
      if (isAtOrBetterThanBe) {
        const coin = target.symbol.replace('-PERP', '');
        HyperliquidExchangeService.placeStopLossTrigger({
          coin,
          positionSide: target.side,
          coinSize: target.size,
          stopPrice: newStopLoss,
          agentPrivateKey: walletState.agentWallet.privateKey,
          userAddress: walletState.address || undefined,
        }).catch(() => {});
      }
    }
  }, [walletState.address, walletState.agentWallet?.privateKey]);

  // Autonomous Sweep Hunter Trading Engine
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
    assets,
    activeAsset,
    isLivePriceSynced,
    candles,
    cvdDelta,
    oracleData,
    orderbookImbalance,
    selectedProtocol,
    walletState,
    positions,
    onExecuteOrder: handleExecuteOrder,
    onClosePosition: handleClosePosition,
    onSetBreakEven: handleSetBreakEven,
    onUpdateStopLoss: handleUpdateStopLoss,
    btcCandles15m: effectiveBtc15m,
    btcPrice: btcAsset.currentPrice,
    cloudTelemetry,
    bestBid: bids[0]?.price,
    bestAsk: asks[asks.length - 1]?.price,
  });

  useEffect(() => {
    recordTradeRef.current = recordTradeEvent;
  }, [recordTradeEvent]);

  useEffect(() => {
    tradeLogsRef.current = tradeLogs;
  }, [tradeLogs]);

  // Hydrate persisted positions, protocol, realized PnL, and wallet on boot
  useEffect(() => {
    let active = true;
    fetch('/api/memory/state')
      .then(async (r) => (r.ok ? await safeReadJson(r, 'Memory State') : null))
      .then((mem) => {
        if (!active || !mem) return;
        if (mem.selectedProtocol && mem.selectedProtocol !== 'ARES_SIM') {
          setSelectedProtocol(mem.selectedProtocol as ProtocolId);
        }
        if (typeof mem.closedCount === 'number') {
          setClosedCount(mem.closedCount);
        }
        if (typeof mem.totalRealizedPnl === 'number') {
          setTotalRealizedPnl(mem.totalRealizedPnl);
        }
        if (Array.isArray(mem.openPositions) && mem.openPositions.length > 0) {
          setPositions(mem.openPositions);
        }
        const savedLocal = localStorage.getItem('ares_imported_address');
        if (!savedLocal && mem.walletAddress && mem.walletAddress.startsWith('0x')) {
          handleImportWallet(mem.walletAddress, true);
        }
        memoryLoadedRef.current = true;
      })
      .catch(() => {
        memoryLoadedRef.current = true;
      });
    return () => {
      active = false;
    };
  }, [handleImportWallet]);

  // Persist operational state changes to server memory
  useEffect(() => {
    if (!memoryLoadedRef.current) return;
    const timer = setTimeout(() => {
      fetch('/api/memory/save-state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          walletAddress: walletState.address,
          selectedProtocol,
          usdcCombatBalance: walletState.usdcBalance,
          closedCount,
          totalRealizedPnl,
          openPositions: positions,
          isAiAutonomyEnabled,
        }),
      }).catch(() => {});
    }, 450);
    return () => clearTimeout(timer);
  }, [
    walletState.address,
    walletState.usdcBalance,
    selectedProtocol,
    closedCount,
    totalRealizedPnl,
    positions,
    isAiAutonomyEnabled,
  ]);

  const handleResetAllMemory = useCallback(async () => {
    await resetLearnedMemory();
    setClosedCount(0);
    setTotalRealizedPnl(0);
  }, [resetLearnedMemory]);

  // Continuous Real-Time Positions Mark Price, PnL & ROE Updater
  useEffect(() => {
    const syncPositionsWithLiveFeed = () => {
      const currentAssets = assetsRef.current;
      setPositions((prevPositions) => {
        if (!prevPositions.length) return prevPositions;
        let hasDelta = false;
        const nextPositions = prevPositions.map((pos) => {
          const asset = currentAssets.find((a) => a.symbol === pos.symbol);
          const currentMark = asset ? asset.currentPrice : pos.markPrice;
          const priceDiff =
            pos.side === 'LONG' ? currentMark - pos.entryPrice : pos.entryPrice - currentMark;
          const pnl = Number((priceDiff * pos.size).toFixed(2));
          const roe = pos.margin > 0 ? Number(((pnl / pos.margin) * 100).toFixed(2)) : 0;

          if (currentMark !== pos.markPrice || pnl !== pos.pnl) {
            hasDelta = true;
          }
          return {
            ...pos,
            markPrice: currentMark,
            pnl,
            roe,
          };
        });
        return hasDelta ? nextPositions : prevPositions;
      });
    };

    syncPositionsWithLiveFeed();
    const posTicker = setInterval(syncPositionsWithLiveFeed, 600);
    return () => clearInterval(posTicker);
  }, [assets]);

  const hasDanger = positions.some(
    (p) =>
      (p.side === 'LONG' && p.markPrice <= p.liquidationPrice * 1.05) ||
      (p.side === 'SHORT' && p.markPrice >= p.liquidationPrice * 0.95)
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

  // Background Keep-Alive (Worker Heartbeat + Silent Audio + MediaSession + WakeLock + Foreground Resync)
  const keepAlive = useBackgroundKeepAlive({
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

  // Spanish Voice Commander (talk to app & ask AI Commander hands-free)
  const voice = useVoiceCommander({
    activeAsset,
    assets,
    oracleData,
    positions,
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

      {/* Inline Tactical Notice Banner */}
      {terminalNotice && (
        <div
          className={`mx-2 mt-1.5 px-3 py-1.5 rounded border text-xs flex items-center justify-between gap-2 ${
            terminalNotice.type === 'error'
              ? 'bg-rose-950/85 border-rose-500 text-rose-200'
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
            onClick={() => setTerminalNotice(null)}
            className="text-slate-300 hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Warfare Terminal Workspace */}
      <main className="flex-1 p-2 max-w-[1920px] mx-auto w-full flex flex-col gap-2.5 min-w-0">
        {/* Responsive Grid: Fits cleanly within viewport on Laptop/Desktop/Mobile */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-start">
          {/* Main Area (8 cols on LG+) */}
          <div className="lg:col-span-8 flex flex-col gap-2.5 min-w-0">
            {/* Top Workspace Tab Switcher */}
            <div className="flex flex-wrap items-center justify-between bg-[#08121d] p-1 rounded border border-cyan-900/60 gap-1.5">
              <div className="flex flex-wrap items-center gap-1 text-xs">
                <button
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
                    {isAiAutonomyEnabled ? 'IA ON' : 'IA OFF'}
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
                  positions={positions}
                  oracleData={oracleData}
                  isAiAutonomyEnabled={isAiAutonomyEnabled}
                  toggleAiAutonomy={toggleAiAutonomy}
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
                  onClosePosition={handleClosePosition}
                  onImportWallet={handleImportWallet}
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

            {/* Positions Table in main area */}
            <div className="min-w-0">
              <PositionsManager
                positions={positions}
                assets={assets}
                hyperliquidPositions={walletState.hyperliquidState?.positions || []}
                hyperliquidOpenOrders={walletState.hyperliquidState?.openOrders || []}
                hyperliquidFills={walletState.hyperliquidState?.recentFills || []}
                lastFeedUpdateAt={lastFeedUpdateAt}
                wsConnected={wsConnected}
                onClosePosition={handleClosePosition}
                onCloseHyperliquidPosition={handleCloseHyperliquidPosition}
                onCancelHyperliquidOrder={handleCancelHyperliquidOrder}
                onActivateBreakEvenHyperliquid={(coin, szi, entryPx) =>
                  handleActivateBreakEvenOnChain(coin, szi, entryPx, false)
                }
                onSetBreakEven={handleSetBreakEven}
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
              onOpenVault={() => setShowVaultModal(true)}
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
        positions={positions}
      />
    </div>
  );
}
