export type ProtocolId = 'HYPERLIQUID' | 'GMX_V2' | 'DYDX';

export interface Web3WalletState {
  isConnected: boolean;
  address: string | null;
  chainId: number | null;
  chainName: string;
  ethBalance: string;
  arbUsdcBalance?: string; // Native Arbitrum ERC-20 USDC balance
  usdcBalance: string; // Hyperliquid L1 perp account equity / withdrawable margin currency
  isMetaMask: boolean;
  isAuthorized: boolean;
  isImported?: boolean;
  hyperliquidState?: {
    accountValue: number;
    totalRawUsd: number;
    withdrawable: number;
    totalMarginUsed: number;
    positions: any[];
    openOrders?: any[];
    recentFills?: any[];
    registeredAgents?: any[];
  } | null;
  agentWallet: {
    address: string;
    privateKey?: string;
    isAuthorized: boolean;
    onChainApproved?: boolean;
    spendingLimitUsdc: number;
    expiresInHours: number;
  } | null;
}

export interface ProtocolConfig {
  id: ProtocolId;
  name: string;
  chain: string;
  chainId: number;
  badge: string;
  color: string;
  description: string;
  features: string[];
  docUrl: string;
  endpoint: string;
  oracle: string;
  maxLeverage: number;
}

export const PROTOCOLS: Record<ProtocolId, ProtocolConfig> = {
  HYPERLIQUID: {
    id: 'HYPERLIQUID',
    name: 'Hyperliquid L1/L2',
    chain: 'Hyperliquid Mainnet L1',
    chainId: 42161,
    badge: 'HL-PERP',
    color: '#06b6d4',
    description: 'DEX de perpetuos on-chain en tiempo real con libro L2, firma EIP-712 de MetaMask y Agent Wallet autorizada.',
    features: ['L2 Orderbook real en vivo', 'Agent Wallets on-chain', '0 Gas fees en L1', 'Liquidación instantánea USDC'],
    docUrl: 'https://hyperliquid.gitbook.io/hyperliquid-docs/',
    endpoint: 'https://api.hyperliquid.xyz',
    oracle: 'Hyperliquid HyperBFT Oracles',
    maxLeverage: 50,
  },
  GMX_V2: {
    id: 'GMX_V2',
    name: 'GMX v2 (Arbitrum One)',
    chain: 'Arbitrum One',
    chainId: 42161,
    badge: 'GMX-ARB',
    color: '#3b82f6',
    description: 'Futuros descentralizados en Arbitrum One con pools de liquidez GM y oráculos Chainlink de baja latencia.',
    features: ['Chainlink Data Streams', 'Arbitrum L2 Rollup', 'GMX SDK v2', 'Pools GM aislados'],
    docUrl: 'https://docs.gmx.io/docs/sdk/overview/',
    endpoint: 'https://arbitrum-api.gmxinfra.io',
    oracle: 'Chainlink Data Feeds & Streams',
    maxLeverage: 50,
  },
  DYDX: {
    id: 'DYDX',
    name: 'dYdX Chain (v4)',
    chain: 'dYdX Cosmos Standalone Chain',
    chainId: 1001,
    badge: 'DYDX-V4',
    color: '#a855f7',
    description: 'Protocolo de perpetuos descentralizado sobre Cosmos SDK con libro de órdenes descentralizado y consenso CometBFT.',
    features: ['Orderbook descentralizado', 'Subcuentas de trading', 'Cross-margin nativo'],
    docUrl: 'https://docs.dydx.xyz/',
    endpoint: 'https://indexer.dydx.trade',
    oracle: 'dYdX CometBFT Oracles',
    maxLeverage: 20,
  },
};
