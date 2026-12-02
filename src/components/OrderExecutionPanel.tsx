import React, { useState, useEffect } from 'react';
import { CryptoAsset, OrderSide, MarginMode } from '../types/trading';
import { ProtocolId, PROTOCOLS, Web3WalletState } from '../types/protocols';
import {
  Crosshair,
  Zap,
  AlertTriangle,
  ArrowUpRight,
  ArrowDownRight,
  Target,
  Cpu,
  CheckCircle,
  Key,
} from 'lucide-react';
import { tacticalAudio } from '../utils/audio';
import { ProtocolEnginesService } from '../services/protocolEngines';
import { ARES_RISK_CONFIG, OracleGate, buildDeterministicCloid } from '../config/aresRiskConfig';

interface OrderExecutionPanelProps {
  activeAsset: CryptoAsset;
  balance: number;
  selectedProtocol: ProtocolId;
  walletState: Web3WalletState;
  onExecuteOrder: (order: {
    symbol: string;
    side: OrderSide;
    margin: number;
    leverage: number;
    marginMode: MarginMode;
    takeProfit?: number;
    stopLoss?: number;
    protocol: ProtocolId;
    txHash?: string;
    cloid?: string;
    entryPriceOverride?: number;
  }) => void;
  onOpenVault?: () => void;
  isOracleBlocked?: boolean;
  oracleBlockReason?: string;
  oracleGate?: OracleGate;
  isDataStale?: boolean;
  learnedTrades?: number;
  bestBid?: number;
  bestAsk?: number;
  aiPreset?: {
    side: OrderSide;
    leverage: number;
    takeProfit: number;
    stopLoss: number;
  } | null;
}

