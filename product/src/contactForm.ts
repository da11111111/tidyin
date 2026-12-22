export const contactKinds = ['bug', 'request', 'question'] as const;
export type ContactKind = (typeof contactKinds)[number];

export const contactLimits = { message: 2000, reply: 200 } as const;

export type ContactInput = { kind: ContactKind; message: string; reply: string };
export type ContactEnvironment = { appVersion: string; osVersion: string };

/** Only what the user typed and the two versions leave the device. */
export async function sendContact(
  address: string, input: ContactInput, environment: ContactEnvironment,
  request: typeof fetch = fetch, timeoutMs = 20_000,
) {
  const message = input.message.trim().slice(0, contactLimits.message);
  if (!address || !message) return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await request(address, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ kind: input.kind, message, reply: input.reply.trim().slice(0, contactLimits.reply),
        appVersion: environment.appVersion, osVersion: environment.osVersion }),
    });
    // The receiver answers 200 even when it refuses, so its body decides.
    return response.ok && (await response.json() as { ok?: unknown }).ok === true;
  } finally {
    clearTimeout(timer);
  }
}
