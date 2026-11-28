import { initializeApp } from "firebase/app";
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  onAuthStateChanged,
} from "firebase/auth";
import {
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  onSnapshot,
  setDoc,
  updateDoc,
  deleteDoc,
} from "firebase/firestore";

// Firebase 網頁設定碼不是密碼，可以放在網站裡；真正的保護是 Firestore 安全規則。
const firebaseConfig = {
  apiKey: "AIzaSyCtetEzIfvVorKwAp4O95EbEEM6x58dUiU",
  authDomain: "xiaoa-gacha.firebaseapp.com",
  projectId: "xiaoa-gacha",
  storageBucket: "xiaoa-gacha.firebasestorage.app",
  messagingSenderId: "639082856766",
  appId: "1:639082856766:web:fbdb3a4a389c1fb0826c6f",
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// 開啟本機快取：再次開啟網站時扭蛋系列會立刻出現，暫時沒網路也看得到上次的內容
let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch {
  db = getFirestore(app);
}

const SETS = "gachaSets";

/* 即時訂閱所有扭蛋系列（後台改動，大家的畫面會自動更新） */
export function subscribeSets(onData, onError) {
  return onSnapshot(
    collection(db, SETS),
    (snap) => {
      const sets = snap.docs.map((d) => d.data());
      sets.sort((a, b) => (b.createdMs || 0) - (a.createdMs || 0));
      onData(sets);
    },
    onError
  );
}

export const saveSet = (set) => setDoc(doc(db, SETS, set.id), set);
export const patchSet = (id, fields) => updateDoc(doc(db, SETS, id), fields);
export const removeSet = (id) => deleteDoc(doc(db, SETS, id));

/* 管理者登入 */
export function watchAuth(cb) {
  return onAuthStateChanged(auth, cb);
}

export async function signInAdmin() {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    await signInWithPopup(auth, provider);
  } catch (e) {
    if (e.code === "auth/popup-blocked" || e.code === "auth/operation-not-supported-in-this-environment") {
      await signInWithRedirect(auth, provider);
      return;
    }
    throw e;
  }
}

export const signOutAdmin = () => signOut(auth);
