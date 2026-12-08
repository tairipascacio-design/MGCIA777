import { CryptoAsset, MarginMode, OrderSide, Position } from '../types/trading';

export interface HyperliquidRawAssetPosition {
  position?: {
    coin?: string;
    szi?: string;
    entryPx?: string;
    positionValue?: string;
    unrealizedPnl?: string;
    returnOnEquity?: string;
    liquidationPx?: string | null;
    marginUsed?: string;
    leverage?: {
      type?: string;
      value?: number;
    };
  };
}

export interface HyperliquidRawOpenOrder {
  oid?: number | string;
  coin?: string;
  side?: string;
  limitPx?: string;
  triggerPx?: string;
  sz?: string;
  reduceOnly?: boolean;
  isTrigger?: boolean;
  orderType?: string;
  tpsl?: 'tp' | 'sl' | string;
}

export interface OnChainPositionView extends Position {
  coin: string;
  szi: number;
  absSzi: number;
  notionalUsd: number;
  tpOrderOid?: number;
  slOrderOid?: number;
  hasOnChainTp: boolean;
  hasOnChainSl: boolean;
}

export interface OnChainPositionsSnapshot {
  walletAddress: string | null;
  positions: OnChainPositionView[];
  rawAssetPositions: HyperliquidRawAssetPosition[];
  openOrders: HyperliquidRawOpenOrder[];
  lastSyncedAt: number | null;
  isReconnecting: boolean;
  reconnectError: string | null;
}

export const EMPTY_ONCHAIN_SNAPSHOT: OnChainPositionsSnapshot = {
  walletAddress: null,
  positions: [],
  rawAssetPositions: [],
  openOrders: [],
  lastSyncedAt: null,
  isReconnecting: false,
  reconnectError: null,
};

/**
 * Pure single-source-of-truth mapper from Hyperliquid clearinghouseState.assetPositions
 * and frontendOpenOrders into strict on-chain Position views.
 * Zero local/simulated positions are ever injected.
 */
export function mapHyperliquidToOnChainPositions(
  rawAssetPositions: HyperliquidRawAssetPosition[] = [],
  openOrders: HyperliquidRawOpenOrder[] = [],
  liveAssets: CryptoAsset[] = []
): OnChainPositionView[] {
  if (!Array.isArray(rawAssetPositions) || rawAssetPositions.length === 0) {
    return [];
  }

  const mapped: OnChainPositionView[] = [];

  for (const item of rawAssetPositions) {
    const p = item?.position;
    if (!p) continue;
    const coin = String(p.coin || '').replace(/-PERP$/i, '').trim().toUpperCase();
    const szi = parseFloat(String(p.szi ?? '0'));
    if (!coin || !Number.isFinite(szi) || Math.abs(szi) <= 0) continue;

    const absSzi = Math.abs(szi);
    const side: OrderSide = szi > 0 ? 'LONG' : 'SHORT';
    const entryPrice = parseFloat(String(p.entryPx ?? '0')) || 0;
    const symbol = `${coin}-PERP`;
    const liveAsset = liveAssets.find((a) => a.symbol.toUpperCase() === symbol);
    const markPrice = liveAsset && liveAsset.currentPrice > 0 ? liveAsset.currentPrice : entryPrice;
    const margin = parseFloat(String(p.marginUsed ?? '0')) || 0;
    const leverage = Math.max(1, Number(p.leverage?.value || 1));
    const marginMode: MarginMode =
      String(p.leverage?.type || '').toLowerCase() === 'cross' ? 'CROSS' : 'ISOLATED';
    const liquidationPrice = parseFloat(String(p.liquidationPx ?? '0')) || 0;
    const rawUnrealizedPnl = parseFloat(String(p.unrealizedPnl ?? '0'));
    const computedUnrealized =
      entryPrice > 0 && markPrice > 0
        ? Number(((side === 'LONG' ? markPrice - entryPrice : entryPrice - markPrice) * absSzi).toFixed(2))
        : 0;
    const pnl = Number.isFinite(rawUnrealizedPnl)
      ? Number(rawUnrealizedPnl.toFixed(2))
      : computedUnrealized;
    const rawRoe = parseFloat(String(p.returnOnEquity ?? 'NaN'));
    const roe = Number.isFinite(rawRoe)
      ? Number((rawRoe * 100).toFixed(2))
      : margin > 0
      ? Number(((pnl / margin) * 100).toFixed(2))
      : 0;
    const notionalUsd = Number(
      (parseFloat(String(p.positionValue ?? '0')) || absSzi * (markPrice || entryPrice)).toFixed(2)
    );

    // Match real on-chain reduceOnly TP/SL trigger orders for this coin
    const reduceOnlyForCoin = (openOrders || []).filter(
      (ord) =>
        String(ord?.coin || '').replace(/-PERP$/i, '').trim().toUpperCase() === coin &&
        Boolean(ord?.reduceOnly)
    );

    let takeProfit: number | undefined;
    let tpOrderOid: number | undefined;
    let stopLoss: number | undefined;
    let slOrderOid: number | undefined;

    for (const ord of reduceOnlyForCoin) {
      const px = parseFloat(String(ord?.triggerPx || ord?.limitPx || '0'));
      if (!Number.isFinite(px) || px <= 0) continue;
      const oidNum = Number(ord?.oid || 0) || undefined;
      const explicitType = String(ord?.tpsl || ord?.orderType || '').toLowerCase();

      const isTp =
        explicitType.includes('tp') ||
        explicitType.includes('take profit') ||
        (explicitType === '' && (side === 'LONG' ? px > entryPrice && px > markPrice : px < entryPrice && px < markPrice));
      const isSl =
        explicitType.includes('sl') ||
        explicitType.includes('stop') ||
        (!isTp && (side === 'LONG' ? px <= markPrice : px >= markPrice));

      if (isTp) {
        if (takeProfit === undefined) {
          takeProfit = px;
          tpOrderOid = oidNum;
        }
      } else if (isSl) {
        if (
          stopLoss === undefined ||
          (side === 'LONG' ? px > stopLoss : px < stopLoss)
        ) {
          stopLoss = px;
          slOrderOid = oidNum;
        }
      }
    }

    const breakEvenActivated =
      stopLoss !== undefined &&
      entryPrice > 0 &&
      (side === 'LONG' ? stopLoss >= entryPrice : stopLoss <= entryPrice);

    mapped.push({
      id: `hl:${coin}:${side}`,
      coin,
      symbol,
      side,
      szi,
      absSzi,
      entryPrice,
      markPrice,
      size: absSzi,
      margin,
      notionalUsd,
      leverage,
      liquidationPrice,
      takeProfit,
      stopLoss,
      tpOrderOid,
      slOrderOid,
      hasOnChainTp: takeProfit !== undefined,
      hasOnChainSl: stopLoss !== undefined,
      marginMode,
      protocol: 'HYPERLIQUID',
      pnl,
      roe,
      openedAt: Date.now(),
      autoBreakEvenEnabled: true,
      breakEvenActivated,
      breakEvenPrice: breakEvenActivated ? stopLoss : undefined,
    });
  }

  return mapped;
}

