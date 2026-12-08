import type { User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import { ARES_RISK_CONFIG } from '../config/aresRiskConfig';
import type { ProtocolId } from '../types/protocols';
import type {
  AdaptiveLearningProfile,
  BotSessionStats,
  SweepHunterDecision,
  SweepHunterTradeLog,
} from '../types/sweepHunter';

export interface AresXPersistedState {
  uid: string;
  walletAddress: string | null;
  selectedProtocol: ProtocolId;
  config: {
    signalTtlMs: number;
    isAiAutonomyEnabled: boolean;
    geminiVetoEnabled: boolean;
    maxLeverage: number;
    marginMode: 'ISOLATED' | 'CROSS';
  };
  preferences: {
    selectedSymbol: string;
    timeframe: '1m' | '5m' | '15m' | '1h' | '4h';
    soundEnabled: boolean;
    scanlinesEnabled: boolean;
    voiceNarratorEnabled: boolean;
    backgroundModeEnabled: boolean;
  };
  strategies: {
    activeSkillIds: string[];
    activeStrategyMode: string;
  };
  decisionHistory: SweepHunterDecision[];
  tradeHistory: SweepHunterTradeLog[];
  learningProfile: AdaptiveLearningProfile;
  sessionStats: BotSessionStats;
  closedCount: number;
  totalRealizedPnl: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

const LEGACY_SHARED_KEYS = [
  'ares_imported_address',
  'ares_hl_agent_pk',
  'ares_hl_agent_addr',
  'ares_voice_narrator',
  'ares_ai_autonomy_enabled',
  'ares_gemini_veto_enabled',
  'ares_background_mode',
];

export function purgeLegacySharedStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const k of LEGACY_SHARED_KEYS) {
      window.localStorage?.removeItem(k);
      window.sessionStorage?.removeItem(k);
    }
  } catch {
    // Ignore storage restrictions
  }
}

export function userScopedKey(uid: string, key: string): string {
  return `aresx_${uid}_${key}`;
}

export function getUserScopedItem(uid: string | null | undefined, key: string): string | null {
  if (!uid || typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(userScopedKey(uid, key));
  } catch {
    return null;
  }
}

export function setUserScopedItem(uid: string | null | undefined, key: string, value: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(userScopedKey(uid, key), value);
  } catch {
    // Ignore storage restrictions
  }
}

export function removeUserScopedItem(uid: string | null | undefined, key: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(userScopedKey(uid, key));
  } catch {
    // Ignore storage restrictions
  }
}

function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

function sanitizePublicWalletAddress(address: string | null | undefined): string | null {
  if (!address || typeof address !== 'string') return null;
  const trimmed = address.trim();
  return /^0x[0-9a-fA-F]{40}$/.test(trimmed) ? trimmed : null;
}

