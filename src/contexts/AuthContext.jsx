import React, { createContext, useContext, useEffect, useState } from 'react';

import { auth } from '../lib/firebase';
import { validateDisplayName } from '../lib/displayName';
import {
  onAuthStateChanged,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
  signInAnonymously,
  updateProfile
} from 'firebase/auth';

const AuthContext = createContext({
  user: null,
  loading: true,
  loginWithGoogle: async () => { },
  loginAsGuest: async () => { },
  logout: async () => { }
});

const googleProvider = new GoogleAuthProvider();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    // AuthProvider check failed
  }
  return context || {};
};

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [, refreshProfile] = React.useReducer(n => n + 1, 0);
  const renaming = React.useRef(false);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setLoading(false);
    });

    return unsubscribe;
  }, []);

  const loginWithGoogle = async () => {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  };

  const loginAsGuest = async (displayName) => {
    const result = await signInAnonymously(auth);
    await updateProfile(result.user, { displayName });
    setUser({ ...result.user, displayName });
    return result.user;
  };

  const logout = () => signOut(auth);

  const changeDisplayName = async (input) => {
    const account = auth.currentUser;
    if (!account || account.uid !== user?.uid || !account.providerData.some(p => p.providerId === 'google.com')) {
      throw new Error('Sign in with Google to edit your name.');
    }
    if (renaming.current) throw new Error('A name change is already in progress.');
    const key = 'displayNameUpdatedAt:' + account.uid;
    let lastUpdatedAt;
    try { lastUpdatedAt = localStorage.getItem(key); } catch { /* Browser storage may be disabled. */ }
    const name = validateDisplayName(input, account.displayName, lastUpdatedAt);
    if (name === account.displayName) return;
    renaming.current = true;
    try {
      await updateProfile(account, { displayName: name });
      try { localStorage.setItem(key, String(Date.now())); } catch { /* The Firebase change already succeeded. */ }
      refreshProfile();
    } finally {
      renaming.current = false;
    }
  };

  const value = {
    user,
    loading,
    loginWithGoogle,
    loginAsGuest,
    changeDisplayName,
    logout
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};
