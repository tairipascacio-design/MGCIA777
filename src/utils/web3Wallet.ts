import { formatEther } from 'viem';
import { Web3WalletState } from '../types/protocols';
import { createAgentKeypair } from './hyperliquidExchange';
import { safeReadJson } from './safeFetch';

const AGENT_PK_STORAGE_KEY = 'ares_hl_agent_pk';
const AGENT_ADDR_STORAGE_KEY = 'ares_hl_agent_addr';

export function loadStoredAgentCredentials(): { address: string; privateKey: string } | null {
  if (typeof window === 'undefined') return null;
  try {
    const pk = localStorage.getItem(AGENT_PK_STORAGE_KEY);
    const addr = localStorage.getItem(AGENT_ADDR_STORAGE_KEY);
    if (pk && addr && addr.startsWith('0x')) {
      return { address: addr, privateKey: pk };
    }
  } catch {
    // Ignore storage restriction
  }
  return null;
}

export function saveStoredAgentCredentials(address: string, privateKey: string) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(AGENT_ADDR_STORAGE_KEY, address);
    localStorage.setItem(AGENT_PK_STORAGE_KEY, privateKey);
  } catch {
    // Ignore storage restriction
  }
}

export function clearStoredAgentCredentials() {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(AGENT_ADDR_STORAGE_KEY);
    localStorage.removeItem(AGENT_PK_STORAGE_KEY);
  } catch {
    // Ignore storage restriction
  }
}

const storedAgent = loadStoredAgentCredentials();

// Default initial wallet state (zero fake balances!)
export const DEFAULT_WALLET_STATE: Web3WalletState = {
  isConnected: false,
  address: null,
  chainId: 42161,
  chainName: 'Arbitrum One',
  ethBalance: '0.0000 ETH',
  arbUsdcBalance: '0.00 USDC',
  usdcBalance: '0.00 USDC',
  isMetaMask: false,
  isAuthorized: false,
  isImported: false,
  hyperliquidState: null,
  agentWallet: storedAgent
    ? {
        address: storedAgent.address,
        privateKey: storedAgent.privateKey,
        isAuthorized: true,
        spendingLimitUsdc: 25000,
        expiresInHours: 24,
      }
    : null,
};

// Chain ID to human name mapping
export const CHAIN_NAMES: Record<number, string> = {
  1: 'Ethereum Mainnet',
  42161: 'Arbitrum One',
  421614: 'Arbitrum Sepolia Testnet',
  998: 'Hyperliquid EVM Bridge',
  1001: 'dYdX Cosmos Subnet',
};

// Check if MetaMask or compatible EIP-1193 injected provider is available
export function getEthereumProvider(): any {
  if (typeof window !== 'undefined' && (window as any).ethereum) {
    return (window as any).ethereum;
  }
  return null;
}

// Connect MetaMask with real EIP-1193 provider and real Hyperliquid + Arbitrum USDC/ETH sync
export async function connectMetaMask(): Promise<Partial<Web3WalletState>> {
  const provider = getEthereumProvider();

  if (!provider) {
    throw new Error(
      'MetaMask no detectado en esta ventana. Usa la pestaña normal de Chrome/MetaMask o pega tu dirección 0x en IMPORTAR BILLETERA.'
    );
  }

  const accounts: string[] = await provider.request({
    method: 'eth_requestAccounts',
  });

  if (!accounts || accounts.length === 0) {
    throw new Error('No se seleccionó ninguna cuenta en MetaMask.');
  }

  const address = accounts[0];
  const chainIdHex = await provider.request({ method: 'eth_chainId' });
  const chainId = parseInt(chainIdHex, 16);

  // Get real ETH balance from active provider node
  let ethBalance = '0.0000 ETH';
  let arbUsdcBalance = '0.00 USDC';
  let hlData: any = null;
  let usdcFormatted = '0.00 USDC';

  try {
    const syncRes = await fetch('/api/wallet/sync-imported', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ address }),
    });
    if (syncRes.ok) {
      const syncJson = await safeReadJson(syncRes, 'Sync Hyperliquid');
      hlData = syncJson.hyperliquid;
      if (syncJson.ethBalance) ethBalance = syncJson.ethBalance;
      if (syncJson.arbUsdcBalance) arbUsdcBalance = syncJson.arbUsdcBalance;
      const withdrawable = Number(hlData?.withdrawable ?? hlData?.accountValue ?? 0);
      usdcFormatted = `${withdrawable.toLocaleString('en-US', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })} USDC`;
    }
  } catch (hlErr) {
    console.warn('Could not sync Hyperliquid clearinghouse for MetaMask:', hlErr);
  }

  // Fallback direct ETH balance from MetaMask RPC if needed
  if (ethBalance === '0.0000 ETH') {
    try {
      const balanceHex = await provider.request({
        method: 'eth_getBalance',
        params: [address, 'latest'],
      });
      ethBalance = `${Number(formatEther(BigInt(balanceHex))).toFixed(4)} ETH`;
    } catch {
      // keep 0.0000 ETH
    }
  }

  return {
    isConnected: true,
    address,
    chainId,
    chainName: CHAIN_NAMES[chainId] || `Red ChainId ${chainId}`,
    ethBalance,
    arbUsdcBalance,
    usdcBalance: usdcFormatted,
    isMetaMask: !!provider.isMetaMask,
    isAuthorized: true,
    isImported: true,
    hyperliquidState: hlData,
  };
}

// Switch Chain on MetaMask
export async function switchMetaMaskChain(targetChainId: number): Promise<boolean> {
  const provider = getEthereumProvider();
  if (!provider) return false;

  const hexChainId = `0x${targetChainId.toString(16)}`;

  try {
    await provider.request({
      method: 'wallet_switchEthereumChain',
      params: [{ chainId: hexChainId }],
    });
    return true;
  } catch (switchError: any) {
    if (switchError.code === 4902 && targetChainId === 42161) {
      try {
        await provider.request({
          method: 'wallet_addEthereumChain',
          params: [
            {
              chainId: '0xa4b1',
              chainName: 'Arbitrum One',
              rpcUrls: ['https://arb1.arbitrum.io/rpc'],
              nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
              blockExplorerUrls: ['https://arbiscan.io'],
            },
          ],
        });
        return true;
      } catch (addError) {
        console.error('Failed to add Arbitrum One chain:', addError);
        return false;
      }
    }
    return false;
  }
}

// Generate REAL secp256k1 Agent Wallet keypair for Hyperliquid L1 API Delegation
export function generateAgentWallet(spendingLimitUsdc: number = 25000, expiresInHours: number = 24) {
  const { address, privateKey } = createAgentKeypair();
  saveStoredAgentCredentials(address, privateKey);

  return {
    address,
    privateKey,
    isAuthorized: true,
    onChainApproved: false,
    spendingLimitUsdc,
    expiresInHours,
  };
}