export async function ensureUserProfileDoc(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        email: (user.email || 'user@aresx.app').slice(0, 254),
        displayName: user.displayName ? user.displayName.slice(0, 120) : null,
        photoURL: user.photoURL ? user.photoURL.slice(0, 512) : null,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email: (user.email || 'user@aresx.app').slice(0, 254),
        displayName: user.displayName ? user.displayName.slice(0, 120) : null,
        photoURL: user.photoURL ? user.photoURL.slice(0, 512) : null,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function loadUserAresXState(uid: string): Promise<AresXPersistedState | null> {
  const path = `users/${uid}/aresx_state/main`;
  try {
    const ref = doc(db, 'users', uid, 'aresx_state', 'main');
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    return snap.data() as AresXPersistedState;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveUserAresXState(
  uid: string,
  state: Omit<AresXPersistedState, 'uid' | 'createdAt' | 'updatedAt'>,
  hasExistingDoc: boolean
): Promise<boolean> {
  const path = `users/${uid}/aresx_state/main`;
  const ref = doc(db, 'users', uid, 'aresx_state', 'main');

  // Strict sanitization: NEVER store private keys or Agent L1 credentials in Firestore
  const safeProtocol: ProtocolId =
    state.selectedProtocol === 'GMX_V2' || state.selectedProtocol === 'DYDX'
      ? state.selectedProtocol
      : 'HYPERLIQUID';

  const safePayload = stripUndefinedDeep({
    walletAddress: sanitizePublicWalletAddress(state.walletAddress),
    selectedProtocol: safeProtocol,
    config: {
      signalTtlMs: Math.min(60000, Math.max(5000, Number(state.config.signalTtlMs || ARES_RISK_CONFIG.signalTtlDefaultMs))),
      isAiAutonomyEnabled: Boolean(state.config.isAiAutonomyEnabled),
      geminiVetoEnabled: Boolean(state.config.geminiVetoEnabled),
      maxLeverage: Math.min(50, Math.max(1, Number(state.config.maxLeverage || ARES_RISK_CONFIG.maxLeverage))),
      marginMode: state.config.marginMode === 'CROSS' ? 'CROSS' : 'ISOLATED',
    },
    preferences: {
      selectedSymbol: String(state.preferences.selectedSymbol || 'BTC-PERP').slice(0, 32),
      timeframe: (['1m', '5m', '15m', '1h', '4h'].includes(state.preferences.timeframe)
        ? state.preferences.timeframe
        : '15m') as '1m' | '5m' | '15m' | '1h' | '4h',
      soundEnabled: Boolean(state.preferences.soundEnabled),
      scanlinesEnabled: Boolean(state.preferences.scanlinesEnabled),
      voiceNarratorEnabled: Boolean(state.preferences.voiceNarratorEnabled),
      backgroundModeEnabled: Boolean(state.preferences.backgroundModeEnabled),
    },
    strategies: {
      activeSkillIds: Array.isArray(state.strategies.activeSkillIds)
        ? state.strategies.activeSkillIds.map((id) => String(id).slice(0, 64)).slice(0, 100)
        : [],
      activeStrategyMode: String(state.strategies.activeStrategyMode || 'CEREBRO_UNICO_5_MOTORES').slice(0, 80),
    },
    decisionHistory: Array.isArray(state.decisionHistory) ? state.decisionHistory.slice(0, 50) : [],
    tradeHistory: Array.isArray(state.tradeHistory) ? state.tradeHistory.slice(0, 100) : [],
    learningProfile: {
      ...state.learningProfile,
      strategyStats: (state.learningProfile.strategyStats || []).slice(0, 25),
      symbolSideStats: (state.learningProfile.symbolSideStats || []).slice(0, 25),
      penalizedPatterns: (state.learningProfile.penalizedPatterns || []).slice(0, 25),
      reinforcedPatterns: (state.learningProfile.reinforcedPatterns || []).slice(0, 25),
      learnedInsights: (state.learningProfile.learnedInsights || []).slice(0, 10),
    },
    sessionStats: {
      engineStartedAt: Number(state.sessionStats.engineStartedAt || Date.now()),
      sessionStartedAt: Number(state.sessionStats.sessionStartedAt || Date.now()),
      closedTradesCount: Number(state.sessionStats.closedTradesCount || 0),
      openTradesCount: Number(state.sessionStats.openTradesCount || 0),
      wins: Number(state.sessionStats.wins || 0),
      losses: Number(state.sessionStats.losses || 0),
      winRatePct: Number(state.sessionStats.winRatePct || 0),
      netPnlUsd: Number(state.sessionStats.netPnlUsd || 0),
      profitFactor: Number(state.sessionStats.profitFactor || 1),
      botCloidsCount: Number(state.sessionStats.botCloidsCount || 0),
    },
    closedCount: Math.max(0, Number(state.closedCount || 0)),
    totalRealizedPnl: Number(state.totalRealizedPnl || 0),
  });

  try {
    if (!hasExistingDoc) {
      const existing = await getDoc(ref);
      if (!existing.exists()) {
        await setDoc(ref, {
          uid,
          ...safePayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return true;
      }
    }
    await updateDoc(ref, {
      ...safePayload,
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}
