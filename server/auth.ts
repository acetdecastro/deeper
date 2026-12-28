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

export const PROJECT_ID = resolveProjectId();

function getAdminAuth() {
  if (getApps().length === 0) {
    initializeApp({ projectId: PROJECT_ID });
  }
  return getAuth();
}

export async function verifyBearerToken(
  authHeader: string | undefined,
): Promise<DecodedIdToken | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return null;
  }
  try {
    return await getAdminAuth().verifyIdToken(token);
  } catch {
    return null;
  }
}