/**
 * Fail-closed snapshot reducer for on-chain Hyperliquid positions:
 * - On network error: FREEZES the last confirmed real clearinghouseState positions with `isReconnecting: true`.
 * - On wallet disconnect / address change: clears immediately (never shows stale positions from another wallet).
 * - On successful sync: replaces with fresh real clearinghouseState positions and clears `isReconnecting`.
 */
export function resolveOnChainPositionsSnapshot(
  prev: OnChainPositionsSnapshot,
  event:
    | { type: 'DISCONNECT' }
    | {
        type: 'SYNC_SUCCESS';
        walletAddress: string;
        rawAssetPositions: HyperliquidRawAssetPosition[];
        openOrders: HyperliquidRawOpenOrder[];
        liveAssets: CryptoAsset[];
        syncedAt?: number;
      }
    | {
        type: 'SYNC_ERROR';
        walletAddress: string;
        errorMessage: string;
      }
): OnChainPositionsSnapshot {
  if (event.type === 'DISCONNECT') {
    return EMPTY_ONCHAIN_SNAPSHOT;
  }

  const normalizedAddr = event.walletAddress.trim().toLowerCase();

  if (event.type === 'SYNC_ERROR') {
    const isSameWallet =
      prev.walletAddress !== null && prev.walletAddress.toLowerCase() === normalizedAddr;
    if (!isSameWallet) {
      return {
        ...EMPTY_ONCHAIN_SNAPSHOT,
        walletAddress: event.walletAddress,
        isReconnecting: true,
        reconnectError: event.errorMessage,
      };
    }
    return {
      ...prev,
      isReconnecting: true,
      reconnectError: event.errorMessage,
    };
  }

  const mapped = mapHyperliquidToOnChainPositions(
    event.rawAssetPositions,
    event.openOrders,
    event.liveAssets
  );

  return {
    walletAddress: event.walletAddress,
    positions: mapped,
    rawAssetPositions: event.rawAssetPositions,
    openOrders: event.openOrders,
    lastSyncedAt: event.syncedAt ?? Date.now(),
    isReconnecting: false,
    reconnectError: null,
  };
}

export interface HyperliquidWireOrder {
  a: number;
  b: boolean;
  p: string;
  s: string;
  r: boolean;
  t:
    | { limit: { tif: 'Alo' | 'Ioc' | 'Gtc' } }
    | { trigger: { isMarket: boolean; triggerPx: string; tpsl: 'tp' | 'sl' } };
  c?: `0x${string}`;
}

export interface HyperliquidOrderAction {
  type: 'order';
  orders: HyperliquidWireOrder[];
  grouping: 'na' | 'normalTpsl' | 'positionTpsl';
}

