import React, { useState } from 'react';
import { Download, Smartphone, X, CheckCircle, ExternalLink } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { tacticalAudio } from '../utils/audio';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [installing, setInstalling] = useState(false);

  // If already running as an installed standalone PWA, hide the button
  if (isInstalled) {
    return null;
  }

  const handleInstallClick = async () => {
    tacticalAudio.playClick();
    if (isInstallable) {
      setInstalling(true);
      try {
        const result = await install();
        if (result === 'accepted') {
          tacticalAudio.playWalletSync();
          tacticalAudio.speakTacticalVoice(
            'Aplicación web ARES-X instalada en tu dispositivo desde Google Chrome.',
            { priority: 'high' }
          );
        }
      } finally {
        setInstalling(false);
      }
      return;
    }
    setShowGuide(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={handleInstallClick}
        disabled={installing}
        className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-mono-military font-bold transition-all cursor-pointer ${
          isInstallable
            ? 'bg-gradient-to-r from-cyan-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 text-white border-cyan-300 shadow-[0_0_12px_rgba(6,182,212,0.45)] animate-pulse'
            : 'bg-cyan-950/70 hover:bg-cyan-900 border-cyan-500/50 text-cyan-300'
        }`}
        title="Descargar e instalar ARES-X como app desde Google Chrome"
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden md:inline">
          {installing ? 'INSTALANDO...' : isInstallable ? 'DESCARGAR APP' : 'INSTALAR APP'}
        </span>
      </button>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
          <div className="relative w-full max-w-md bg-[#070f19] border border-cyan-500/60 rounded-lg tactical-box p-5 space-y-4 font-mono-military text-slate-200 shadow-[0_0_28px_rgba(6,182,212,0.3)]">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-cyan-400" />
                <h3 className="font-warfare text-sm font-bold text-white uppercase tracking-wider">
                  DESCARGAR APP WEB (GOOGLE CHROME / PWA)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  tacticalAudio.playClick();
                  setShowGuide(false);
                }}
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-2 text-xs text-slate-300 leading-relaxed">
                <p className="text-cyan-300 font-bold">En iPhone / iPad (Safari):</p>
                <p>1. Toca el botón <strong>Compartir</strong> en la barra inferior.</p>
                <p>2. Desliza y selecciona <strong>Añadir a pantalla de inicio</strong>.</p>
                <p>3. Confirma con <strong>Añadir</strong> para abrir ARES-X en pantalla completa.</p>
              </div>
            ) : (
              <div className="space-y-2.5 text-xs text-slate-300 leading-relaxed">
                <p className="text-emerald-300 font-bold flex items-center gap-1.5">
                  <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>PWA lista para instalar directamente desde Google Chrome:</span>
                </p>
                <div className="bg-black/60 border border-slate-800 rounded p-3 space-y-1.5">
                  <p>1. Si estás dentro de una vista previa embebida, abre primero la URL directa en una pestaña nueva de Chrome.</p>
                  <p>2. En Android Chrome: toca el menú <strong>⋮</strong> arriba a la derecha y elige <strong>"Instalar aplicación"</strong> o <strong>"Añadir a pantalla principal"</strong>.</p>
                  <p>3. En PC / Mac Chrome: haz clic en el ícono de descarga <strong>⊕</strong> en la barra de direcciones.</p>
                </div>
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '/'}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => tacticalAudio.playTabSwitch()}
                  className="w-full py-2 rounded bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs uppercase flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>ABRIR EN PESTAÑA DIRECTA PARA INSTALAR</span>
                </a>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                tacticalAudio.playClick();
                setShowGuide(false);
              }}
              className="w-full py-2 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs uppercase cursor-pointer"
            >
              ENTENDIDO
            </button>
          </div>
        </div>
      )}
    </>
  );
};
