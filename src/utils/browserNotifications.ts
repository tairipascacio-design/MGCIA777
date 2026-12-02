/**
 * Tactical Browser & PWA Background Notifications Engine
 * Uses ServiceWorkerRegistration.showNotification() when available (required for Android Chrome PWA
 * background notifications when switching apps) with graceful fallback to Web Notification API.
 */

export class TacticalNotificationService {
  public static isSupported(): boolean {
    return typeof window !== 'undefined' && 'Notification' in window;
  }

  public static getPermission(): NotificationPermission {
    if (!this.isSupported()) return 'denied';
    return Notification.permission;
  }

  public static async requestPermission(): Promise<boolean> {
    if (!this.isSupported()) return false;
    try {
      const perm = await Notification.requestPermission();
      return perm === 'granted';
    } catch (e) {
      console.warn('Error requesting notification permission:', e);
      return false;
    }
  }

  public static notify(title: string, body: string, tag?: string) {
    if (!this.isSupported() || Notification.permission !== 'granted') return;

    const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
      body,
      tag: tag || 'ares-tactical',
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      silent: false,
      vibrate: [120, 60, 180],
      renotify: true,
    };

    // Prefer Service Worker registration so notifications work reliably on Android & background PWAs
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistration()
        .then((reg) => {
          if (reg && typeof reg.showNotification === 'function') {
            return reg.showNotification(title, options);
          }
          throw new Error('No active SW registration');
        })
        .catch(() => {
          this.showWindowNotification(title, options);
        });
      return;
    }

    this.showWindowNotification(title, options);
  }

  private static showWindowNotification(title: string, options: NotificationOptions) {
    try {
      const notif = new Notification(title, options);
      notif.onclick = () => {
        window.focus();
        notif.close();
      };
      setTimeout(() => notif.close(), 8000);
    } catch (err) {
      console.warn('Could not display notification:', err);
    }
  }

  // Pre-configured Tactical Events
  public static notifyOrderExecution(symbol: string, side: string, leverage: number, price: number) {
    this.notify(
      `⚡ ARES-X: ORDEN AUTÓNOMA EJECUTADA`,
      `Vector ${side} ${leverage}x en ${symbol} a $${price.toLocaleString()}. Orden enviada y verificada.`,
      `order-${Date.now()}`
    );
  }

  public static notifyTakeProfit(symbol: string, pnl: number) {
    this.notify(
      `💰 ¡CACHÍN! ARES-X: TRADE POSITIVO`,
      `Ganancia asegurada en ${symbol}: +$${pnl.toFixed(2)} USDC.`,
      `tp-${Date.now()}`
    );
  }

  public static notifyStopLoss(symbol: string, pnl: number) {
    this.notify(
      `🛑 ARES-X: STOP LOSS ACTIVADO`,
      `Defensa de capital activada en ${symbol}. Posición cerrada ($${pnl.toFixed(2)} USDC).`,
      `sl-${Date.now()}`
    );
  }

  public static notifyEscudoVerde(symbol: string, detail: string) {
    this.notify(
      `🛡️ ARES-X: ESCUDO VERDE PLUS (${symbol})`,
      detail,
      `escudo-${symbol}`
    );
  }

  public static notifyOracleBlocked(varPct: number) {
    this.notify(
      `⛔ ARES-X: ALERTA DEL ORÁCULO BTC`,
      `BTC 1H (${varPct}%). Compuerta de seguridad activada.`,
      `oracle-block`
    );
  }
}
