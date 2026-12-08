import React from 'react';
import {
  ShieldAlert,
  Volume2,
  VolumeX,
  Radio,
  BookOpen,
  Flame,
  ChevronDown,
  Cpu,
  Bell,
  Crosshair,
  Eye,
  Mic,
  MicOff,
  Coins,
  Layers,
  Speech,
  LogOut,
  User as UserIcon,
} from 'lucide-react';
import { Web3WalletState, ProtocolId, PROTOCOLS } from '../types/protocols';
import { tacticalAudio } from '../utils/audio';
import { TacticalNotificationService } from '../utils/browserNotifications';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderHUDProps {
  walletState: Web3WalletState;
  onOpenVault: () => void;
  selectedProtocol: ProtocolId;
  onSelectProtocol: (protocol: ProtocolId) => void;
  soundEnabled: boolean;
  onToggleSound: () => void;
  voiceNarratorEnabled: boolean;
  onToggleVoiceNarrator: () => void;
  voiceListening: boolean;
  voiceSupported: boolean;
  onToggleVoiceMic: () => void;
  backgroundModeEnabled: boolean;
  onToggleBackgroundMode: () => void;
  onOpenSkills: () => void;
  onOpenRadar: () => void;
  onOpenComms: () => void;
  scanlinesEnabled: boolean;
  onToggleScanlines: () => void;
  defconLevel: number;
  oracleVerdict?: string;
  onOpenOracle?: () => void;
  wsConnected?: boolean;
  cloudWsConnected?: boolean;
  cloudArmed?: boolean;
  activeTransportRoute?: string;
  authUser?: {
    uid: string;
    email: string | null;
    displayName: string | null;
    photoURL: string | null;
  } | null;
  onSignOut?: () => void;
}

