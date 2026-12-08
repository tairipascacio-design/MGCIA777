import React, { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { Crosshair, ShieldCheck, AlertTriangle, Lock } from 'lucide-react';
import { auth, googleProvider } from '../firebase';

export const AuthGateScreen: React.FC = () => {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleLogin = async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: any) {
      const code = err?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setErrorMsg('Inicio de sesión cancelado. Intenta nuevamente cuando estés listo.');
      } else if (code === 'auth/popup-blocked') {
        setErrorMsg('El navegador bloqueó la ventana emergente de Google. Permite popups para continuar.');
      } else if (code === 'auth/unauthorized-domain') {
        setErrorMsg(`Dominio no autorizado en Firebase Auth (${window.location.hostname}).`);
      } else {
        setErrorMsg(err?.message || 'No se pudo iniciar sesión con Google.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full bg-[#04070b] text-slate-100 flex items-center justify-center p-4 font-mono-military overflow-hidden selection:bg-cyan-500 selection:text-black">
      <div className="fixed inset-0 bg-radar-grid opacity-40 pointer-events-none" />
      <div className="fixed inset-0 scanlines pointer-events-none opacity-25" />

      <div className="relative z-10 w-full max-w-md bg-[#070d14]/95 border border-cyan-500/50 rounded-lg tactical-box p-6 sm:p-8 shadow-[0_0_40px_rgba(6,182,212,0.18)] space-y-6">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center space-y-3">
          <div className="relative flex items-center justify-center w-14 h-14 rounded-lg bg-cyan-950/70 border border-cyan-500/60 shadow-[0_0_18px_rgba(6,182,212,0.35)]">
            <Crosshair
              className="w-8 h-8 text-cyan-400 animate-spin"
              style={{ animationDuration: '14s' }}
            />
          </div>

          <div className="space-y-1">
            <div className="flex items-center justify-center gap-2">
              <h1 className="font-warfare text-2xl font-bold tracking-widest text-white uppercase">
                ARES-X
              </h1>
              <span className="text-[10px] font-mono-military uppercase px-1.5 py-0.5 rounded bg-emerald-950/80 border border-emerald-500/50 text-emerald-300 font-semibold">
                LIVE WEB3
              </span>
            </div>
            <p className="text-xs text-cyan-300/90 uppercase tracking-wider">
              Hyperliquid L1 · Terminal Táctica Autónoma
            </p>
          </div>
        </div>

        {/* Security & Isolation Notice */}
        <div className="bg-[#09121e]/90 border border-cyan-900/60 rounded p-3.5 space-y-2 text-[11px] text-slate-300">
          <div className="flex items-center gap-2 text-cyan-300 font-bold uppercase text-[10px] tracking-wider">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>Acceso Protegido & Memoria Aislada por Usuario</span>
          </div>
          <p className="leading-relaxed text-slate-400">
            Tus estrategias, preferencias, historial de decisiones IA y dirección pública se almacenan de forma aislada bajo tu cuenta. Tu llave Agent L1 permanece exclusivamente en RAM volátil de la sesión activa.
          </p>
        </div>

        {/* Error Banner */}
        {errorMsg && (
          <div
            role="alert"
            className="p-3 rounded bg-rose-950/80 border border-rose-500/70 text-rose-200 text-xs flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <span className="break-words">{errorMsg}</span>
          </div>
        )}

        {/* Google Login CTA */}
        <button
          type="button"
          onClick={handleGoogleLogin}
          disabled={loading}
          className="w-full py-3 px-4 rounded bg-gradient-to-r from-cyan-600 to-teal-600 hover:from-cyan-500 hover:to-teal-500 disabled:opacity-60 text-white font-warfare font-bold text-sm uppercase tracking-wider flex items-center justify-center gap-3 shadow-[0_0_20px_rgba(6,182,212,0.3)] transition-all cursor-pointer"
        >
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#ffffff"
              d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
            />
          </svg>
          <span>{loading ? 'CONECTANDO...' : 'Continuar con Google'}</span>
        </button>

        <div className="flex items-center justify-center gap-1.5 text-[10px] text-slate-500">
          <Lock className="w-3 h-3 text-slate-500" />
          <span>Autenticación Firebase · Cero llaves privadas en la nube</span>
        </div>
      </div>
    </div>
  );
};
