import React, { useEffect, useState, useCallback } from 'react';
import { Flame, X, Crosshair, RefreshCw, ArrowUpRight, AlertTriangle } from 'lucide-react';
import { tacticalAudio } from '../utils/audio';
import { safeFetchJson } from '../utils/safeFetch';

interface LiquidationRadarProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectSymbol?: (symbol: string) => void;
}

interface RealMarketZone {
  symbol: string;
  markPx: number;
  change24hPct: number;
  openInterestUsd: number;
  volume24hUsd: number;
  fundingPct: number;
  longSqueeze25x: number;
  shortSqueeze25x: number;
  longSqueeze50x: number;
  shortSqueeze50x: number;
  dominantRisk: 'LONG_LIQ_ZONE' | 'SHORT_SQUEEZE_ZONE';
  intensityPct: number;
}

export const LiquidationRadar: React.FC<LiquidationRadarProps> = ({
  isOpen,
  onClose,
  onSelectSymbol,
}) => {
  const [zones, setZones] = useState<RealMarketZone[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [totalOiTracked, setTotalOiTracked] = useState(0);

  const loadLiveHyperliquidClusters = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      let universe: any[] = [];
      let ctxs: any[] = [];
      let fetchedDirectly = false;

      // 1. Try direct metaAndAssetCtxs proxy
      try {
        const { ok, data } = await safeFetchJson(
          '/api/protocols/hyperliquid/info',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'metaAndAssetCtxs' }),
          },
          'Hyperliquid metaAndAssetCtxs'
        );

        if (ok && data) {
          if (Array.isArray(data) && data.length >= 2) {
            universe = Array.isArray(data[0]?.universe)
              ? data[0].universe
              : Array.isArray(data[0])
              ? data[0]
              : [];
            ctxs = Array.isArray(data[1])
              ? data[1]
              : Array.isArray(data[1]?.assetCtxs)
              ? data[1].assetCtxs
              : [];
          } else if (typeof data === 'object') {
            universe = Array.isArray(data.universe)
              ? data.universe
              : Array.isArray(data.meta?.universe)
              ? data.meta.universe
              : [];
            ctxs = Array.isArray(data.assetCtxs) ? data.assetCtxs : [];
          }
          if (universe.length > 0 && ctxs.length > 0) {
            fetchedDirectly = true;
          }
        }
      } catch {
        // Fallback to cloud engine snapshot below
      }

      // 2. Fallback to /api/cloud/status if direct query failed or returned empty
      if (!fetchedDirectly || universe.length === 0) {
        try {
          const { ok: cloudOk, data: cloudData } = await safeFetchJson<any>(
            '/api/cloud/status',
            undefined,
            'Cloud Telemetry Status'
          );
          if (cloudOk && cloudData?.assetCtxs && Array.isArray(cloudData?.universeMeta)) {
            const ctxsMap = cloudData.assetCtxs as Record<
              string,
              { prevDayPx: number; funding: number; openInterest: number; dayNtlVlm: number }
            >;
            universe = cloudData.universeMeta.map((u: any) => ({
              name: u.coin || u.name,
              szDecimals: u.szDecimals,
              maxLeverage: u.maxLeverage,
            }));
            ctxs = cloudData.universeMeta.map((u: any) => {
              const coin = String(u.coin || u.name).toUpperCase();
              const c = ctxsMap[coin];
              const mid = (cloudData.mids && cloudData.mids[coin]) || c?.prevDayPx || 0;
              return {
                markPx: String(mid),
                midPx: String(mid),
                prevDayPx: String(c?.prevDayPx || mid),
                openInterest: mid > 0 && c?.openInterest ? String(c.openInterest / mid) : '0',
                dayNtlVlm: String(c?.dayNtlVlm || 0),
                funding: String(c?.funding || 0),
              };
            });
          }
        } catch {
          // ignore fallback error
        }
      }

      if (universe.length === 0 || ctxs.length === 0) {
        throw new Error('No se recibieron métricas en vivo de Hyperliquid L1.');
      }

      const parsed: RealMarketZone[] = [];
      let oiSum = 0;
      const coreWatch = new Set([
        'BTC',
        'ETH',
        'SOL',
        'HYPE',
        'DOGE',
        'AVAX',
        'LINK',
        'SUI',
        'XRP',
        'ARB',
        'ZEC',
      ]);

      universe.forEach((u: any, idx: number) => {
        if (!u?.name || u?.isDelisted) return;
        const rawName = String(u.name).toUpperCase();
        if (rawName.startsWith('@')) return; // skip spot
        const c = ctxs[idx];
        if (!c) return;

        const markPx = parseFloat(String(c.markPx || c.midPx || '0')) || 0;
        if (!Number.isFinite(markPx) || markPx <= 0) return;

        const prevDayPx = parseFloat(String(c.prevDayPx || '0')) || markPx;
        const oiCoins = parseFloat(String(c.openInterest || '0')) || 0;
        const volume24hUsd = parseFloat(String(c.dayNtlVlm || '0')) || 0;
        const fundingPct = (parseFloat(String(c.funding || '0')) || 0) * 100;
        const openInterestUsd = Math.round(oiCoins * markPx);

        oiSum += openInterestUsd;
        const change24hPct = prevDayPx > 0 ? ((markPx - prevDayPx) / prevDayPx) * 100 : 0;
        const longSqueeze25x = markPx * 0.962;
        const shortSqueeze25x = markPx * 1.038;
        const longSqueeze50x = markPx * 0.9815;
        const shortSqueeze50x = markPx * 1.0185;
        const dominantRisk = fundingPct >= 0.002 ? 'LONG_LIQ_ZONE' : 'SHORT_SQUEEZE_ZONE';

        parsed.push({
          symbol: `${rawName}-PERP`,
          markPx,
          change24hPct,
          openInterestUsd,
          volume24hUsd,
          fundingPct,
          longSqueeze25x,
          shortSqueeze25x,
          longSqueeze50x,
          shortSqueeze50x,
          dominantRisk,
          intensityPct: 0,
        });
      });

      if (parsed.length === 0) {
        throw new Error('No se pudieron mapear los activos perpetuos de Hyperliquid L1.');
      }

      parsed.sort((a, b) => b.openInterestUsd - a.openInterestUsd);
      const topClusters = parsed.filter((p, i) => {
        const coin = p.symbol.replace('-PERP', '');
        return coreWatch.has(coin) || i < 35 || p.openInterestUsd >= 5_000_000;
      });

      const maxOi = Math.max(...topClusters.map((p) => p.openInterestUsd), 1);
      topClusters.forEach((p) => {
        p.intensityPct = Math.max(15, Math.min(100, Math.round((p.openInterestUsd / maxOi) * 100)));
      });

      setTotalOiTracked(oiSum);
      setZones(topClusters);
    } catch (e: any) {
      setError(e?.message || 'Error consultando Open Interest real en Hyperliquid L1.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    loadLiveHyperliquidClusters();
    const timer = setInterval(loadLiveHyperliquidClusters, 10000);
    return () => clearInterval(timer);
  }, [isOpen, loadLiveHyperliquidClusters]);

  if (!isOpen) return null;

  const fmtUsdCompact = (v: number) => {
    if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
    if (v >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
    if (v >= 1e3) return `$${(v / 1e3).toFixed(0)}K`;
    return `$${v.toFixed(0)}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/85 backdrop-blur-md">
      <div className="relative w-full max-w-3xl max-h-[90vh] bg-[#070d14] border border-red-500/50 rounded-lg tactical-box tactical-box-danger flex flex-col shadow-[0_0_35px_rgba(239,68,68,0.25)] overflow-hidden font-mono-military text-slate-200">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-red-900/60 bg-[#160a0f] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Flame className="w-5 h-5 text-red-500 animate-pulse" />
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="font-warfare text-sm sm:text-base font-bold text-white uppercase tracking-wider">
                  ESCÁNER EN VIVO HYPERLIQUID L1 & ZONAS DE LIQUIDACIÓN
                </h2>
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-950 border border-emerald-500 text-emerald-300 font-bold">
                  100% REAL ON-CHAIN OI
                </span>
              </div>
              <p className="text-[10px] text-slate-400">
                Open Interest real, Funding Rate horario y niveles calculados de liquidación 25x / 50x desde metaAndAssetCtxs.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={loadLiveHyperliquidClusters}
              disabled={loading}
              className="p-1.5 rounded bg-black/60 hover:bg-slate-800 border border-slate-700 text-cyan-300 cursor-pointer"
              title="Actualizar lectura en vivo"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={() => {
                tacticalAudio.playClick();
                onClose();
              }}
              className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div className="p-4 flex-1 overflow-y-auto space-y-3 text-xs">
          <div className="relative h-28 bg-black/80 rounded border border-red-950 flex items-center justify-center overflow-hidden">
            <div className="absolute w-24 h-24 rounded-full border border-red-900/30" />
            <div className="absolute w-40 h-40 rounded-full border border-red-900/20" />
            <div className="absolute w-28 h-28 border-r-2 border-red-500/70 animate-radar origin-center pointer-events-none" />
            <div className="relative z-10 text-center px-3">
              <Crosshair className="w-6 h-6 text-red-500 mx-auto animate-pulse" />
              <p className="text-white font-bold text-xs mt-1">
                OPEN INTEREST REAL RASTREADO EN HYPERLIQUID: {fmtUsdCompact(totalOiTracked)} USDC
              </p>
              <p className="text-[10px] text-slate-400">
                Haz clic en cualquier par para cargarlo directo en el Gráfico y Cerebro Único.
              </p>
            </div>
          </div>

          {error && (
            <div className="p-2.5 rounded bg-rose-950/70 border border-rose-500 text-rose-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-2">
            {zones.map((zone) => (
              <div
                key={zone.symbol}
                className="bg-[#0b141d] p-2.5 rounded border border-slate-800 hover:border-cyan-500/60 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-bold text-white text-sm">{zone.symbol}</span>
                    <span className="text-cyan-300 font-bold">
                      ${zone.markPx >= 100 ? zone.markPx.toFixed(2) : zone.markPx.toFixed(4)}
                    </span>
                    <span
                      className={`text-[10px] font-bold ${
                        zone.change24hPct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {zone.change24hPct >= 0 ? '+' : ''}
                      {zone.change24hPct.toFixed(2)}%
                    </span>
                    <span className="text-[9px] px-1.5 py-0.2 rounded bg-black/70 border border-slate-700 text-amber-300">
                      Funding: {zone.fundingPct >= 0 ? '+' : ''}{zone.fundingPct.toFixed(4)}%
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-400 flex flex-wrap gap-3">
                    <span>
                      OI Real: <strong className="text-white">{fmtUsdCompact(zone.openInterestUsd)}</strong>
                    </span>
                    <span>
                      Vol 24h: <strong className="text-slate-200">{fmtUsdCompact(zone.volume24hUsd)}</strong>
                    </span>
                    <span className="text-rose-400">
                      Liq Longs 50x: ${zone.longSqueeze50x.toFixed(zone.markPx >= 100 ? 1 : 3)}
                    </span>
                    <span className="text-emerald-400">
                      Squeeze Shorts 50x: ${zone.shortSqueeze50x.toFixed(zone.markPx >= 100 ? 1 : 3)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="w-20 text-right hidden sm:block">
                    <span className="text-[9px] text-slate-500 block">PESO OI</span>
                    <div className="w-full bg-slate-900 h-1.5 rounded-full overflow-hidden mt-0.5">
                      <div
                        className="bg-cyan-500 h-full rounded-full"
                        style={{ width: `${zone.intensityPct}%` }}
                      />
                    </div>
                  </div>

                  {onSelectSymbol && (
                    <button
                      onClick={() => {
                        tacticalAudio.playClick();
                        onSelectSymbol(zone.symbol);
                        onClose();
                      }}
                      className="px-2.5 py-1 rounded bg-cyan-950 hover:bg-cyan-900 border border-cyan-500/60 text-cyan-200 text-[10px] font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <span>OPERAR</span>
                      <ArrowUpRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="border-t border-red-950 bg-[#160a0f] px-4 py-2.5 flex justify-end">
          <button
            onClick={() => {
              tacticalAudio.playClick();
              onClose();
            }}
            className="px-4 py-1.5 rounded bg-red-600 hover:bg-red-500 text-white font-bold text-xs uppercase tracking-wider cursor-pointer"
          >
            CERRAR ESCÁNER
          </button>
        </div>
      </div>
    </div>
  );
};