export const HeaderHUD: React.FC<HeaderHUDProps> = ({
  walletState,
  onOpenVault,
  selectedProtocol,
  onSelectProtocol,
  soundEnabled,
  onToggleSound,
  voiceNarratorEnabled,
  onToggleVoiceNarrator,
  voiceListening,
  voiceSupported,
  onToggleVoiceMic,
  backgroundModeEnabled,
  onToggleBackgroundMode,
  onOpenSkills,
  onOpenRadar,
  onOpenComms,
  scanlinesEnabled,
  onToggleScanlines,
  defconLevel,
  oracleVerdict = 'ESPERAR',
  onOpenOracle,
  wsConnected = false,
  cloudWsConnected = false,
  cloudArmed = false,
  activeTransportRoute = 'WS_PERSISTENT',
  authUser,
  onSignOut,
}) => {
  const currentProto = PROTOCOLS[selectedProtocol] || PROTOCOLS.HYPERLIQUID;
  const anyWsLive = wsConnected || cloudWsConnected;

  return (
    <header className="border-b border-cyan-900/40 bg-[#070d14]/95 backdrop-blur-md sticky top-0 z-40 px-2 sm:px-3 py-1.5 w-full overflow-x-hidden">
      <div className="max-w-[1920px] mx-auto flex flex-wrap items-center justify-between gap-2">
        {/* Brand & Tactical Callsign */}
        <div className="flex items-center gap-2 min-w-0">
          <div className="relative flex items-center justify-center w-8 h-8 sm:w-9 sm:h-9 rounded bg-cyan-950/60 border border-cyan-500/50 shadow-[0_0_10px_rgba(6,182,212,0.3)] shrink-0">
            <Crosshair className="w-5 h-5 text-cyan-400 animate-spin" style={{ animationDuration: '14s' }} />
          </div>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="font-warfare tracking-widest text-base sm:text-lg font-bold text-white uppercase">
                ARES-X
              </span>
              <span className="text-[9px] font-mono-military uppercase px-1.5 py-0.5 rounded bg-emerald-950/80 border border-emerald-500/50 text-emerald-300 font-semibold">
                LIVE WEB3
              </span>
              <span className="hidden md:inline text-[9px] font-mono-military uppercase px-1.5 py-0.5 rounded bg-cyan-950/80 border border-cyan-500/40 text-cyan-400">
                {currentProto.badge}
              </span>
            </div>
            <p className="text-[10px] text-slate-400 font-mono-military flex items-center gap-1.5 truncate">
              <span className="text-emerald-400 font-bold">MAINNET</span>
              <span className="text-slate-600">|</span>
              <span
                className={`font-bold ${anyWsLive ? 'text-cyan-300' : 'text-amber-400'}`}
                title={`Ruta activa: ${activeTransportRoute}`}
              >
                {anyWsLive ? 'WS 24/7' : 'FAILOVER'}
                {cloudArmed ? ' · CLOUD ON' : ''}
              </span>
              <span className="text-slate-600">|</span>
              <span>
                ARB ETH: <strong className="text-amber-300">{walletState.ethBalance}</strong>
              </span>
            </p>
          </div>
        </div>

        {/* Protocol Selector & DEFCON Status (Desktop) */}
        <div className="hidden xl:flex items-center gap-2">
          <div className="flex items-center gap-1.5 bg-black/70 border border-cyan-800/60 px-2 py-1 rounded">
            <Cpu className="w-3.5 h-3.5 text-cyan-400" />
            <span className="text-[10px] text-slate-400">MOTOR:</span>
            <select
              value={selectedProtocol}
              onChange={(e) => {
                tacticalAudio.playCoinSelect();
                onSelectProtocol(e.target.value as ProtocolId);
              }}
              className="bg-transparent text-white font-bold text-xs font-mono-military focus:outline-none cursor-pointer"
            >
              <option value="HYPERLIQUID" className="bg-[#070d14] text-cyan-300">⚡ Hyperliquid L1</option>
              <option value="GMX_V2" className="bg-[#070d14] text-blue-400">🛡️ GMX v2 Arbitrum</option>
              <option value="DYDX" className="bg-[#070d14] text-purple-400">⚔️ dYdX v4</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5 border border-cyan-900/50 bg-black/40 px-2.5 py-1 rounded">
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400 animate-tactical-pulse" />
            <span className="text-[10px] font-mono-military text-slate-300">DEFCON</span>
            <span className="text-[11px] font-bold font-mono-military px-1.5 py-0.2 rounded bg-amber-500/20 border border-amber-500 text-amber-300">
              {defconLevel}
            </span>
          </div>
        </div>

        {/* Action Controls & Navigation Hub */}
        <div className="flex items-center gap-1.5 flex-wrap max-w-full">
          {/* Google Chrome / PWA Download Button */}
          <PWAInstallButton />

          {/* Background Mode Keep-Alive Toggle */}
          <button
            type="button"
            onClick={onToggleBackgroundMode}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-mono-military font-bold transition-all cursor-pointer ${
              backgroundModeEnabled
                ? 'bg-emerald-950/80 border-emerald-500/70 text-emerald-300 shadow-[0_0_8px_rgba(16,185,129,0.25)]'
                : 'bg-black/60 border-slate-700 text-slate-400 hover:text-white'
            }`}
            title={
              backgroundModeEnabled
                ? 'Modo Segundo Plano ACTIVO (sigue operando al cambiar de app)'
                : 'Activar modo segundo plano'
            }
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">2º PLANO</span>
          </button>

          {/* Voice Command Mic Button */}
          <button
            type="button"
            onClick={onToggleVoiceMic}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-mono-military font-bold transition-all cursor-pointer ${
              voiceListening
                ? 'bg-rose-600 border-rose-300 text-white shadow-[0_0_14px_rgba(244,63,94,0.65)] animate-pulse'
                : voiceSupported
                ? 'bg-cyan-950/80 hover:bg-cyan-900 border-cyan-500/50 text-cyan-300'
                : 'bg-black/50 border-slate-800 text-slate-500'
            }`}
            title={
              voiceListening
                ? 'Escuchando comandos de voz (clic para detener)'
                : 'Hablar a la app por comando de voz'
            }
          >
            {voiceListening ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{voiceListening ? 'ESCUCHANDO' : 'VOZ'}</span>
          </button>

          <button
            onClick={() => {
              tacticalAudio.playTabSwitch();
              if (onOpenOracle) onOpenOracle();
            }}
            className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-mono-military font-bold transition-all cursor-pointer ${
              oracleVerdict === 'BLOQUEADO'
                ? 'bg-rose-950 border-rose-500 text-rose-300 animate-pulse'
                : oracleVerdict === 'LONG'
                ? 'bg-emerald-950 border-emerald-500 text-emerald-300'
                : oracleVerdict === 'SHORT'
                ? 'bg-rose-950 border-rose-500 text-rose-300'
                : 'bg-black/60 border-cyan-800/80 text-cyan-300 hover:border-cyan-500'
            }`}
            title="Oráculo cuantitativo de BTC (Hyperliquid)"
          >
            <span>🔮</span>
            <span className="hidden sm:inline">ORÁCULO:</span>
            <span>{oracleVerdict}</span>
          </button>

          <button
            onClick={() => {
              tacticalAudio.playTabSwitch();
              onOpenSkills();
            }}
            className="flex items-center gap-1 px-2 py-1 rounded bg-cyan-950/70 hover:bg-cyan-900 border border-cyan-500/40 text-cyan-300 text-[11px] font-mono-military transition-all cursor-pointer"
            title="Base de Datos Táctica"
          >
            <BookOpen className="w-3.5 h-3.5 text-cyan-400" />
            <span className="hidden 2xl:inline">BASE TÁCTICA</span>
          </button>

          <button
            onClick={() => {
              tacticalAudio.playRadarPing();
              onOpenRadar();
            }}
            className="flex items-center gap-1 px-2 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white text-[11px] font-mono-military transition-all cursor-pointer"
            title="Radar de Liquidaciones"
          >
            <Flame className="w-3.5 h-3.5 text-red-400" />
            <span className="hidden 2xl:inline">RADAR</span>
          </button>

          <button
            onClick={() => {
              tacticalAudio.playRadioBeep();
              onOpenComms();
            }}
            className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-950/60 hover:bg-emerald-900/80 border border-emerald-500/50 text-emerald-300 text-[11px] font-mono-military transition-all cursor-pointer"
            title="Radio IA Táctica"
          >
            <Radio className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />
            <span className="hidden sm:inline">RADIO IA</span>
          </button>

          {/* SINGLE GLOBAL WALLET & AGENT L1 CONNECTION BUTTON */}
          <button
            type="button"
            onClick={() => {
              tacticalAudio.playTabSwitch();
              onOpenVault();
            }}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded border transition-all cursor-pointer ${
              walletState.isConnected
                ? walletState.agentWallet?.privateKey
                  ? 'bg-[#091522] border-emerald-500/70 hover:border-emerald-400'
                  : 'bg-[#091522] border-amber-500/70 hover:border-amber-400'
                : 'bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-500 hover:to-amber-600 text-black border-amber-400 font-bold'
            }`}
            title="Único punto de conexión para Wallet 0x y autorización de Agent L1 en Hyperliquid"
          >
            <span className="text-xs sm:text-sm">🦊</span>
            <div className="text-left font-mono-military">
              {walletState.isConnected ? (
                <>
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-white">
                      {walletState.address?.slice(0, 6)}...{walletState.address?.slice(-4)}
                    </span>
                    <span
                      className={`text-[9px] px-1 rounded font-bold ${
                        walletState.agentWallet?.privateKey
                          ? 'bg-emerald-950 text-emerald-300 border border-emerald-500/50'
                          : 'bg-amber-950 text-amber-300 border border-amber-500/50'
                      }`}
                    >
                      {walletState.agentWallet?.privateKey ? 'AGENT L1 OK' : 'AGENT PENDIENTE'}
                    </span>
                  </div>
                  <span className="text-[9px] text-cyan-300 block leading-none">
                    ${walletState.usdcBalance}
                  </span>
                </>
              ) : (
                <span className="text-[11px] font-warfare font-bold uppercase text-black whitespace-nowrap">
                  WALLET / AGENT L1
                </span>
              )}
            </div>
            <ChevronDown className="w-3 h-3 opacity-60" />
          </button>

          {/* Compact Utility Icons */}
          <div className="flex items-center gap-1 border-l border-slate-800 pl-1.5">
            <button
              type="button"
              onClick={() => {
                tacticalAudio.unlockAudio();
                tacticalAudio.playCashRegister();
                tacticalAudio.speakTacticalVoice('¡Cachín! Sonido de ganancia positiva activado.', {
                  priority: 'high',
                });
              }}
              className="p-1 rounded border bg-amber-950/70 border-amber-500/60 text-amber-300 hover:bg-amber-900/80 transition-colors cursor-pointer"
              title="Probar sonido de dinero cayendo (¡Cachín! Banco Azteca)"
            >
              <Coins className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onToggleVoiceNarrator}
              className={`p-1 rounded border transition-colors cursor-pointer ${
                voiceNarratorEnabled
                  ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-300'
                  : 'bg-black/40 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
              title={
                voiceNarratorEnabled
                  ? 'Narrador de voz activo (escucha todo lo que pasa en la app)'
                  : 'Narrador de voz pausado'
              }
            >
              <Speech className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={async () => {
                tacticalAudio.playClick();
                const granted = await TacticalNotificationService.requestPermission();
                if (granted) {
                  TacticalNotificationService.notify(
                    '⚡ ARES-X: ALERTAS ACTIVAS',
                    'Notificaciones en segundo plano habilitadas.'
                  );
                  tacticalAudio.playVictory();
                }
              }}
              className={`p-1 rounded border transition-colors cursor-pointer ${
                TacticalNotificationService.getPermission() === 'granted'
                  ? 'bg-emerald-950/80 border-emerald-500/60 text-emerald-400'
                  : 'bg-black/40 border-slate-800 text-slate-500 hover:text-amber-400'
              }`}
              title="Notificaciones de navegador en segundo plano"
            >
              <Bell className="w-3.5 h-3.5" />
            </button>

            <button
              onClick={() => {
                onToggleSound();
                tacticalAudio.playClick();
              }}
              className={`p-1 rounded border transition-colors cursor-pointer ${
                soundEnabled
                  ? 'bg-cyan-950/80 border-cyan-500/60 text-cyan-400'
                  : 'bg-black/40 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
              title={soundEnabled ? 'Audio maquinitas activado' : 'Audio silenciado'}
            >
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>

            <button
              onClick={() => {
                tacticalAudio.playClick();
                onToggleScanlines();
              }}
              className={`p-1 rounded border transition-colors cursor-pointer hidden sm:inline-flex ${
                scanlinesEnabled
                  ? 'bg-cyan-950/80 border-cyan-500/60 text-cyan-400'
                  : 'bg-black/40 border-slate-800 text-slate-500 hover:text-slate-300'
              }`}
              title="Scanlines HUD"
            >
              <Eye className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Authenticated Google User & Discrete Sign Out */}
          {authUser && onSignOut && (
            <div className="flex items-center gap-1.5 border-l border-slate-800 pl-1.5 ml-0.5">
              <div
                className="flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/50 border border-slate-800 max-w-[170px]"
                title={authUser.email || authUser.displayName || authUser.uid}
              >
                {authUser.photoURL ? (
                  <img
                    src={authUser.photoURL}
                    alt={authUser.displayName || 'Usuario'}
                    className="w-5 h-5 rounded-full border border-cyan-500/50 object-cover shrink-0"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <div className="w-5 h-5 rounded-full bg-cyan-950 border border-cyan-500/40 flex items-center justify-center shrink-0">
                    <UserIcon className="w-3 h-3 text-cyan-300" />
                  </div>
                )}
                <span className="hidden md:inline text-[10px] font-mono-military text-slate-300 truncate">
                  {authUser.email || authUser.displayName || 'Operador'}
                </span>
              </div>

              <button
                type="button"
                onClick={() => {
                  tacticalAudio.playClick();
                  onSignOut();
                }}
                className="flex items-center gap-1 px-2 py-1 rounded bg-black/60 hover:bg-rose-950/80 border border-slate-700 hover:border-rose-500/60 text-slate-300 hover:text-rose-200 text-[10px] font-mono-military transition-colors cursor-pointer whitespace-nowrap"
                title="Cerrar sesión y limpiar RAM / Agent L1"
              >
                <LogOut className="w-3 h-3" />
                <span className="hidden sm:inline">Cerrar sesión</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
};

