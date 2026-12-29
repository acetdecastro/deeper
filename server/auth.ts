import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

function resolveProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) {
    return process.env.FIREBASE_PROJECT_ID;
  }
  const configPath = resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = readFileSync(configPath, 'utf-8');
  const parsed = JSON.parse(raw) as { projectId?: string };
  if (!parsed.projectId) {
    throw new Error('Missing projectId in firebase-applet-config.json');
  }
  return parsed.projectId;
}

const env = process.env;
const localRequested = env.USE_LOCAL_DATABASE === 'true' ||
  env.FIREBASE_AUTH_EMULATOR_HOST !== undefined ||
  env.VITE_USE_FIREBASE_EMULATOR === 'true' ||
  env.FIREBASE_PROJECT_ID === 'demo-deeper';

// Treat the emulator and local database as a pair. Never mix demo tokens with ADC.
if (localRequested && (
  env.K_SERVICE !== undefined || env.NODE_ENV === 'production' ||
  env.USE_LOCAL_DATABASE !== 'true' ||
  env.POSTGREST_URL !== 'http://127.0.0.1:3001' ||
  env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9099' ||
  env.FIREBASE_PROJECT_ID !== 'demo-deeper'
)) {
  throw new Error('Unsafe local database or Firebase emulator configuration');
}
export const localPostgrest = localRequested ? env.POSTGREST_URL : undefined;

export const PROJECT_ID = resolveProjectId();

function getAdminAuth() {
  if (getApps().length === 0) {
    initializeApp({ projectId: PROJECT_ID });
  }
  return getAuth();
}

export class DeletedAccountError extends Error {}

export async function verifyBearerToken(
  authHeader: string | undefined,
  checkRevoked = false,
): Promise<DecodedIdToken | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return null;
  }
  try {
    return await getAdminAuth().verifyIdToken(token, checkRevoked);
  } catch (error) {
    if (checkRevoked && (error as { code?: string })?.code === 'auth/user-not-found') {
      throw new DeletedAccountError();
    }
    return null;
  }
}
