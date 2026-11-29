import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import type { WalletAccount } from '../shared/nebulaTypes';
import { auth, googleProvider } from '../firebase';
import {
  type CloudTxRecord,
  subscribePublicWallets,
  subscribeUserTransactions,
  syncUserProfile,
} from '../utils/firestoreSync';

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  authBusy: boolean;
  authError: string | null;
  cloudWallets: WalletAccount[];
  cloudTxs: CloudTxRecord[];
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue>({
  user: null,
  authReady: false,
  authBusy: false,
  authError: null,
  cloudWallets: [],
  cloudTxs: [],
  signInWithGoogle: async () => {},
  signOutUser: async () => {},
});

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [cloudWallets, setCloudWallets] = useState<WalletAccount[]>([]);
  const [cloudTxs, setCloudTxs] = useState<CloudTxRecord[]>([]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser && nextUser.emailVerified) {
        void syncUserProfile(nextUser).catch((err) => {
          setAuthError(err instanceof Error ? err.message : 'Failed to sync user profile.');
        });
      }
    });
    return () => unsub();
  }, []);

  // Only attach onSnapshot listeners when auth is ready and user is authenticated with verified email
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) {
      setCloudWallets([]);
      setCloudTxs([]);
      return;
    }

    const unsubWallets = subscribePublicWallets(
      (items) => setCloudWallets(items),
      (err) => setAuthError(err.message)
    );
    const unsubTxs = subscribeUserTransactions(
      user.uid,
      (items) => setCloudTxs(items),
      (err) => setAuthError(err.message)
    );

    return () => {
      unsubWallets();
      unsubTxs();
    };
  }, [authReady, user]);

  const signInWithGoogle = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const signOutUser = useCallback(async () => {
    setAuthBusy(true);
    setAuthError(null);
    try {
      await signOut(auth);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  return (
    <FirebaseContext.Provider
      value={{
        user,
        authReady,
        authBusy,
        authError,
        cloudWallets,
        cloudTxs,
        signInWithGoogle,
        signOutUser,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase() {
  return useContext(FirebaseContext);
}
