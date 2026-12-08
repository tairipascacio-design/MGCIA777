import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPresetBundle,
  evaluateDynamicGridStrategy,
  evaluateSmartDcaStrategy,
  evaluateBreakoutMomentumStrategy,
  type OhlcvCandle,
} from './proBotStrategies';
import {
  DEFAULT_PRO_RISK_LIMITS,
  calculateDynamicPositionSize,
  evaluateCircuitBreakers,
  evaluateExecutionQuality,
  normalizeExchangeOrder,
  reconcileOrdersAndPositions,
  computePerformanceMetrics,
  type ProBotPosition,
  type ProBotClosedTrade,
} from './proBotRiskEngine';
import {
  encryptSecretAes256Gcm,
  decryptSecretAes256Gcm,
  validateApiCredentialPermissions,
} from '../../server/botProVault';

function buildRangingCandles(count = 40, base = 100): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  for (let i = 0; i < count; i++) {
    const wave = Math.sin(i * 0.7) * 1.2;
    const close = base + wave;
    out.push({
      open: close - 0.2,
      high: close + 0.6,
      low: close - 0.6,
      close,
      volume: 1000,
    });
  }
  return out;
}

function buildTrendingCandles(count = 40, start = 100, step = 2.4): OhlcvCandle[] {
  const out: OhlcvCandle[] = [];
  for (let i = 0; i < count; i++) {
    const open = start + i * step;
    const close = open + step * 0.9;
    out.push({
      open,
      high: close + 0.8,
      low: open - 0.2,
      close,
      volume: 1000,
    });
  }
  return out;
}

test('Dynamic Grid generates 10-30 Post-Only levels and pauses counter-trend buys when ADX is high', () => {
  const preset = createPresetBundle('MODERADO', 'DYNAMIC_GRID');
  const ranging = buildRangingCandles(40, 100);
  const resRange = evaluateDynamicGridStrategy(ranging, 99.5, preset.grid);
  assert.equal(resRange.levels.length, 18);
  assert.ok(resRange.levels.every((l) => l.postOnly === true));
  assert.ok(resRange.globalStopLoss < resRange.lowerBound);

  const strongTrend = buildTrendingCandles(40, 100, 3.0);
  const resTrend = evaluateDynamicGridStrategy(strongTrend, strongTrend[strongTrend.length - 1].close, preset.grid);
  assert.equal(resTrend.trendPaused, true);
  assert.ok(resTrend.adx14 >= preset.grid.adxPauseThreshold);
  assert.ok(resTrend.levels.some((l) => l.status === 'PAUSED_BY_ADX'));
});

test('Smart DCA triggers only on RSI(14)<30 + lower Bollinger touch with bounded 1.2x-1.5x safety orders', () => {
  const preset = createPresetBundle('MODERADO', 'SMART_DCA');
  // Steady range followed by sharp oversold flush below lower Bollinger Band (-2SD)
  const candles: OhlcvCandle[] = [];
  let px = 120;
  for (let i = 0; i < 32; i++) {
    const prev = px;
    if (i < 22) {
      px = 120 + Math.sin(i * 0.5) * 0.4;
    } else if (i < 31) {
      px -= 0.7;
    } else {
      px -= 7.5; // Capitulation flush piercing -2SD Bollinger band
    }
    candles.push({
      open: prev,
      high: Math.max(prev, px) + 0.2,
      low: Math.min(prev, px) - 0.5,
      close: px,
      volume: 1500,
    });
  }

  const evalDca = evaluateSmartDcaStrategy(candles, px, preset.dca, 200);
  assert.equal(evalDca.oversoldTriggered, true);
  assert.equal(evalDca.lowerBandTouched, true);
  assert.equal(evalDca.signal, 'LONG');
  assert.equal(evalDca.safetyOrders.length, 4);
  assert.ok(evalDca.safetyOrders[0].triggerPrice < px);
  assert.ok(evalDca.dynamicTakeProfit > px);
  assert.equal(evalDca.trailingTpDeviationPct, 0.3);
});

test('Breakout Momentum requires Donchian(20) break + 1.5x volume + HTF EMA50 alignment', () => {
  const preset = createPresetBundle('MODERADO', 'BREAKOUT_MOMENTUM');
  const candles = buildRangingCandles(30, 100);
  // Breakout candle above 20-period high with 2.2x volume
  candles.push({
    open: 101.2,
    high: 106.0,
    low: 101.0,
    close: 105.5,
    volume: 2200,
  });
  const htfCandles = buildTrendingCandles(60, 70, 0.5); // EMA50 well below 105.5

  const res = evaluateBreakoutMomentumStrategy(candles, htfCandles, 105.5, preset.breakout);
  assert.equal(res.signal, 'LONG');
  assert.equal(res.volumeConfirmed, true);
  assert.equal(res.trendBias, 'BULLISH');
  assert.ok(res.partialTpPrice > 105.5);
  assert.ok(res.trailingStopDistance > 0);
});

