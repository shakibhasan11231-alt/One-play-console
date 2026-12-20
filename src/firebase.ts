import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInAnonymously,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  getFirestore,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export type WorkspaceMode = 'visitor' | 'developer';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const firebaseProjectId = firebaseConfig.projectId;

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export async function ensureUserDocument(
  user: User,
  customName?: string,
  workspaceMode?: WorkspaceMode
): Promise<void> {
  const userRef = doc(db, 'users', user.uid);
  const path = `users/${user.uid}`;
  try {
    const existingSnap = await getDoc(userRef);
    const resolvedName = (
      customName ||
      user.displayName ||
      (user.isAnonymous ? `Guest-${user.uid.slice(0, 6)}` : 'Developer')
    )
      .trim()
      .slice(0, 80);

    if (!existingSnap.exists()) {
      await setDoc(userRef, {
        uid: user.uid,
        displayName: resolvedName || 'User',
        isGuest: user.isAnonymous,
        workspaceMode: workspaceMode ?? 'visitor',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (workspaceMode && existingSnap.data()?.workspaceMode !== workspaceMode) {
      await updateDoc(userRef, {
        workspaceMode,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserWorkspaceMode(
  userId: string,
  workspaceMode: WorkspaceMode
): Promise<void> {
  const userRef = doc(db, 'users', userId);
  const path = `users/${userId}`;
  try {
    await updateDoc(userRef, {
      workspaceMode,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function signInWithGoogle(workspaceMode: WorkspaceMode = 'visitor'): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  await ensureUserDocument(cred.user, undefined, workspaceMode);
  return cred.user;
}

export type GuestLoginResult =
  | { status: 'signed_in'; user: User }
  | { status: 'anonymous_disabled'; message: string };

export async function signInAsGuest(
  guestDisplayName?: string,
  workspaceMode: WorkspaceMode = 'visitor'
): Promise<GuestLoginResult> {
  try {
    const cred = await signInAnonymously(auth);
    await ensureUserDocument(cred.user, guestDisplayName, workspaceMode);
    return { status: 'signed_in', user: cred.user };
  } catch (err: unknown) {
    const code = (err as { code?: string })?.code || '';
    if (
      code === 'auth/operation-not-allowed' ||
      code === 'auth/admin-restricted-operation'
    ) {
      return {
        status: 'anonymous_disabled',
        message:
          'Anonymous guest sign-in is not enabled yet in Firebase Authentication. You can still browse and download apps as a visitor, or enable Anonymous provider in Firebase Console.',
      };
    }
    throw err;
  }
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}