export const OrderExecutionPanel: React.FC<OrderExecutionPanelProps> = ({
  activeAsset,
  balance,
  selectedProtocol,
  walletState,
  onExecuteOrder,
  onOpenVault,
  isOracleBlocked = false,
  oracleBlockReason = '',
  oracleGate,
  isDataStale = false,
  learnedTrades = 0,
  bestBid,
  bestAsk,
  aiPreset,
}) => {
  const currentProto = PROTOCOLS[selectedProtocol] || PROTOCOLS.HYPERLIQUID;
  const maxLeverageAllowed = Math.min(
    ARES_RISK_CONFIG.maxLeverage,
    activeAsset.maxLeverage || ARES_RISK_CONFIG.maxLeverage,
    currentProto.maxLeverage
  );

  const [side, setSide] = useState<OrderSide>('LONG');
  const [marginMode, setMarginMode] = useState<MarginMode>(ARES_RISK_CONFIG.marginMode);
  const [postOnlyMaker, setPostOnlyMaker] = useState<boolean>(ARES_RISK_CONFIG.makerPostOnly);
  const [leverage, setLeverage] = useState<number>(maxLeverageAllowed);
  const defaultSuggestedMargin =
    balance >= 10
      ? Number(Math.max(2.5, Math.min(balance * ARES_RISK_CONFIG.maxMarginSharePct, balance)).toFixed(2))
      : 5;
  const [amountUsdc, setAmountUsdc] = useState<number>(defaultSuggestedMargin);
  const [takeProfit, setTakeProfit] = useState<string>('');
  const [stopLoss, setStopLoss] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [executionError, setExecutionError] = useState<string | null>(null);
  const [executionReceipt, setExecutionReceipt] = useState<{
    txHash: string;
    response: string;
    cloid?: string;
    executionMode?: string;
  } | null>(null);

  useEffect(() => {
    if (balance > 0 && amountUsdc > balance) {
      setAmountUsdc(Number(Math.max(1, balance * 0.5).toFixed(2)));
    }
  }, [balance, amountUsdc]);

  useEffect(() => {
    if (aiPreset) {
      setSide(aiPreset.side);
      setLeverage(Math.min(maxLeverageAllowed, aiPreset.leverage));
      setTakeProfit(aiPreset.takeProfit.toString());
      setStopLoss(aiPreset.stopLoss.toString());
    }
  }, [aiPreset, maxLeverageAllowed]);

  const notionalSize = amountUsdc * leverage;
  const currentPrice = activeAsset.currentPrice;

  const safePrice = currentPrice > 0 ? currentPrice : 1;

  const estLiqPrice =
    side === 'LONG'
      ? Math.max(0, currentPrice * (1 - (1 / leverage) * 0.9))
      : currentPrice * (1 + (1 / leverage) * 0.9);

  const liqDistancePct = currentPrice > 0 ? Math.abs(((estLiqPrice - currentPrice) / safePrice) * 100).toFixed(2) : '0.00';

  const handlePercentSelect = (pct: number) => {
    tacticalAudio.playClick();
    if (balance <= 0) {
      setAmountUsdc(0);
      return;
    }
    const allocated = Number((balance * (pct / 100)).toFixed(2));
    setAmountUsdc(Math.max(1, allocated));
  };

  const handleApplyTacticalRatio = () => {
    tacticalAudio.playClick();
    if (side === 'LONG') {
      setStopLoss(Number((currentPrice * 0.985).toFixed(2)).toString());
      setTakeProfit(Number((currentPrice * 1.045).toFixed(2)).toString());
    } else {
      setStopLoss(Number((currentPrice * 1.015).toFixed(2)).toString());
      setTakeProfit(Number((currentPrice * 0.955).toFixed(2)).toString());
    }
  };

  const isTotalFreeze = Boolean(
    isDataStale || isOracleBlocked || (oracleGate && !oracleGate.allowLong && !oracleGate.allowShort)
  );
  const isSideBlockedByOracle = Boolean(
    oracleGate && ((side === 'LONG' && !oracleGate.allowLong) || (side === 'SHORT' && !oracleGate.allowShort))
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setExecutionError(null);
    setExecutionReceipt(null);

    if (isTotalFreeze) {
      tacticalAudio.playKlaxon();
      setExecutionError(
        `DATA_STALE / BLOQUEO TOTAL: ${oracleGate?.reason || oracleBlockReason || 'Conexión L1 degradada.'}`
      );
      return;
    }
    if (isSideBlockedByOracle) {
      tacticalAudio.playKlaxon();
      setExecutionError(
        `COMPUERTA DIRECCIONAL (${side} PAUSADO): ${oracleGate?.reason || oracleBlockReason}`
      );
      return;
    }
    if (!walletState.address) {
      tacticalAudio.playKlaxon();
      setExecutionError('Conecta MetaMask o importa tu dirección (0x...) antes de enviar órdenes reales.');
      return;
    }
    if (amountUsdc <= 0 || amountUsdc > balance) {
      tacticalAudio.playKlaxon();
      setExecutionError(`Margen disponible real insuficiente ($${balance.toFixed(2)} USDC en Hyperliquid).`);
      return;
    }
    if (notionalSize < ARES_RISK_CONFIG.minNotionalUsd) {
      tacticalAudio.playKlaxon();
      setExecutionError(
        `SKIP_MIN_NOTIONAL: Nocional $${notionalSize.toFixed(2)} < $${ARES_RISK_CONFIG.minNotionalUsd} USDC mínimo (colchón L1).`
      );
      return;
    }

    const autoProtectiveSl =
      stopLoss && Number(stopLoss) > 0
        ? Number(stopLoss)
        : Number((side === 'LONG' ? currentPrice * 0.985 : currentPrice * 1.015).toFixed(2));

    const manualCloid = buildDeterministicCloid(
      `MANUAL:${activeAsset.symbol}:${side}:${amountUsdc}:${Math.floor(Date.now() / 5000)}`
    );

    setIsSubmitting(true);
    try {
      const dispatchResult = await ProtocolEnginesService.dispatchOrder(selectedProtocol, {
        symbol: activeAsset.symbol,
        side,
        margin: amountUsdc,
        leverage,
        marginMode,
        price: currentPrice,
        takeProfit: takeProfit ? Number(takeProfit) : undefined,
        stopLoss: autoProtectiveSl,
        walletAddress: walletState.address || undefined,
        agentWalletAddress: walletState.agentWallet?.address,
        agentPrivateKey: walletState.agentWallet?.privateKey,
        postOnly: postOnlyMaker,
        cloid: manualCloid,
        bestBid,
        bestAsk,
      });

      tacticalAudio.playStrikeLaunch(side);
      setExecutionReceipt({
        txHash: dispatchResult.txHash,
        response: dispatchResult.protocolResponse,
        cloid: dispatchResult.cloid || manualCloid,
        executionMode: dispatchResult.executionMode || (postOnlyMaker ? 'POST_ONLY_MAKER' : 'IOC'),
      });

      onExecuteOrder({
        symbol: activeAsset.symbol,
        side,
        margin: amountUsdc,
        leverage,
        marginMode,
        takeProfit: takeProfit ? Number(takeProfit) : undefined,
        stopLoss: autoProtectiveSl,
        protocol: selectedProtocol,
        txHash: dispatchResult.txHash,
        cloid: dispatchResult.cloid || manualCloid,
        entryPriceOverride: dispatchResult.filledAvgPx,
      });
    } catch (err: any) {
      tacticalAudio.playKlaxon();
      setExecutionError(err?.message || 'Error ejecutando orden en Hyperliquid L1.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className={`flex flex-col bg-[#060b12] border rounded tactical-box overflow-hidden min-w-0 ${
        side === 'LONG' ? 'border-emerald-900/60 tactical-box-success' : 'border-rose-900/60 tactical-box-danger'
      }`}
    >
      {/* Panel Header */}
      <div className="flex items-center justify-between gap-2 border-b border-cyan-950/80 bg-[#08111c] px-2.5 py-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Crosshair className="w-4 h-4 text-cyan-400 shrink-0" />
          <span className="font-warfare text-xs tracking-wider font-bold text-white uppercase truncate">
            DISPARO REAL · {currentProto.badge}
          </span>
        </div>

        <div className="flex items-center gap-1 bg-black/60 p-0.5 rounded border border-slate-800 text-[10px] font-mono-military shrink-0">
          <button
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              setMarginMode('ISOLATED');
            }}
            className={`px-1.5 py-0.5 rounded cursor-pointer ${
              marginMode === 'ISOLATED' ? 'bg-cyan-600 text-white font-bold' : 'text-slate-400'
            }`}
          >
            ISOLATED
          </button>
          <button
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              setMarginMode('CROSS');
            }}
            className={`px-1.5 py-0.5 rounded cursor-pointer ${
              marginMode === 'CROSS' ? 'bg-cyan-600 text-white font-bold' : 'text-slate-400'
            }`}
          >
            CROSS
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="p-2.5 flex flex-col gap-2 font-mono-military text-xs">
        {/* Agent Wallet Real Status */}
        <div className="bg-black/60 p-1.5 rounded border border-slate-800 flex items-center justify-between gap-2 text-[10px]">
          <span className="text-slate-400 flex items-center gap-1">
            <Cpu className="w-3 h-3 text-cyan-400" />
            FIRMA AGENT:
          </span>
          {walletState.agentWallet?.privateKey ? (
            <span className="text-emerald-400 font-bold truncate">
              LISTA ({walletState.agentWallet.address.slice(0, 8)}...)
            </span>
          ) : (
            <button
              type="button"
              onClick={() => onOpenVault?.()}
              className="text-amber-300 hover:text-amber-200 underline font-bold flex items-center gap-1 cursor-pointer"
            >
              <Key className="w-3 h-3" />
              <span>Autorizar Agent L1</span>
            </button>
          )}
        </div>

        {/* Maker Post-Only (Alo) + Anti-Duplicity Cloid Selector */}
        <div className="bg-black/60 p-1.5 rounded border border-cyan-900/50 flex items-center justify-between gap-2 text-[10px]">
          <span className="text-slate-400 font-bold">ORDEN NATIVA + CLOID:</span>
          <div className="flex items-center gap-1 bg-black/70 p-0.5 rounded border border-slate-800">
            <button
              type="button"
              onClick={() => {
                tacticalAudio.playClick();
                setPostOnlyMaker(true);
              }}
              className={`px-1.5 py-0.5 rounded cursor-pointer font-bold ${
                postOnlyMaker ? 'bg-emerald-600 text-white' : 'text-slate-400'
              }`}
            >
              POST-ONLY (Alo)
            </button>
            <button
              type="button"
              onClick={() => {
                tacticalAudio.playClick();
                setPostOnlyMaker(false);
              }}
              className={`px-1.5 py-0.5 rounded cursor-pointer font-bold ${
                !postOnlyMaker ? 'bg-amber-600 text-black' : 'text-slate-400'
              }`}
            >
              IOC
            </button>
          </div>
        </div>

        {/* Order Side Buttons */}
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              setSide('LONG');
            }}
            className={`py-1.5 rounded flex items-center justify-center gap-1 font-extrabold tracking-wider transition-all cursor-pointer ${
              side === 'LONG'
                ? 'bg-emerald-600 hover:bg-emerald-500 text-white border border-emerald-400'
                : 'bg-emerald-950/30 text-emerald-500 border border-emerald-900/40'
            }`}
          >
            <ArrowUpRight className="w-3.5 h-3.5" />
            <span>LONG</span>
          </button>

          <button
            type="button"
            onClick={() => {
              tacticalAudio.playClick();
              setSide('SHORT');
            }}
            className={`py-1.5 rounded flex items-center justify-center gap-1 font-extrabold tracking-wider transition-all cursor-pointer ${
              side === 'SHORT'
                ? 'bg-rose-600 hover:bg-rose-500 text-white border border-rose-400'
                : 'bg-rose-950/30 text-rose-500 border border-rose-900/40'
            }`}
          >
            <ArrowDownRight className="w-3.5 h-3.5" />
            <span>SHORT</span>
          </button>
        </div>

        {/* Leverage Controls (Máx 5x Unificado) */}
        <div className="bg-black/50 p-2 rounded border border-slate-800/80">
          <div className="flex justify-between items-center mb-1">
            <span className="text-[10px] text-slate-400">
              APALANCAMIENTO ({learnedTrades < 20 ? 'KELLY 1/2' : 'KELLY CAL.'}):
            </span>
            <span className="font-extrabold text-amber-400 text-xs">{leverage}x (Máx {maxLeverageAllowed}x)</span>
          </div>
          <input
            type="range"
            min={1}
            max={maxLeverageAllowed}
            value={Math.min(leverage, maxLeverageAllowed)}
            onChange={(e) => setLeverage(Math.min(maxLeverageAllowed, Number(e.target.value)))}
            className="w-full accent-amber-500 h-1.5 bg-slate-800 rounded-lg cursor-pointer"
          />
          <div className="flex justify-between mt-1 text-[10px] text-slate-400">
            {[1, 2, 3, 4, 5]
              .filter((lev) => lev <= maxLeverageAllowed)
              .map((lev) => (
                <button
                  type="button"
                  key={lev}
                  onClick={() => {
                    tacticalAudio.playClick();
                    setLeverage(lev);
                  }}
                  className={`px-1.5 py-0.5 rounded cursor-pointer ${
                    leverage === lev ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' : 'hover:text-white'
                  }`}
                >
                  {lev}x
                </button>
              ))}
          </div>
        </div>

        {/* Margin Ammo Input */}
        <div>
          <div className="flex justify-between text-[10px] text-slate-400 mb-1">
            <span>MARGEN USDC:</span>
            <span>
              REAL: <strong className="text-white">${balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
            </span>
          </div>
          <div className="relative">
            <input
              type="number"
              min={1}
              step="any"
              value={amountUsdc}
              onChange={(e) => setAmountUsdc(Number(e.target.value))}
              className="w-full bg-black/70 border border-cyan-900/70 focus:border-cyan-400 text-white font-bold px-2.5 py-1.5 rounded focus:outline-none text-xs"
            />
            <span className="absolute right-2.5 top-1.5 text-cyan-400 font-bold text-[11px]">USDC</span>
          </div>

          <div className="grid grid-cols-4 gap-1 mt-1">
            {[25, 50, 75, 100].map((pct) => (
              <button
                type="button"
                key={pct}
                onClick={() => handlePercentSelect(pct)}
                className="py-0.5 rounded bg-black/60 hover:bg-cyan-950 border border-slate-800 text-[10px] text-slate-300 hover:text-cyan-300 cursor-pointer"
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>

        {/* TP / SL On-Chain Bracket Triggers */}
        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <span className="text-[9px] text-emerald-400 block mb-0.5">TAKE PROFIT (ON-CHAIN)</span>
            <input
              type="number"
              step="any"
              value={takeProfit}
              onChange={(e) => setTakeProfit(e.target.value)}
              placeholder="Opcional"
              className="w-full bg-black/70 border border-emerald-900/50 focus:border-emerald-400 text-white px-2 py-1 rounded text-xs focus:outline-none"
            />
          </div>
          <div>
            <span className="text-[9px] text-rose-400 block mb-0.5">STOP LOSS (ON-CHAIN)</span>
            <input
              type="number"
              step="any"
              value={stopLoss}
              onChange={(e) => setStopLoss(e.target.value)}
              placeholder="Opcional"
              className="w-full bg-black/70 border border-rose-900/50 focus:border-rose-400 text-white px-2 py-1 rounded text-xs focus:outline-none"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={handleApplyTacticalRatio}
          className="text-[10px] text-cyan-400 hover:text-cyan-300 flex items-center justify-center gap-1 py-0.5 border border-dashed border-cyan-800/60 rounded cursor-pointer"
        >
          <Target className="w-3 h-3" />
          <span>AUTO RATIO 1:3 (TP/SL EN MOTOR L1)</span>
        </button>

        {/* Risk Summary */}
        <div className="bg-black/80 p-2 rounded border border-slate-800/90 text-[10px] space-y-0.5">
          <div className="flex justify-between">
            <span className="text-slate-400">NOCIONAL (MÍN ${ARES_RISK_CONFIG.minNotionalUsd}):</span>
            <span
              className={`font-bold ${
                notionalSize >= ARES_RISK_CONFIG.minNotionalUsd ? 'text-white' : 'text-amber-400'
              }`}
            >
              ${notionalSize.toFixed(2)} USDC
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-slate-400">LIQ. EST.:</span>
            <span className="font-bold text-amber-300">
              ${estLiqPrice.toFixed(2)} ({liqDistancePct}%)
            </span>
          </div>
          <div className="flex justify-between pt-0.5 border-t border-slate-800/80">
            <span className="text-emerald-400 font-bold">🛡️ ESCUDO VERDE PLUS:</span>
            <span className="text-emerald-300 font-extrabold">ACTIVO (+1.0R → BE +0.15%)</span>
          </div>
        </div>

        {executionError && (
          <div className="bg-rose-950/70 p-2 rounded border border-rose-500/70 text-[10px] text-rose-200 flex items-start gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
            <span>{executionError}</span>
          </div>
        )}

        {executionReceipt && (
          <div className="bg-emerald-950/40 p-2 rounded border border-emerald-500/50 text-[10px] space-y-0.5">
            <div className="text-emerald-300 font-bold flex items-center justify-between gap-1">
              <span className="flex items-center gap-1">
                <CheckCircle className="w-3 h-3" />
                <span>ORDEN EJECUTADA ON-CHAIN</span>
              </span>
              {executionReceipt.executionMode && (
                <span className="text-[9px] px-1.5 py-0.2 rounded bg-cyan-950 border border-cyan-700 text-cyan-300">
                  {executionReceipt.executionMode}
                </span>
              )}
            </div>
            <p className="text-slate-300">{executionReceipt.response}</p>
            {executionReceipt.cloid && (
              <p className="text-[9px] text-cyan-400 font-mono truncate">
                cloid anti-duplicidad: {executionReceipt.cloid}
              </p>
            )}
          </div>
        )}

        {isTotalFreeze || isSideBlockedByOracle ? (
          <div className="w-full py-2.5 px-2 rounded bg-rose-950/90 border border-rose-500/80 text-rose-200 font-warfare font-bold text-[10px] uppercase text-center flex items-center justify-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>
              {isTotalFreeze
                ? 'BLOQUEADO: DATA_STALE (CONEXIÓN L1)'
                : `${side} PAUSADO · CAMBIA A ${side === 'LONG' ? 'SHORT' : 'LONG'} O ESPERA BARRIDA`}
            </span>
          </div>
        ) : (
          <button
            type="submit"
            disabled={isSubmitting}
            className={`w-full py-2.5 rounded font-warfare font-bold text-xs uppercase tracking-widest transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-50 ${
              side === 'LONG'
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white border border-emerald-400'
                : 'bg-gradient-to-r from-rose-600 to-red-600 hover:from-rose-500 hover:to-red-500 text-white border border-rose-400'
            }`}
          >
            <Zap className="w-3.5 h-3.5 fill-current" />
            <span>
              {isSubmitting ? 'FIRMANDO Y ENVIANDO...' : `EJECUTAR ${side} ${leverage}x ${marginMode}`}
            </span>
          </button>
        )}
      </form>
    </div>
  );
};