test('Dynamic Position Sizing uses (Equity * Risk%) / |Entry - SL| accurately', () => {
  const res = calculateDynamicPositionSize({
    equityUsd: 10_000,
    riskPct: 1.5, // $150 risk
    entryPrice: 100,
    stopLossPrice: 95, // $5 stop distance -> 30 units -> $3,000 notional
    leverage: 3,
  });
  assert.equal(res.allowed, true);
  assert.equal(res.riskAmountUsd, 150);
  assert.equal(res.notionalUsd, 3000);
  assert.equal(res.quantity, 30);
  assert.equal(res.marginRequiredUsd, 1000);
});

test('Circuit Breakers block daily loss, HWM drawdown, max positions, and correlated altcoins', () => {
  const samplePos = (id: string, symbol: string, side: 'LONG' | 'SHORT'): ProBotPosition => ({
    id,
    clientOrderId: `cl_${id}`,
    symbol,
    side,
    strategy: 'BREAKOUT_MOMENTUM',
    mode: 'LIVE',
    entryPrice: 100,
    markPrice: 100,
    quantity: 1,
    notionalUsd: 100,
    marginUsd: 33,
    leverage: 3,
    stopLoss: 95,
    takeProfit: 110,
    initialStopLoss: 95,
    reduceOnlyProtected: true,
    breakEvenMoved: false,
    partialClosed50: false,
    feesPaidUsd: 0.1,
    fundingPaidUsd: 0,
    unrealizedPnlUsd: 0,
    openedAt: Date.now(),
  });

  // 1. Daily max loss tripped (-4% vs -3.5% limit)
  const daily = evaluateCircuitBreakers({
    currentEquityUsd: 9600,
    dailyStartEquityUsd: 10000,
    highWaterMarkUsd: 10000,
    openPositions: [],
    limits: DEFAULT_PRO_RISK_LIMITS,
  });
  assert.equal(daily.allowed, false);
  assert.equal(daily.dailyLossTripped, true);

  // 2. High-Water Mark drawdown tripped (-9% vs -8% limit)
  const hwm = evaluateCircuitBreakers({
    currentEquityUsd: 9100,
    dailyStartEquityUsd: 9200,
    highWaterMarkUsd: 10000,
    openPositions: [],
    limits: DEFAULT_PRO_RISK_LIMITS,
  });
  assert.equal(hwm.allowed, false);
  assert.equal(hwm.hwmDrawdownTripped, true);

  // 3. Correlated altcoin guard blocks 3rd altcoin in same direction
  const corr = evaluateCircuitBreakers({
    currentEquityUsd: 10000,
    dailyStartEquityUsd: 10000,
    highWaterMarkUsd: 10000,
    openPositions: [samplePos('1', 'SOL-PERP', 'LONG'), samplePos('2', 'ETH-PERP', 'LONG')],
    candidateSymbol: 'HYPE-PERP',
    candidateSide: 'LONG',
    limits: DEFAULT_PRO_RISK_LIMITS,
  });
  assert.equal(corr.allowed, false);
  assert.equal(corr.correlationTripped, true);

  // 4. Unconnected wallet ($0 equity and $0 baseline) reports 0% PnL and 0% DD without tripping breakers
  const emptyWallet = evaluateCircuitBreakers({
    currentEquityUsd: 0,
    dailyStartEquityUsd: 0,
    highWaterMarkUsd: 0,
    openPositions: [],
    limits: DEFAULT_PRO_RISK_LIMITS,
  });
  assert.equal(emptyWallet.allowed, true);
  assert.equal(emptyWallet.dailyPnlPct, 0);
  assert.equal(emptyWallet.drawdownFromHwmPct, 0);
  assert.equal(emptyWallet.dailyLossTripped, false);
  assert.equal(emptyWallet.hwmDrawdownTripped, false);
});

test('Execution Quality Filter rejects spread > 0.15% with readable Spanish log', () => {
  const badSpread = evaluateExecutionQuality({
    symbol: 'SOL-PERP',
    bestBid: 100,
    bestAsk: 100.26, // 0.26%
    volume24hUsd: 25_000_000,
    maxSpreadPct: 0.15,
    minVolume24hUsd: 5_000_000,
  });
  assert.equal(badSpread.passed, false);
  assert.match(badSpread.reason, /spread 0\.26% supera el límite de 0\.15%/i);
});

