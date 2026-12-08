import React from 'react';
import {
  BotStrategyId,
  RiskPresetId,
  StrategyConfigBundle,
  DynamicGridEvaluation,
  SmartDcaEvaluation,
  BreakoutMomentumEvaluation,
} from '../services/proBotStrategies';
import { DynamicSizingResult, ExecutionQualityResult } from '../services/proBotRiskEngine';
import { formatAdaptivePrice } from '../config/aresRiskConfig';
import { Layers, TrendingDown, TrendingUp, Play, ShieldAlert, CheckCircle2 } from 'lucide-react';

interface BotProStrategyPanelProps {
  symbol: string;
  currentPrice: number;
  submittingOrder: boolean;
  config: StrategyConfigBundle;
  onSelectStrategy: (strategy: BotStrategyId) => void;
  onSelectPreset: (preset: RiskPresetId) => void;
  onUpdateConfig: (updater: (prev: StrategyConfigBundle) => StrategyConfigBundle) => void;
  gridEval: DynamicGridEvaluation;
  dcaEval: SmartDcaEvaluation;
  breakoutEval: BreakoutMomentumEvaluation;
  sizingPreview: DynamicSizingResult;
  executionQuality: ExecutionQualityResult;
  onExecuteNow: (side: 'LONG' | 'SHORT') => void;
}

