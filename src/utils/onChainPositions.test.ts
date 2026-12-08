import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMPTY_ONCHAIN_SNAPSHOT,
  mapHyperliquidToOnChainPositions,
  resolveOnChainPositionsSnapshot,
  buildHyperliquidEntryOrderAction,
  buildHyperliquidPositionTriggerAction,
  extractHyperliquidExchangeError,
} from './onChainPositions';

test('mapHyperliquidToOnChainPositions maps strictly non-zero clearinghouseState positions and attaches on-chain TP/SL', () => {
  const mapped = mapHyperliquidToOnChainPositions(
    [
      {
        position: {
          coin: 'BTC',
          szi: '0.02',
          entryPx: '44000',
          positionValue: '890',
          unrealizedPnl: '10.50',
          returnOnEquity: '0.0525',
          liquidationPx: '35800',
          marginUsed: '200',
          leverage: { type: 'isolated', value: 5 },
        },
      },
      {
        // Zero-size closed entry must be ignored
        position: {
          coin: 'ETH',
          szi: '0',
          entryPx: '1400',
          unrealizedPnl: '0',
          marginUsed: '0',
        },
      },
    ],
    [
      {
        oid: 101,
        coin: 'BTC',
        side: 'A',
        triggerPx: '46200',
        reduceOnly: true,
        tpsl: 'tp',
      },
      {
        oid: 102,
        coin: 'BTC',
        side: 'A',
        triggerPx: '44100',
        reduceOnly: true,
        tpsl: 'sl',
      },
    ]
  );

  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].symbol, 'BTC-PERP');
  assert.equal(mapped[0].side, 'LONG');
  assert.equal(mapped[0].pnl, 10.5);
  assert.equal(mapped[0].takeProfit, 46200);
  assert.equal(mapped[0].stopLoss, 44100);
  assert.equal(mapped[0].hasOnChainTp, true);
  assert.equal(mapped[0].hasOnChainSl, true);
  assert.equal(mapped[0].breakEvenActivated, true);
});

test('resolveOnChainPositionsSnapshot freezes last real positions with isReconnecting=true on temporary network drop', () => {
  const addr = '0x1111111111111111111111111111111111111111';
  const synced = resolveOnChainPositionsSnapshot(EMPTY_ONCHAIN_SNAPSHOT, {
    type: 'SYNC_SUCCESS',
    walletAddress: addr,
    rawAssetPositions: [
      {
        position: {
          coin: 'SOL',
          szi: '-2.5',
          entryPx: '60',
          unrealizedPnl: '4.25',
          marginUsed: '30',
          leverage: { type: 'isolated', value: 5 },
        },
      },
    ],
    openOrders: [],
    liveAssets: [],
    syncedAt: 1700000000000,
  });

  assert.equal(synced.positions.length, 1);
  assert.equal(synced.isReconnecting, false);
  assert.equal(synced.positions[0].side, 'SHORT');

  // Temporary network failure -> freezes exact last real positions + sets Reconectando flag
  const frozen = resolveOnChainPositionsSnapshot(synced, {
    type: 'SYNC_ERROR',
    walletAddress: addr,
    errorMessage: 'Timeout Hyperliquid info API',
  });

  assert.equal(frozen.isReconnecting, true);
  assert.equal(frozen.reconnectError, 'Timeout Hyperliquid info API');
  assert.equal(frozen.positions.length, 1);
  assert.equal(frozen.positions[0].coin, 'SOL');

  // Disconnect immediately clears all frozen state
  const cleared = resolveOnChainPositionsSnapshot(frozen, { type: 'DISCONNECT' });
  assert.equal(cleared.positions.length, 0);
  assert.equal(cleared.isReconnecting, false);
});

test('buildHyperliquidEntryOrderAction emits atomic normalTpsl with reduceOnly TP and SL triggers', () => {
  const action = buildHyperliquidEntryOrderAction({
    assetIndex: 0,
    isBuy: true,
    limitPx: '44300',
    sizeWire: '0.01',
    tif: 'Alo',
    reduceOnly: false,
    cloid: '0x00000000000000000000000000000001',
    tpTriggerPx: '46000',
    tpExecPx: '45310',
    slTriggerPx: '43600',
    slExecPx: '42728',
  });

  assert.equal(action.grouping, 'normalTpsl');
  assert.equal(action.orders.length, 3);
  assert.equal(action.orders[0].r, false);
  assert.deepEqual(action.orders[0].t, { limit: { tif: 'Alo' } });
  assert.equal(action.orders[1].r, true);
  assert.equal(action.orders[1].b, false);
  assert.deepEqual(action.orders[1].t, {
    trigger: { isMarket: true, triggerPx: '46000', tpsl: 'tp' },
  });
  assert.equal(action.orders[2].r, true);
  assert.equal(action.orders[2].b, false);
  assert.deepEqual(action.orders[2].t, {
    trigger: { isMarket: true, triggerPx: '43600', tpsl: 'sl' },
  });
});

test('buildHyperliquidPositionTriggerAction emits positionTpsl with reduceOnly=true for Break-Even / Escudo Verde', () => {
  const action = buildHyperliquidPositionTriggerAction({
    assetIndex: 4,
    positionSide: 'LONG',
    sizeWire: '1.5',
    slTriggerPx: '60.09',
    slExecPx: '58.89',
  });

  assert.equal(action.grouping, 'positionTpsl');
  assert.equal(action.orders.length, 1);
  assert.equal(action.orders[0].r, true);
  assert.equal(action.orders[0].b, false);
  assert.deepEqual(action.orders[0].t, {
    trigger: { isMarket: true, triggerPx: '60.09', tpsl: 'sl' },
  });
});

test('extractHyperliquidExchangeError returns exact exchange rejection reason', () => {
  assert.equal(
    extractHyperliquidExchangeError({
      status: 'ok',
      response: {
        data: {
          statuses: [{ error: 'Order must have minimum value of $10.' }],
        },
      },
    }),
    'Order must have minimum value of $10.'
  );
  assert.equal(
    extractHyperliquidExchangeError({
      status: 'err',
      response: 'Insufficient margin to place order.',
    }),
    'Insufficient margin to place order.'
  );
});