test('OMS normalizes tickSize/stepSize, generates idempotent clientOrderId, and reconciles missing SL & orphans', () => {
  const norm1 = normalizeExchangeOrder({
    symbol: 'ETH-PERP',
    side: 'LONG',
    price: 3000.127,
    quantity: 0.4567,
    tickSize: 0.1,
    stepSize: 0.01,
    minNotionalUsd: 10,
    idempotencySeed: 'signal-123',
  });
  const norm2 = normalizeExchangeOrder({
    symbol: 'ETH-PERP',
    side: 'LONG',
    price: 3000.127,
    quantity: 0.4567,
    tickSize: 0.1,
    stepSize: 0.01,
    minNotionalUsd: 10,
    idempotencySeed: 'signal-123',
  });
  assert.equal(norm1.valid, true);
  assert.equal(norm1.normalizedPrice, 3000.1);
  assert.equal(norm1.normalizedQty, 0.45);
  assert.equal(norm1.clientOrderId, norm2.clientOrderId);

  const posUnprotected: ProBotPosition = {
    id: 'p1',
    clientOrderId: norm1.clientOrderId,
    symbol: 'ETH-PERP',
    side: 'LONG',
    strategy: 'DYNAMIC_GRID',
    mode: 'LIVE',
    entryPrice: 3000,
    markPrice: 3020,
    quantity: 0.45,
    notionalUsd: 1350,
    marginUsd: 450,
    leverage: 3,
    stopLoss: 2920,
    takeProfit: 3150,
    initialStopLoss: 2920,
    reduceOnlyProtected: false,
    breakEvenMoved: false,
    partialClosed50: false,
    feesPaidUsd: 0.5,
    fundingPaidUsd: 0.1,
    unrealizedPnlUsd: 9,
    openedAt: Date.now(),
  };

  const recon = reconcileOrdersAndPositions(
    [posUnprotected],
    [{ oid: '999', symbol: 'SOL-PERP', reduceOnly: true, type: 'SL' }]
  );
  assert.equal(recon.healthy, false);
  assert.deepEqual(recon.missingSlSymbols, ['ETH-PERP']);
  assert.deepEqual(recon.orphanOrderIds, ['999']);
});

test('Performance Metrics compute Win Rate, Profit Factor, Net PnL (after fees/funding), and Max Drawdown', () => {
  const closed: ProBotClosedTrade[] = [
    {
      id: 't1',
      clientOrderId: 'c1',
      symbol: 'BTC-PERP',
      side: 'LONG',
      strategy: 'BREAKOUT_MOMENTUM',
      mode: 'LIVE',
      entryPrice: 90000,
      exitPrice: 92000,
      quantity: 0.1,
      grossPnlUsd: 200,
      feesUsd: 4,
      fundingUsd: 1,
      netPnlUsd: 195,
      openedAt: 1000,
      closedAt: 2000,
      exitReason: 'TAKE_PROFIT',
    },
    {
      id: 't2',
      clientOrderId: 'c2',
      symbol: 'ETH-PERP',
      side: 'LONG',
      strategy: 'SMART_DCA',
      mode: 'LIVE',
      entryPrice: 3000,
      exitPrice: 2900,
      quantity: 1,
      grossPnlUsd: -100,
      feesUsd: 3,
      fundingUsd: 0.5,
      netPnlUsd: -103.5,
      openedAt: 3000,
      closedAt: 4000,
      exitReason: 'STOP_LOSS',
    },
  ];
  const m = computePerformanceMetrics({
    initialEquityUsd: 10_000,
    closedTrades: closed,
    openPositions: [],
    highWaterMarkUsd: 10_195,
  });
  assert.equal(m.winRatePct, 50);
  assert.equal(m.realizedNetPnlUsd, 91.5);
  assert.equal(m.profitFactor, 1.88);
  assert.ok(m.maxDrawdownPct > 0.9 && m.maxDrawdownPct < 1.2);
});

test('AES-256-GCM vault round-trips secrets and rejects API keys with Withdraw permission', () => {
  const secret = 'hl_live_secret_9876543210abcdef';
  const encrypted = encryptSecretAes256Gcm(secret);
  assert.equal(encrypted.algorithm, 'aes-256-gcm');
  assert.notEqual(encrypted.ciphertextHex, secret);
  assert.equal(decryptSecretAes256Gcm(encrypted), secret);

  const rejectedWithdraw = validateApiCredentialPermissions({
    apiKey: 'ak_1234567890abcdef',
    apiSecret: secret,
    permissions: { canRead: true, canTrade: true, canWithdraw: true },
  });
  assert.equal(rejectedWithdraw.accepted, false);
  assert.equal(rejectedWithdraw.httpStatus, 403);
  assert.equal(rejectedWithdraw.checks.withdrawBlocked, false);

  const accepted = validateApiCredentialPermissions({
    apiKey: 'ak_1234567890abcdef',
    apiSecret: secret,
    permissions: { canRead: true, canTrade: true, canWithdraw: false },
  });
  assert.equal(accepted.accepted, true);
  assert.equal(accepted.checks.tradingPermitted, true);
  assert.equal(accepted.checks.withdrawBlocked, true);
});
