import { useState, useEffect, useRef, useCallback } from 'react';
import { tacticalAudio } from '../utils/audio';
import { safeReadJson } from '../utils/safeFetch';
import { CryptoAsset, Position, OrderSide } from '../types/trading';
import { BtcOracleData } from '../services/btcOracleEngine';

interface UseVoiceCommanderProps {
  activeAsset: CryptoAsset;
  assets: CryptoAsset[];
  oracleData: BtcOracleData;
  positions: Position[];
  usdcBalance: string;
  isAiAutonomyEnabled: boolean;
  backgroundModeEnabled: boolean;
  selectedProtocol: string;
  onToggleAutonomy: () => void;
  onToggleBackgroundMode: (force?: boolean) => void;
  onSelectSymbol: (symbol: string) => void;
  onSwitchWorkspaceTab: (tab: 'CHART' | 'ORACLE' | 'SWEEPS') => void;
  onOpenModal: (modal: 'VAULT' | 'SKILLS' | 'RADAR' | 'COMMS') => void;
  onToggleNarrator: (force?: boolean) => void;
  onPreparePreset: (side: OrderSide) => void;
}

function normalizeSpeech(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function useVoiceCommander({
  activeAsset,
  assets,
  oracleData,
  positions,
  usdcBalance,
  isAiAutonomyEnabled,
  backgroundModeEnabled,
  selectedProtocol,
  onToggleAutonomy,
  onToggleBackgroundMode,
  onSelectSymbol,
  onSwitchWorkspaceTab,
  onOpenModal,
  onToggleNarrator,
  onPreparePreset,
}: UseVoiceCommanderProps) {
  const [isListening, setIsListening] = useState<boolean>(false);
  const [continuousMode, setContinuousMode] = useState<boolean>(true);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [lastTranscript, setLastTranscript] = useState<string>('');
  const [lastReply, setLastReply] = useState<string>('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const isSupported =
    typeof window !== 'undefined' &&
    Boolean((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition);

  const recognitionRef = useRef<any>(null);
  const shouldKeepListeningRef = useRef<boolean>(false);
  const continuousModeRef = useRef<boolean>(continuousMode);
  continuousModeRef.current = continuousMode;
  const isSpeakingRef = useRef<boolean>(false);

  // Latest state refs so recognition callbacks never go stale
  const propsRef = useRef({
    activeAsset,
    assets,
    oracleData,
    positions,
    usdcBalance,
    isAiAutonomyEnabled,
    backgroundModeEnabled,
    selectedProtocol,
    onToggleAutonomy,
    onToggleBackgroundMode,
    onSelectSymbol,
    onSwitchWorkspaceTab,
    onOpenModal,
    onToggleNarrator,
    onPreparePreset,
  });
  propsRef.current = {
    activeAsset,
    assets,
    oracleData,
    positions,
    usdcBalance,
    isAiAutonomyEnabled,
    backgroundModeEnabled,
    selectedProtocol,
    onToggleAutonomy,
    onToggleBackgroundMode,
    onSelectSymbol,
    onSwitchWorkspaceTab,
    onOpenModal,
    onToggleNarrator,
    onPreparePreset,
  };

  useEffect(() => {
    tacticalAudio.isSpeakingCallback = (speaking: boolean) => {
      isSpeakingRef.current = speaking;
    };
    return () => {
      tacticalAudio.isSpeakingCallback = null;
    };
  }, []);

  const speakResponse = useCallback((reply: string, sfx?: () => void) => {
    setLastReply(reply);
    sfx?.();
    tacticalAudio.speakTacticalVoice(reply, { priority: 'high', force: true });
  }, []);

  const processVoiceCommand = useCallback(
    async (rawText: string) => {
      const cleaned = rawText.trim();
      if (!cleaned || cleaned.length < 2) return;
      setLastTranscript(cleaned);
      setVoiceError(null);

      const cmd = normalizeSpeech(cleaned);
      const p = propsRef.current;

      // 1. Test Banco Azteca Cha-Ching sound
      if (
        cmd.includes('cachin') ||
        cmd.includes('ka ching') ||
        cmd.includes('dinero cayendo') ||
        cmd.includes('banco azteca') ||
        cmd.includes('sonido de dinero')
      ) {
        speakResponse('¡Cachín! Así suena cada trade positivo en ARES-X.', () =>
          tacticalAudio.playCashRegister()
        );
        return;
      }

      // 2. Mute / Unmute voice narrator
      if (
        cmd.includes('silencio') ||
        cmd.includes('callate') ||
        cmd.includes('callar') ||
        cmd.includes('apagar voz') ||
        cmd.includes('mutear')
      ) {
        tacticalAudio.stopSpeaking();
        p.onToggleNarrator(false);
        setLastReply('Narrador silenciado.');
        return;
      }
      if (cmd.includes('activar voz') || cmd.includes('activar narrador') || cmd.includes('hablame')) {
        p.onToggleNarrator(true);
        speakResponse('Narrador de voz activado. Te informaré todo lo que ocurra en la terminal.', () =>
          tacticalAudio.playToggle(true)
        );
        return;
      }

      // 3. Autonomy ON / OFF
      if (
        (cmd.includes('activar') || cmd.includes('prender') || cmd.includes('iniciar') || cmd.includes('encender')) &&
        (cmd.includes('autonomia') || cmd.includes('bot') || cmd.includes('piloto'))
      ) {
        if (!p.isAiAutonomyEnabled) {
          p.onToggleAutonomy();
          setLastReply('Autonomía IA activada.');
        } else {
          speakResponse('La autonomía de la IA ya está activa y vigilando barridas.', () =>
            tacticalAudio.playClick()
          );
        }
        return;
      }
      if (
        (cmd.includes('desactivar') || cmd.includes('apagar') || cmd.includes('pausar') || cmd.includes('detener')) &&
        (cmd.includes('autonomia') || cmd.includes('bot') || cmd.includes('piloto'))
      ) {
        if (p.isAiAutonomyEnabled) {
          p.onToggleAutonomy();
          setLastReply('Autonomía IA pausada.');
        } else {
          speakResponse('La autonomía ya se encuentra detenida.', () => tacticalAudio.playClick());
        }
        return;
      }

      // 4. Background Mode ON / OFF
      if (cmd.includes('segundo plano') || cmd.includes('otra aplicacion')) {
        const turnOff = cmd.includes('desactivar') || cmd.includes('apagar') || cmd.includes('quitar');
        p.onToggleBackgroundMode(!turnOff);
        setLastReply(turnOff ? 'Segundo plano desactivado.' : 'Segundo plano activado.');
        return;
      }

      // 5. Switch Coins
      const coinMap: Array<{ keywords: string[]; symbol: string; label: string }> = [
        { keywords: ['bitcoin', 'btc'], symbol: 'BTC-PERP', label: 'Bitcoin' },
        { keywords: ['zcash', 'zec', 'zeta'], symbol: 'ZEC-PERP', label: 'Zcash' },
        { keywords: ['ethereum', 'eth', 'eter'], symbol: 'ETH-PERP', label: 'Ethereum' },
        { keywords: ['solana', 'sol'], symbol: 'SOL-PERP', label: 'Solana' },
        { keywords: ['hyperliquid', 'hype', 'haip'], symbol: 'HYPE-PERP', label: 'Hyperliquid' },
      ];
      const matchedCoin = coinMap.find(
        (c) =>
          (cmd.includes('cambiar') ||
            cmd.includes('abrir') ||
            cmd.includes('ver') ||
            cmd.includes('pon') ||
            cmd.includes('seleccionar') ||
            cmd.includes('precio')) &&
          c.keywords.some((k) => cmd.includes(k))
      );
      if (matchedCoin) {
        p.onSelectSymbol(matchedCoin.symbol);
        const target = p.assets.find((a) => a.symbol === matchedCoin.symbol);
        const px = target?.currentPrice ? target.currentPrice.toFixed(2) : 'sincronizando';
        speakResponse(
          `Cambiando radar a ${matchedCoin.label}. Precio actual ${px} dólares.`,
          () => tacticalAudio.playCoinSelect()
        );
        return;
      }

      // 6. Workspace Tabs & Modals
      if (cmd.includes('oraculo')) {
        p.onSwitchWorkspaceTab('ORACLE');
        speakResponse(
          `Abriendo Oráculo BTC. Veredicto actual: ${p.oracleData.verdict.type}. Tendencia 1 hora en ${p.oracleData.trend1h.variationPct} por ciento.`,
          () => tacticalAudio.playTabSwitch()
        );
        return;
      }
      if (cmd.includes('barrida') || cmd.includes('sweep') || cmd.includes('cazador')) {
        p.onSwitchWorkspaceTab('SWEEPS');
        speakResponse('Abriendo módulo Sweep Hunter y cerebro unificado.', () =>
          tacticalAudio.playTabSwitch()
        );
        return;
      }
      if (cmd.includes('grafico') || cmd.includes('velas')) {
        p.onSwitchWorkspaceTab('CHART');
        speakResponse(`Mostrando gráfico en vivo de ${p.activeAsset.symbol}.`, () =>
          tacticalAudio.playTabSwitch()
        );
        return;
      }
      if (cmd.includes('boveda') || cmd.includes('wallet') || cmd.includes('billetera') || cmd.includes('metamask')) {
        p.onOpenModal('VAULT');
        speakResponse('Abriendo Bóveda Web3 y configuración de billetera.', () =>
          tacticalAudio.playTabSwitch()
        );
        return;
      }
      if (cmd.includes('radar') || cmd.includes('liquidacion')) {
        p.onOpenModal('RADAR');
        speakResponse('Abriendo radar de liquidaciones.', () => tacticalAudio.playRadarPing());
        return;
      }
      if (cmd.includes('radio') || cmd.includes('chat')) {
        p.onOpenModal('COMMS');
        speakResponse('Abriendo canal de radio táctico.', () => tacticalAudio.playRadioBeep());
        return;
      }

      // 7. Live Balance / Positions / Status queries
      if (
        cmd.includes('balance') ||
        cmd.includes('saldo') ||
        cmd.includes('dinero') ||
        cmd.includes('posiciones') ||
        cmd.includes('resumen') ||
        cmd.includes('reporte') ||
        cmd.includes('como voy') ||
        cmd.includes('estado')
      ) {
        const totalPnl = p.positions.reduce((acc, pos) => acc + pos.pnl, 0);
        const posText =
          p.positions.length > 0
            ? `Tienes ${p.positions.length} posiciones abiertas con PnL flotante de ${totalPnl >= 0 ? 'más' : 'menos'} ${Math.abs(totalPnl).toFixed(2)} dólares.`
            : 'No tienes posiciones abiertas en este momento.';
        speakResponse(
          `Reporte táctico: tu balance disponible es ${p.usdcBalance}. ${p.activeAsset.symbol} cotiza en ${p.activeAsset.currentPrice.toFixed(2)} dólares. Oráculo en ${p.oracleData.verdict.type}. ${posText}`,
          () => tacticalAudio.playRadarPing()
        );
        return;
      }

      // 8. Prepare Long / Short order preset via voice
      if (cmd.includes('preparar long') || cmd.includes('abrir long') || cmd.includes('comprar')) {
        p.onPreparePreset('LONG');
        speakResponse(
          `Coordenadas LONG cargadas en ${p.activeAsset.symbol}. Verifica el margen y presiona ejecutar para firmar on-chain.`,
          () => tacticalAudio.playCoinSelect()
        );
        return;
      }
      if (cmd.includes('preparar short') || cmd.includes('abrir short') || cmd.includes('vender')) {
        p.onPreparePreset('SHORT');
        speakResponse(
          `Coordenadas SHORT cargadas en ${p.activeAsset.symbol}. Verifica el margen y presiona ejecutar para firmar on-chain.`,
          () => tacticalAudio.playCoinSelect()
        );
        return;
      }

      // 9. Fallback: natural-language question to ARES-X AI Commander
      setIsProcessing(true);
      try {
        tacticalAudio.playRadioBeep();
        const res = await fetch('/api/ai/chat-tactical', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: cleaned,
            protocol: p.selectedProtocol,
            marketContext: {
              symbol: p.activeAsset.symbol,
              price: p.activeAsset.currentPrice,
              change24h: p.activeAsset.change24h,
              oracleVerdict: p.oracleData.verdict.type,
              btc1hVariation: p.oracleData.trend1h.variationPct,
            },
            positions: p.positions,
          }),
        });
        const data = await safeReadJson(res, 'Comando Voz IA');
        if (!res.ok || data?.error) {
          speakResponse(
            data?.error || 'Comando no reconocido localmente. Di resumen, oráculo, autonomía o cambia de moneda.',
            () => tacticalAudio.playKlaxon()
          );
          return;
        }
        const replyText = String(data.reply || 'Orden recibida.').replace(/[*#`_]/g, '');
        speakResponse(replyText, () => tacticalAudio.playRadioBeep());
      } catch {
        speakResponse(
          'Sin respuesta del enlace IA. Comandos locales disponibles: resumen, oráculo, autonomía, segundo plano o probar cachín.',
          () => tacticalAudio.playKlaxon()
        );
      } finally {
        setIsProcessing(false);
      }
    },
    [speakResponse]
  );

  const startListening = useCallback(() => {
    if (!isSupported) {
      setVoiceError('Tu navegador no soporta reconocimiento de voz Web Speech API.');
      tacticalAudio.playKlaxon();
      return;
    }

    tacticalAudio.unlockAudio();
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    try {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.stop();
        } catch {}
      }

      const rec = new SpeechRec();
      rec.lang = 'es-MX';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.continuous = continuousModeRef.current;

      rec.onstart = () => {
        setIsListening(true);
        setVoiceError(null);
      };

      rec.onresult = (event: any) => {
        if (isSpeakingRef.current) return; // avoid hearing ARES-X's own voice
        const resultIdx = event.results.length - 1;
        const transcript = event.results[resultIdx]?.[0]?.transcript || '';
        if (transcript.trim()) {
          processVoiceCommand(transcript);
        }
      };

      rec.onerror = (ev: any) => {
        const errCode = ev?.error || 'unknown';
        if (errCode === 'not-allowed' || errCode === 'service-not-allowed') {
          shouldKeepListeningRef.current = false;
          setIsListening(false);
          setVoiceError('Permiso de micrófono denegado. Habilítalo en Chrome.');
          tacticalAudio.playKlaxon();
        } else if (errCode !== 'no-speech' && errCode !== 'aborted') {
          setVoiceError(`Error micrófono: ${errCode}`);
        }
      };

      rec.onend = () => {
        if (shouldKeepListeningRef.current && continuousModeRef.current) {
          setTimeout(() => {
            if (!shouldKeepListeningRef.current) return;
            try {
              rec.start();
            } catch {
              setIsListening(false);
            }
          }, 350);
        } else {
          setIsListening(false);
        }
      };

      shouldKeepListeningRef.current = true;
      recognitionRef.current = rec;
      rec.start();
      tacticalAudio.playToggle(true);
      tacticalAudio.speakTacticalVoice('Micrófono de comando de voz activo. Te escucho.', {
        priority: 'high',
        force: true,
      });
    } catch (e: any) {
      setVoiceError(e?.message || 'No se pudo iniciar el micrófono.');
      setIsListening(false);
    }
  }, [isSupported, processVoiceCommand]);

  const stopListening = useCallback(() => {
    shouldKeepListeningRef.current = false;
    try {
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      }
    } catch {}
    recognitionRef.current = null;
    setIsListening(false);
    tacticalAudio.playToggle(false);
  }, []);

  const toggleListening = useCallback(() => {
    if (isListening) {
      stopListening();
    } else {
      startListening();
    }
  }, [isListening, startListening, stopListening]);

  useEffect(() => {
    return () => {
      shouldKeepListeningRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {}
    };
  }, []);

  return {
    isSupported,
    isListening,
    continuousMode,
    setContinuousMode,
    isProcessing,
    lastTranscript,
    lastReply,
    voiceError,
    toggleListening,
    startListening,
    stopListening,
    processVoiceCommand,
  };
}
