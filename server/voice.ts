import { voiceScript } from '../domain/intelligence.ts';
import { type Shipment } from '../domain/model.ts';

export type VoiceDispatchResult = {
  id: string;
  status: 'queued' | 'dispatched' | 'completed';
  script: string;
  externalRef?: string;
};

export function isVoiceConfigured() {
  return Boolean(process.env.VOICE_WEBHOOK_URL?.trim());
}

export async function dispatchVoiceCall(
  s: Shipment,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): Promise<VoiceDispatchResult> {
  const id = 'vc_' + crypto.randomUUID().slice(0, 12);
  const script = voiceScript(s);
  const webhookUrl = process.env.VOICE_WEBHOOK_URL?.trim();

  if (!webhookUrl) {
    return {
      id,
      status: 'queued',
      script,
    };
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = process.env.VOICE_WEBHOOK_TOKEN?.trim();
  if (token) headers.Authorization = 'Bearer ' + token;

  try {
    const res = await fetchImpl(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        call_id: id,
        awb: s.awb,
        brand: s.brand,
        language: s.lang,
        script,
        phone_hash: s.phoneHash || null,
      }),
    });
    if (!res.ok) {
      return { id, status: 'queued', script };
    }
    const body: any = await res.json().catch(() => ({}));
    return {
      id,
      status: 'dispatched',
      script,
      externalRef: typeof body?.call_sid === 'string' ? body.call_sid : typeof body?.id === 'string' ? body.id : id,
    };
  } catch {
    return { id, status: 'queued', script };
  }
}
