export type FcmNotification = {
  title: string;
  body: string;
  imageUrl?: string;
  destination?: string;
};

export type FcmSendResult =
  | { accepted: true; messageName: string }
  | { accepted: false; permanentlyInvalid: boolean; error: string };

export type FirebaseCredentials = {
  projectId: string;
  clientEmail: string;
  privateKey: string;
};

const TOKEN_URI = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const FCM_ENDPOINT = (projectId: string) =>
  `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function encodeJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function pemBytes(value: string): Uint8Array {
  const pem = value.replace(/\\n/g, '\n').trim();
  if (!pem.startsWith('-----BEGIN PRIVATE KEY-----') || !pem.endsWith('-----END PRIVATE KEY-----')) {
    throw new Error('Firebase private key is not a valid PKCS#8 private key.');
  }
  const encoded = pem.replace(/-----BEGIN PRIVATE KEY-----|-----END PRIVATE KEY-----|\s/g, '');
  const binary = atob(encoded);
  const der = Uint8Array.from(binary, character => character.charCodeAt(0));
  if (der.length < 64 || der[0] !== 0x30) {
    throw new Error('Firebase private key is not a valid PKCS#8 private key.');
  }
  return der;
}

export function readFirebaseCredentials(
  env: (name: string) => string | undefined,
): FirebaseCredentials {
  const projectId = env('FIREBASE_PROJECT_ID');
  const clientEmail = env('FIREBASE_CLIENT_EMAIL');
  const privateKey = env('FIREBASE_PRIVATE_KEY');
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('Firebase service-account credentials are not fully configured.');
  }
  if (projectId !== 'sanathana-bc31c') {
    throw new Error('Firebase project ID does not match the configured Harived project.');
  }
  if (!/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(clientEmail)) {
    throw new Error('Firebase service-account client email is invalid.');
  }
  pemBytes(privateKey);
  return { projectId, clientEmail, privateKey };
}

export function createFcmSender(
  credentials: FirebaseCredentials,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
) {
  let cachedToken: { value: string; expiresAt: number } | null = null;

  async function accessToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh && cachedToken && cachedToken.expiresAt > now() + 60_000) {
      return cachedToken.value;
    }

    const issuedAt = Math.floor(now() / 1000);
    const header = encodeJson({ alg: 'RS256', typ: 'JWT' });
    const claim = encodeJson({
      iss: credentials.clientEmail,
      scope: FCM_SCOPE,
      aud: TOKEN_URI,
      iat: issuedAt,
      exp: issuedAt + 3600,
    });
    const key = await crypto.subtle.importKey(
      'pkcs8',
      pemBytes(credentials.privateKey),
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const signature = new Uint8Array(await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      key,
      new TextEncoder().encode(`${header}.${claim}`),
    ));
    const assertion = `${header}.${claim}.${base64Url(signature)}`;
    let response: Response;
    try {
      response = await fetcher(TOKEN_URI, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
      });
    } catch {
      throw new Error('Temporary network error while requesting Firebase credentials.');
    }
    if (!response.ok) {
      if (response.status === 403) throw new Error('Firebase service account is not permitted to obtain an access token.');
      if (response.status >= 500 || response.status === 429) {
        throw new Error('Temporary network error while requesting Firebase credentials.');
      }
      throw new Error('Firebase service-account authentication failed.');
    }
    const payload: unknown = await response.json();
    if (typeof payload !== 'object' || payload === null || !('access_token' in payload) ||
        typeof payload.access_token !== 'string' || !payload.access_token) {
      throw new Error('Firebase OAuth response did not contain an access token.');
    }
    const expiresIn = 'expires_in' in payload && typeof payload.expires_in === 'number'
      ? payload.expires_in
      : 3600;
    cachedToken = { value: payload.access_token, expiresAt: now() + expiresIn * 1000 };
    return cachedToken.value;
  }

  return async function send(token: string, notification: FcmNotification): Promise<FcmSendResult> {
    const data: Record<string, string> = {};
    if (notification.destination) data.destination = notification.destination;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let bearer: string;
      try {
        bearer = await accessToken(attempt > 0);
      } catch (error) {
        return {
          accepted: false,
          permanentlyInvalid: false,
          error: error instanceof Error ? error.message : 'Firebase service-account authentication failed.',
        };
      }

      let response: Response;
      try {
        response = await fetcher(FCM_ENDPOINT(credentials.projectId), {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${bearer}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              notification: {
                title: notification.title,
                body: notification.body,
                ...(notification.imageUrl ? { image: notification.imageUrl } : {}),
              },
              android: {
                notification: { channel_id: 'harived_temple_bell_v1' },
              },
              ...(Object.keys(data).length ? { data } : {}),
            },
          }),
        });
      } catch {
        return { accepted: false, permanentlyInvalid: false, error: 'Temporary network error while contacting FCM.' };
      }

      if (response.status === 401 && attempt === 0) {
        cachedToken = null;
        continue;
      }
      if (response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const name = typeof payload === 'object' && payload !== null && 'name' in payload &&
          typeof payload.name === 'string' ? payload.name : '';
        if (!name) return { accepted: false, permanentlyInvalid: false, error: 'FCM returned an invalid success response.' };
        return { accepted: true, messageName: name };
      }

      let errorCode = '';
      try {
        const payload: unknown = await response.json();
        if (typeof payload === 'object' && payload !== null && 'error' in payload) {
          const error = payload.error;
          if (typeof error === 'object' && error !== null && 'status' in error &&
              typeof error.status === 'string') errorCode = error.status;
        }
      } catch {
        // The HTTP status still gives a useful, non-sensitive failure result.
      }
      if (errorCode === 'UNREGISTERED') {
        return { accepted: false, permanentlyInvalid: true, error: 'FCM registration token is no longer registered.' };
      }
      if (response.status === 403 || errorCode === 'PERMISSION_DENIED') {
        return { accepted: false, permanentlyInvalid: false, error: 'Firebase service account lacks FCM permission.' };
      }
      if (response.status >= 500 || response.status === 429) {
        return { accepted: false, permanentlyInvalid: false, error: 'Temporary FCM service error.' };
      }
      if (response.status === 401) {
        return { accepted: false, permanentlyInvalid: false, error: 'Firebase authentication was rejected.' };
      }
      return { accepted: false, permanentlyInvalid: false, error: `FCM rejected the message (${response.status}).` };
    }
    return { accepted: false, permanentlyInvalid: false, error: 'Firebase authentication was rejected.' };
  };
}