/**
 * Builds Hyperliquid's official atomic Entry + Child TP/SL batch (`grouping: 'normalTpsl'`)
 * so TP and SL triggers are registered on-chain directly on app.hyperliquid.xyz
 * whether the parent entry is Post-Only (Alo) or IOC.
 */
export function buildHyperliquidEntryOrderAction(params: {
  assetIndex: number;
  isBuy: boolean;
  limitPx: string;
  sizeWire: string;
  tif: 'Alo' | 'Ioc' | 'Gtc';
  reduceOnly: boolean;
  cloid: `0x${string}`;
  tpTriggerPx?: string;
  tpExecPx?: string;
  slTriggerPx?: string;
  slExecPx?: string;
}): HyperliquidOrderAction {
  const entryOrder: HyperliquidWireOrder = {
    a: params.assetIndex,
    b: params.isBuy,
    p: params.limitPx,
    s: params.sizeWire,
    r: params.reduceOnly,
    t: { limit: { tif: params.tif } },
    c: params.cloid,
  };

  if (params.reduceOnly) {
    return {
      type: 'order',
      orders: [entryOrder],
      grouping: 'na',
    };
  }

  const exitBuy = !params.isBuy;
  const childTriggers: HyperliquidWireOrder[] = [];

  if (params.tpTriggerPx && parseFloat(params.tpTriggerPx) > 0) {
    childTriggers.push({
      a: params.assetIndex,
      b: exitBuy,
      p: params.tpExecPx || params.tpTriggerPx,
      s: params.sizeWire,
      r: true,
      t: { trigger: { isMarket: true, triggerPx: params.tpTriggerPx, tpsl: 'tp' } },
    });
  }

  if (params.slTriggerPx && parseFloat(params.slTriggerPx) > 0) {
    childTriggers.push({
      a: params.assetIndex,
      b: exitBuy,
      p: params.slExecPx || params.slTriggerPx,
      s: params.sizeWire,
      r: true,
      t: { trigger: { isMarket: true, triggerPx: params.slTriggerPx, tpsl: 'sl' } },
    });
  }

  if (childTriggers.length > 0) {
    return {
      type: 'order',
      orders: [entryOrder, ...childTriggers],
      grouping: 'normalTpsl',
    };
  }

  return {
    type: 'order',
    orders: [entryOrder],
    grouping: 'na',
  };
}

/**
 * Builds Hyperliquid's official position-linked TP/SL trigger action (`grouping: 'positionTpsl'`)
 * with `r: true` (reduceOnly) so Break-Even / Escudo Verde SL & TP orders attach directly
 * to the open position on-chain and remain active even if the browser closes.
 */
export function buildHyperliquidPositionTriggerAction(params: {
  assetIndex: number;
  positionSide: OrderSide;
  sizeWire: string;
  slTriggerPx?: string;
  slExecPx?: string;
  tpTriggerPx?: string;
  tpExecPx?: string;
}): HyperliquidOrderAction {
  const exitBuy = params.positionSide === 'SHORT';
  const orders: HyperliquidWireOrder[] = [];

  if (params.tpTriggerPx && parseFloat(params.tpTriggerPx) > 0) {
    orders.push({
      a: params.assetIndex,
      b: exitBuy,
      p: params.tpExecPx || params.tpTriggerPx,
      s: params.sizeWire,
      r: true,
      t: { trigger: { isMarket: true, triggerPx: params.tpTriggerPx, tpsl: 'tp' } },
    });
  }

  if (params.slTriggerPx && parseFloat(params.slTriggerPx) > 0) {
    orders.push({
      a: params.assetIndex,
      b: exitBuy,
      p: params.slExecPx || params.slTriggerPx,
      s: params.sizeWire,
      r: true,
      t: { trigger: { isMarket: true, triggerPx: params.slTriggerPx, tpsl: 'sl' } },
    });
  }

  return {
    type: 'order',
    orders,
    grouping: 'positionTpsl',
  };
}

/**
 * Extracts exact Hyperliquid L1 error message from exchange HTTP/JSON responses.
 */
export function extractHyperliquidExchangeError(
  data: any,
  fallbackStatus?: number
): string | null {
  if (!data) {
    return fallbackStatus && fallbackStatus >= 400
      ? `Hyperliquid L1 HTTP ${fallbackStatus}: respuesta vacía`
      : null;
  }
  if (data.status === 'err') {
    if (typeof data.response === 'string' && data.response.trim()) return data.response.trim();
    if (typeof data.error === 'string' && data.error.trim()) return data.error.trim();
    return JSON.stringify(data);
  }
  const statuses = data?.response?.data?.statuses;
  if (Array.isArray(statuses)) {
    const errors = statuses
      .map((st: any) => (typeof st?.error === 'string' ? st.error.trim() : ''))
      .filter(Boolean);
    if (errors.length > 0) {
      return errors.join(' | ');
    }
  }
  if (typeof data.error === 'string' && data.error.trim()) {
    return data.error.trim();
  }
  return null;
}
