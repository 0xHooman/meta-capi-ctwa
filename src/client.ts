import { CapiEvent } from './events';

export interface CapiClientOptions {
  /** Events Manager -> your dataset -> Settings -> Dataset ID */
  datasetId: string;
  /** Conversions API access token. Server-side only. */
  accessToken: string;
  /** When set, events go to the Test Events tab only and never affect ads. */
  testEventCode?: string;
  apiVersion?: string;
  timeoutMs?: number;
  /** Injectable for tests. Defaults to the global fetch (Node 18+). */
  fetch?: typeof fetch;
}

export interface SendResult {
  success: boolean;
  status?: number;
  eventsReceived?: number;
  fbtraceId?: string;
  error?: { message?: string; code?: number; error_subcode?: number };
  reason?: string;
}

/**
 * Minimal Conversions API client. Never throws: an attribution ping is never
 * worth failing the business action (a payment, a stage change) that caused it.
 * The token goes in the request body, not the URL, so it does not end up in
 * proxy or access logs.
 */
export class CapiClient {
  private readonly url: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: CapiClientOptions) {
    if (!opts.datasetId || !opts.accessToken) throw new Error('datasetId and accessToken are required');
    this.url = `https://graph.facebook.com/${opts.apiVersion || 'v22.0'}/${encodeURIComponent(opts.datasetId)}/events`;
    this.fetchImpl = opts.fetch || fetch;
  }

  async send(events: CapiEvent[], testEventCode = this.opts.testEventCode): Promise<SendResult> {
    if (!events.length) return { success: false, reason: 'no events' };
    const body: Record<string, unknown> = { data: events, access_token: this.opts.accessToken };
    if (testEventCode) body.test_event_code = testEventCode;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 5000);
    try {
      const res = await this.fetchImpl(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      const data: any = await res.json().catch(() => ({}));
      if (res.ok) {
        return { success: true, status: res.status, eventsReceived: data.events_received, fbtraceId: data.fbtrace_id };
      }
      return {
        success: false,
        status: res.status,
        error: data.error,
        fbtraceId: data.fbtrace_id,
        reason: data.error?.message || `HTTP ${res.status}`,
      };
    } catch (e: any) {
      return { success: false, reason: e?.name === 'AbortError' ? 'timeout' : e?.message || 'network error' };
    } finally {
      clearTimeout(timer);
    }
  }
}
