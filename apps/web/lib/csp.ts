/** Carries the nonce from the proxy to the root layout */
export const NONCE_HEADER = "x-nonce";

/** 128 random bits, new for every request */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

/** Only scripts and styles carrying this request's nonce may run */
export function contentSecurityPolicy(nonce: string, dev: boolean): string {
  return [
    "default-src 'self'",
    // strict-dynamic lets a trusted script load the chunks it needs. React's dev tools need eval.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // The dev server injects styles without a nonce
    `style-src 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' blob: data:",
    // A spoken answer plays back from this page's own memory
    "media-src 'self' blob:",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/**
 * The nonce this page loaded with, for styles added later. Following a link keeps the
 * page's policy, so the browser refuses the new nonce that comes with the next page.
 */
export function pageNonce(page: Document): string | undefined {
  return page.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
}
