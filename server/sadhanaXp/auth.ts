import { getApps, initializeApp, applicationDefault } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { XpError, type Principal } from './contracts';

export type TokenVerifier = (token: string, checkRevoked: boolean) => Promise<Pick<DecodedIdToken, 'uid' | 'sub' | 'aud' | 'iss'>>;
export function createFirebaseVerifier(projectId: string | undefined, verify?: TokenVerifier) {
  return async (authorization: string | undefined): Promise<Principal> => {
    const token = authorization?.match(/^Bearer (\S+)$/)?.[1];
    if (!token) throw new XpError('AUTH_REQUIRED', 401);
    if (!projectId || !/^[a-z][a-z0-9-]{4,62}$/.test(projectId)) throw new XpError('AUTH_UNAVAILABLE', 503);
    try {
      let verifier = verify;
      if (!verifier) {
        const name = `sadhana-xp-${projectId}`;
        const app = getApps().find(a => a.name === name) ?? initializeApp({ projectId, credential: applicationDefault() }, name);
        verifier = (token, revoked) => getAuth(app).verifyIdToken(token, revoked);
      }
      const decoded = await verifier(token, true);
      if (!decoded.uid || decoded.uid !== decoded.sub || decoded.aud !== projectId || decoded.iss !== `https://securetoken.google.com/${projectId}`) throw new XpError('AUTH_INVALID', 401);
      return { uid: decoded.uid, projectId };
    } catch (error) {
      if (error instanceof XpError) throw error;
      const code = (error as { code?: string }).code;
      if (code && ['auth/id-token-revoked','auth/id-token-expired','auth/argument-error','auth/invalid-id-token','auth/user-disabled','auth/user-not-found'].includes(code)) throw new XpError('AUTH_INVALID', 401);
      throw new XpError('AUTH_UNAVAILABLE', 503);
    }
  };
}
