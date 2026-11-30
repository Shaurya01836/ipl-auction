import { getApps, initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
const rawEnv = (typeof import.meta !== 'undefined' && import.meta.env) ? import.meta.env : (typeof process !== 'undefined' && process.env ? process.env : {});

const firebaseConfig = {
  apiKey: rawEnv.VITE_FIREBASE_API_KEY || 'AIzaSyDummyKeyForNodeTestEnvironment00',
  authDomain: rawEnv.VITE_FIREBASE_AUTH_DOMAIN || 'ipl-auction.firebaseapp.com',
  projectId: rawEnv.VITE_FIREBASE_PROJECT_ID || 'ipl-auction-mock',
  storageBucket: rawEnv.VITE_FIREBASE_STORAGE_BUCKET || 'ipl-auction.appspot.com',
  messagingSenderId: rawEnv.VITE_FIREBASE_MESSAGING_SENDER_ID || '1234567890',
  appId: rawEnv.VITE_FIREBASE_APP_ID || '1:1234567890:web:abcdef',
  measurementId: rawEnv.VITE_FIREBASE_MEASUREMENT_ID || 'G-DUMMY'
};

export const app = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);

export const auth = getAuth(app);
