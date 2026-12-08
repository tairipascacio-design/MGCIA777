const HL_DIRECT_INFO_URLS = [
  'https://api.hyperliquid.xyz/info',
  'https://api-ui.hyperliquid.xyz/info',
];

export async function fetchHyperliquidDirectInfo(payload: any, attempt = 1): Promise<any> {
  let lastError: any = null;
  for (const url of HL_DIRECT_INFO_URLS) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const contentType = res.headers.get('content-type') || '';
      const text = await res.text();
      const trimmed = text.trim();

      if (!res.ok || trimmed.startsWith('<') || trimmed.toLowerCase().includes('<!doctype') || !contentType.includes('application/json')) {
        throw new Error(`HL Info HTTP ${res.status} (${contentType}): ${trimmed.slice(0, 100)}`);
      }

      return JSON.parse(trimmed);
    } catch (err) {
      lastError = err;
    }
  }

  if (attempt < 4) {
    const delayMs = attempt * 1500;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    return fetchHyperliquidDirectInfo(payload, attempt + 1);
  }

  throw lastError || new Error('Hyperliquid direct info endpoints unreachable after retry.');
}
