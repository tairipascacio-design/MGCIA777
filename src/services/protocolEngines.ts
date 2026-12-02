import { ProtocolId } from '../types/protocols';
import { OrderSide, MarginMode } from '../types/trading';
import { HyperliquidExchangeService } from '../utils/hyperliquidExchange';
import { getEthereumProvider } from '../utils/web3Wallet';
import { safeReadJson } from '../utils/safeFetch';

const HL_API = 'https://api.hyperliquid.xyz/info';

export interface ProtocolMarketQuote {
  symbol: string;
  price: number;
  fundingRate: number;
  openInterest: number;
  volume24h: number;
  oraclePrice: number;
  status: 'ACTIVE' | 'DEGRADED';
}

export class ProtocolEnginesService {
  // Fetch real mid prices from Hyperliquid L1
  public static async fetchHyperliquidMids(): Promise<Record<string, number>> {
    try {
      const res = await fetch(HL_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'allMids' }),
      });
      if (!res.ok) throw new Error(`Hyperliquid HTTP error ${res.status}`);
      const data = await safeReadJson(res, 'HL direct allMids');
      const mids: Record<string, number> = {};
      for (const [coin, priceStr] of Object.entries(data)) {
        mids[`${coin}-PERP`] = parseFloat(priceStr as string);
      }
      return mids;
    } catch (err) {
      console.warn('Hyperliquid direct fetch failed:', err);
      return {};
    }
  }

  // Fetch real L2 Orderbook from Hyperliquid L1
  public static async fetchHyperliquidL2Book(coin: string = 'BTC') {
    try {
      const res = await fetch(HL_API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'l2Book', coin }),
      });
      if (!res.ok) throw new Error(`Hyperliquid Book HTTP error ${res.status}`);
      return await safeReadJson(res, 'HL direct l2Book');
    } catch (err) {
      console.warn('Hyperliquid L2 Book fetch failed:', err);
      return null;
    }
  }

  // Real On-Chain / Exchange Order Dispatch (zero simulation!)
  public static async dispatchOrder(
    protocol: ProtocolId,
    order: {
      symbol: string;
      side: OrderSide;
      margin: number;
      leverage: number;
      marginMode: MarginMode;
      price: number;
      takeProfit?: number;
      stopLoss?: number;
      walletAddress?: string;
      agentWalletAddress?: string;
      agentPrivateKey?: string;
      reduceOnly?: boolean;
      exactCoinSize?: number;
      postOnly?: boolean;
      cloid?: string;
      signalExpiresAt?: number;
      bestBid?: number;
      bestAsk?: number;
    }
  ): Promise<{
    success: boolean;
    txHash: string;
    protocolResponse: string;
    filledAvgPx?: number;
    filledTotalSz?: number;
    oid?: number;
    cloid?: string;
    executionMode?: string;
  }> {
    if (protocol === 'HYPERLIQUID') {
      if (!order.walletAddress) {
        throw new Error('Conecta o importa tu billetera (0x...) antes de operar en Hyperliquid L1.');
      }
      if (!order.agentPrivateKey) {
        throw new Error(
          'Falta Agent Wallet firmada. Abre la Bóveda Web3 -> AGENT WALLET para autorizarla en Hyperliquid (MetaMask o API Key).'
        );
      }

      return await HyperliquidExchangeService.placeOrder({
        symbol: order.symbol,
        side: order.side,
        marginUsdc: order.margin,
        leverage: order.leverage,
        marginMode: order.marginMode,
        price: order.price,
        takeProfit: order.takeProfit,
        stopLoss: order.stopLoss,
        reduceOnly: order.reduceOnly,
        exactCoinSize: order.exactCoinSize,
        postOnly: order.postOnly,
        cloid: order.cloid,
        signalExpiresAt: order.signalExpiresAt,
        bestBid: order.bestBid,
        bestAsk: order.bestAsk,
        userAddress: order.walletAddress,
        agentPrivateKey: order.agentPrivateKey,
      });
    }

    if (protocol === 'GMX_V2') {
      const provider = getEthereumProvider();
      if (!provider || !order.walletAddress) {
        throw new Error('GMX v2 requiere MetaMask conectado en Arbitrum One (ChainId 42161) para firmar la orden on-chain.');
      }
      const chainHex = await provider.request({ method: 'eth_chainId' });
      if (parseInt(chainHex, 16) !== 42161) {
        throw new Error('Cambia MetaMask a Arbitrum One (ChainId 42161) para ejecutar en GMX v2.');
      }
      throw new Error(
        'Ejecución directa GMX v2 requiere ExchangeRouter abi calldata con keeper fee en ETH. Cambia el motor a HYPERLIQUID (0 Gas L1 + Agent Wallet) para disparo instantáneo real.'
      );
    }

    throw new Error(
      'dYdX v4 opera sobre Cosmos SDK (requiere firma Cosmos). Cambia el motor activo a HYPERLIQUID L1 para ejecución real directa.'
    );
  }
}