export const BotProStrategyPanel: React.FC<BotProStrategyPanelProps> = ({
  symbol,
  currentPrice,
  submittingOrder,
  config,
  onSelectStrategy,
  onSelectPreset,
  onUpdateConfig,
  gridEval,
  dcaEval,
  breakoutEval,
  sizingPreview,
  executionQuality,
  onExecuteNow,
}) => {
  const coin = symbol.replace('-PERP', '');

  const strategyMeta: Array<{ id: BotStrategyId; title: string; subtitle: string; icon: React.ReactNode }> = [
    {
      id: 'DYNAMIC_GRID',
      title: 'Grid Dinámico',
      subtitle: 'Rango BB/2×ATR · Maker Post-Only · Filtro ADX(14)',
      icon: <Layers className="w-4 h-4 text-cyan-400" />,
    },
    {
      id: 'SMART_DCA',
      title: 'DCA Inteligente',
      subtitle: 'RSI(14)<30 + BB Inf · 3–5 Safety Orders · Trailing TP',
      icon: <TrendingDown className="w-4 h-4 text-amber-400" />,
    },
    {
      id: 'BREAKOUT_MOMENTUM',
      title: 'Breakout / Momentum',
      subtitle: 'Donchian 20 · Vol >1.5× · EMA 50 · Parcial 1.5R',
      icon: <TrendingUp className="w-4 h-4 text-emerald-400" />,
    },
  ];

  const activeSide: 'LONG' | 'SHORT' =
    config.activeStrategy === 'DYNAMIC_GRID'
      ? gridEval.signal === 'SHORT'
        ? 'SHORT'
        : 'LONG'
      : config.activeStrategy === 'SMART_DCA'
      ? 'LONG'
      : breakoutEval.signal === 'SHORT'
      ? 'SHORT'
      : 'LONG';

  return (
    <div className="space-y-4">
      {/* 1. Selector de Estrategia + Presets (Conservador / Moderado / Agresivo) */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 flex-1" role="tablist" aria-label="Módulos de estrategia">
          {strategyMeta.map((item) => {
            const active = config.activeStrategy === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onSelectStrategy(item.id)}
                className={`text-left px-3 py-2.5 rounded border transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 border-cyan-500/80 text-white'
                    : 'bg-[#050a11] border-slate-800/90 text-slate-400 hover:text-slate-200 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold text-xs">
                  {item.icon}
                  <span className="whitespace-nowrap">{item.title}</span>
                </div>
                <p className="text-[11px] text-slate-400 mt-1 truncate">{item.subtitle}</p>
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-1 shrink-0">
          <span className="text-[11px] text-slate-400">Perfil de Riesgo</span>
          <div className="inline-flex items-center bg-[#04080e] border border-slate-800 rounded p-0.5 gap-0.5">
            {(['CONSERVADOR', 'MODERADO', 'AGRESIVO'] as RiskPresetId[]).map((preset) => {
              const selected = config.preset === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onSelectPreset(preset)}
                  className={`px-3 py-1.5 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    selected
                      ? preset === 'CONSERVADOR'
                        ? 'bg-emerald-900/70 text-emerald-200'
                        : preset === 'MODERADO'
                        ? 'bg-cyan-900/70 text-cyan-100'
                        : 'bg-amber-900/70 text-amber-200'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {preset === 'CONSERVADOR' ? 'Conservador' : preset === 'MODERADO' ? 'Moderado' : 'Agresivo'}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 2. Split: Parámetros Ajustables vs Evaluación Matemática en Vivo */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        {/* Left: Manual Parameters (5 cols) */}
        <div className="lg:col-span-5 bg-[#050a11] border border-slate-800 rounded p-4 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
            <h3 className="text-sm font-semibold text-white">Parámetros de Estrategia</h3>
            <span className="text-xs text-slate-400 tabular-nums">
              {coin} · ${formatAdaptivePrice(currentPrice)}
            </span>
          </div>

          {config.activeStrategy === 'DYNAMIC_GRID' && (
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="grid-range-method" className="text-slate-300">
                  Cálculo de Rango
                </label>
                <select
                  id="grid-range-method"
                  value={config.grid.rangeMethod}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      grid: {
                        ...prev.grid,
                        rangeMethod: e.target.value === 'BOLLINGER' ? 'BOLLINGER' : 'ATR_2X',
                      },
                    }))
                  }
                  className="bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white text-xs"
                >
                  <option value="BOLLINGER">Bandas de Bollinger (20, 2)</option>
                  <option value="ATR_2X">2× ATR (14 periodos)</option>
                </select>
              </div>

              <div className="space-y-1">
                <div className="flex justify-between">
                  <label htmlFor="grid-levels" className="text-slate-300">
                    Órdenes Límite Maker (Post-Only)
                  </label>
                  <span className="font-mono tabular-nums text-cyan-300">{config.grid.gridLevels} niveles</span>
                </div>
                <input
                  id="grid-levels"
                  type="range"
                  min={10}
                  max={30}
                  step={1}
                  value={config.grid.gridLevels}
                  onChange={(e) =>
                    onUpdateConfig((prev) => ({
                      ...prev,
                      grid: { ...prev.grid, gridLevels: Number(e.target.value) },
                    }))
                  }
                  className="w-full accent-cyan-500 cursor-pointer"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-300 block">Filtro ADX(14) Pausa</span>
                  <input
                    type="number"
                    min={18}
                    max={45}
                    value={config.grid.adxPauseThreshold}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        grid: { ...prev.grid, adxPauseThreshold: Number(e.target.value) || 25 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-300 block">Stop Loss Global (%)</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    step={0.5}
                    value={config.grid.globalStopLossPct}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        grid: { ...prev.grid, globalStopLossPct: Number(e.target.value) || 3.5 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>
              </div>
            </div>
          )}

          {config.activeStrategy === 'SMART_DCA' && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-300 block">RSI(14) Sobreventa (&lt;)</span>
                  <input
                    type="number"
                    min={15}
                    max={45}
                    value={config.dca.rsiOversoldThreshold}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        dca: { ...prev.dca, rsiOversoldThreshold: Number(e.target.value) || 30 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-300 block">Safety Orders (3–5)</span>
                  <input
                    type="number"
                    min={3}
                    max={5}
                    value={config.dca.maxSafetyOrders}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        dca: {
                          ...prev.dca,
                          maxSafetyOrders: Math.min(5, Math.max(3, Number(e.target.value) || 3)),
                        },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-300 block">Mult. Vol (1.2–1.5×)</span>
                  <input
                    type="number"
                    min={1.2}
                    max={1.5}
                    step={0.05}
                    value={config.dca.volumeMultiplier}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        dca: {
                          ...prev.dca,
                          volumeMultiplier: Math.min(1.5, Math.max(1.2, Number(e.target.value) || 1.3)),
                        },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-300 block">TP Dinámico (%)</span>
                  <input
                    type="number"
                    min={1.0}
                    max={5.0}
                    step={0.1}
                    value={config.dca.takeProfitPct}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        dca: { ...prev.dca, takeProfitPct: Number(e.target.value) || 2.0 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-300 block">Trailing TP (%)</span>
                  <input
                    type="number"
                    min={0.1}
                    max={1.5}
                    step={0.1}
                    value={config.dca.trailingTpPct}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        dca: { ...prev.dca, trailingTpPct: Number(e.target.value) || 0.3 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>
              </div>
            </div>
          )}

          {config.activeStrategy === 'BREAKOUT_MOMENTUM' && (
            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="text-slate-300 block">Canal Donchian (velas)</span>
                  <input
                    type="number"
                    min={10}
                    max={55}
                    value={config.breakout.donchianPeriod}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        breakout: { ...prev.breakout, donchianPeriod: Number(e.target.value) || 20 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-300 block">Confirmación Vol (×SMA20)</span>
                  <input
                    type="number"
                    min={1.1}
                    max={3.0}
                    step={0.1}
                    value={config.breakout.volumeMultiplier}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        breakout: { ...prev.breakout, volumeMultiplier: Number(e.target.value) || 1.5 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2.5 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <label className="space-y-1">
                  <span className="text-slate-300 block">EMA HTF</span>
                  <input
                    type="number"
                    min={20}
                    max={200}
                    value={config.breakout.htfEmaPeriod}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        breakout: { ...prev.breakout, htfEmaPeriod: Number(e.target.value) || 50 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-300 block">Parcial 50% (R)</span>
                  <input
                    type="number"
                    min={1.0}
                    max={3.0}
                    step={0.1}
                    value={config.breakout.partialCloseR}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        breakout: { ...prev.breakout, partialCloseR: Number(e.target.value) || 1.5 },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-slate-300 block">Trailing (×ATR)</span>
                  <input
                    type="number"
                    min={1.0}
                    max={4.0}
                    step={0.1}
                    value={config.breakout.trailingAtrMultiplier}
                    onChange={(e) =>
                      onUpdateConfig((prev) => ({
                        ...prev,
                        breakout: {
                          ...prev.breakout,
                          trailingAtrMultiplier: Number(e.target.value) || 2.0,
                        },
                      }))
                    }
                    className="w-full bg-[#09121e] border border-slate-700 rounded px-2 py-1.5 text-white font-mono tabular-nums"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Dynamic Sizing & Execution Quality Summary */}
          <div className="pt-3 border-t border-slate-800 space-y-2 text-xs">
            <div className="flex items-center justify-between text-slate-300">
              <span>Tamaño Dinámico (Equity × %Riesgo / |Ent-SL|)</span>
              <span className="font-mono tabular-nums text-white font-semibold">
                ${sizingPreview.notionalUsd.toLocaleString('en-US', { minimumFractionDigits: 2 })}
              </span>
            </div>
            <div className="flex items-center justify-between text-[11px] text-slate-400 tabular-nums">
              <span>Riesgo máx: ${sizingPreview.riskAmountUsd.toFixed(2)}</span>
              <span>Margen req: ${sizingPreview.marginRequiredUsd.toFixed(2)}</span>
              <span>SL dist: {sizingPreview.stopDistancePct}%</span>
            </div>

            <div
              className={`flex items-start gap-2 text-[11px] pt-1 ${
                executionQuality.passed ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {executionQuality.passed ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              )}
              <span>{executionQuality.reason}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={submittingOrder}
            onClick={() => onExecuteNow(activeSide)}
            className="w-full py-2.5 px-4 rounded bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Play className="w-3.5 h-3.5" />
            <span>
              {submittingOrder
                ? `Firmando y enviando orden real ${activeSide} ${coin}...`
                : `Enviar Orden Real L1 OMS (${activeSide} ${coin})`}
            </span>
          </button>
        </div>

        {/* Right: Live Quantitative Plan & Ladder Preview (7 cols) */}
        <div className="lg:col-span-7 bg-[#050a11] border border-slate-800 rounded p-4 space-y-3">
          {config.activeStrategy === 'DYNAMIC_GRID' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                <h3 className="text-sm font-semibold text-white">Mapa del Grid Dinámico en Vivo</h3>
                <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span>ADX(14): <strong className={gridEval.trendPaused ? 'text-rose-400' : 'text-emerald-400'}>{gridEval.adx14}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>ATR(14): <strong className="text-slate-200">${formatAdaptivePrice(gridEval.atr14)}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>SL Global: <strong className="text-amber-300">${formatAdaptivePrice(gridEval.globalStopLoss)}</strong></span>
                </div>
              </div>

              <p className={`text-xs ${gridEval.trendPaused ? 'text-amber-300' : 'text-slate-300'}`}>
                {gridEval.summary}
              </p>

              <div className="grid grid-cols-3 gap-3 text-xs border-y border-slate-800/80 py-2.5 tabular-nums">
                <div>
                  <span className="text-slate-400 block text-[11px]">Límite Inferior</span>
                  <span className="text-emerald-400 font-mono font-semibold">${formatAdaptivePrice(gridEval.lowerBound)}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Precio Medio</span>
                  <span className="text-white font-mono font-semibold">${formatAdaptivePrice(gridEval.midPrice)}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Límite Superior</span>
                  <span className="text-rose-400 font-mono font-semibold">${formatAdaptivePrice(gridEval.upperBound)}</span>
                </div>
              </div>

              <div className="max-h-52 overflow-y-auto">
                <table className="w-full text-left text-xs border-collapse tabular-nums">
                  <thead>
                    <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 pr-2">Nivel</th>
                      <th className="py-1.5 px-2">Lado</th>
                      <th className="py-1.5 px-2 text-right">Precio Límite</th>
                      <th className="py-1.5 px-2">Tipo</th>
                      <th className="py-1.5 pl-2 text-right">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono">
                    {gridEval.levels.slice(0, 12).map((lvl) => (
                      <tr key={lvl.index} className="hover:bg-slate-900/50">
                        <td className="py-1.5 pr-2 text-slate-400">#{lvl.index}</td>
                        <td className={`py-1.5 px-2 font-semibold ${lvl.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {lvl.side}
                        </td>
                        <td className="py-1.5 px-2 text-right text-white">${formatAdaptivePrice(lvl.price)}</td>
                        <td className="py-1.5 px-2 text-slate-400">Post-Only</td>
                        <td className="py-1.5 pl-2 text-right">
                          <span className={lvl.status === 'ACTIVE' ? 'text-cyan-300' : 'text-amber-400'}>
                            {lvl.status === 'ACTIVE' ? 'Activa' : 'Pausada (ADX)'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {config.activeStrategy === 'SMART_DCA' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                <h3 className="text-sm font-semibold text-white">Escalera de Safety Orders (DCA Inteligente)</h3>
                <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span>RSI(14): <strong className={dcaEval.oversoldTriggered ? 'text-emerald-400' : 'text-slate-200'}>{dcaEval.rsi14}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>BB Inf: <strong className="text-cyan-300">${formatAdaptivePrice(dcaEval.bbLower)}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>TP Dinámico: <strong className="text-emerald-400">${formatAdaptivePrice(dcaEval.dynamicTakeProfit)}</strong></span>
                </div>
              </div>

              <p className="text-xs text-slate-300">{dcaEval.summary}</p>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse tabular-nums">
                  <thead>
                    <tr className="text-[11px] text-slate-400 border-b border-slate-800">
                      <th className="py-1.5 pr-2">Escalón</th>
                      <th className="py-1.5 px-2 text-right">Distancia</th>
                      <th className="py-1.5 px-2 text-right">Precio Trigger</th>
                      <th className="py-1.5 px-2 text-right">Escala Vol</th>
                      <th className="py-1.5 px-2 text-right">Monto</th>
                      <th className="py-1.5 pl-2 text-right">Precio Prom.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 font-mono">
                    {dcaEval.safetyOrders.map((so) => (
                      <tr key={so.orderNumber} className="hover:bg-slate-900/50">
                        <td className="py-1.5 pr-2 text-amber-300 font-semibold">SO #{so.orderNumber}</td>
                        <td className="py-1.5 px-2 text-right text-rose-300">-{so.dropPct}%</td>
                        <td className="py-1.5 px-2 text-right text-white">${formatAdaptivePrice(so.triggerPrice)}</td>
                        <td className="py-1.5 px-2 text-right text-slate-300">{so.volumeScale}×</td>
                        <td className="py-1.5 px-2 text-right text-slate-200">${so.orderNotionalUsd.toFixed(0)}</td>
                        <td className="py-1.5 pl-2 text-right text-cyan-300">${formatAdaptivePrice(so.projectedAvgEntry)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800 text-[11px] text-slate-400 tabular-nums">
                <span>Salida única ponderada: +{config.dca.takeProfitPct}% con Trailing TP {dcaEval.trailingTpDeviationPct}%</span>
                <span>Stop Loss de emergencia: ${formatAdaptivePrice(dcaEval.suggestedStopLoss)}</span>
              </div>
            </>
          )}

          {config.activeStrategy === 'BREAKOUT_MOMENTUM' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-2">
                <h3 className="text-sm font-semibold text-white">Radar Breakout Donchian + Momentum</h3>
                <div className="flex items-center gap-2 text-xs text-slate-400 tabular-nums">
                  <span>Sesgo EMA50 HTF: <strong className={breakoutEval.trendBias === 'BULLISH' ? 'text-emerald-400' : 'text-rose-400'}>{breakoutEval.trendBias}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>Vol: <strong className={breakoutEval.volumeConfirmed ? 'text-emerald-400' : 'text-amber-300'}>{breakoutEval.volumeRatio}× SMA20</strong></span>
                </div>
              </div>

              <p className="text-xs text-slate-300">{breakoutEval.summary}</p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 py-2 border-y border-slate-800/80 text-xs tabular-nums">
                <div>
                  <span className="text-slate-400 block text-[11px]">Donchian High</span>
                  <span className="text-emerald-400 font-mono font-semibold">${formatAdaptivePrice(breakoutEval.donchianHigh20)}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Donchian Low</span>
                  <span className="text-rose-400 font-mono font-semibold">${formatAdaptivePrice(breakoutEval.donchianLow20)}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">EMA 50 HTF</span>
                  <span className="text-cyan-300 font-mono font-semibold">${formatAdaptivePrice(breakoutEval.htfEma50)}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[11px]">Trailing (2× ATR)</span>
                  <span className="text-amber-300 font-mono font-semibold">${formatAdaptivePrice(breakoutEval.trailingStopDistance)}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs tabular-nums">
                <div className="bg-[#08101b] border border-slate-800 rounded p-2.5">
                  <span className="text-slate-400 block text-[11px]">Stop Loss Inicial (reduceOnly)</span>
                  <span className="text-rose-400 font-mono font-semibold">${formatAdaptivePrice(breakoutEval.suggestedStopLoss)}</span>
                </div>
                <div className="bg-[#08101b] border border-slate-800 rounded p-2.5">
                  <span className="text-slate-400 block text-[11px]">Parcial 50% en 1.5R (+SL a BE)</span>
                  <span className="text-emerald-400 font-mono font-semibold">${formatAdaptivePrice(breakoutEval.partialTpPrice)}</span>
                </div>
                <div className="bg-[#08101b] border border-slate-800 rounded p-2.5">
                  <span className="text-slate-400 block text-[11px]">Objetivo Final (Trailing 2×ATR)</span>
                  <span className="text-cyan-300 font-mono font-semibold">${formatAdaptivePrice(breakoutEval.finalTpPrice)}</span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
