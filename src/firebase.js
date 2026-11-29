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
const USERS = "users";

/* 記點項目清單（下拉選單用）：settings/tasks，所有人可讀、只有管理者能改 */
export function subscribeTasks(onData, onError) {
  return onSnapshot(
    doc(db, "settings", "tasks"),
    (snap) => onData(snap.exists() && Array.isArray(snap.data().items) ? snap.data().items : null),
    onError
  );
}
export const saveTasks = (items) => setDoc(doc(db, "settings", "tasks"), { items, updatedMs: Date.now() });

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

/* 玩家資料：users/{uid}，每個人一份 */
export function subscribeProfile(uid, onData, onError) {
  return onSnapshot(
    doc(db, USERS, uid),
    (snap) => onData({ exists: snap.exists(), data: snap.data(), fromCache: snap.metadata.fromCache }),
    onError
  );
}
export const createProfile = (uid, data) => setDoc(doc(db, USERS, uid), data);
export const patchProfile = (uid, fields) => updateDoc(doc(db, USERS, uid), fields);
export function subscribeAllProfiles(onData, onError) {
  return onSnapshot(
    collection(db, USERS),
    (snap) => onData(snap.docs.map((d) => ({ uid: d.id, ...d.data() }))),
    onError
  );
}

/* 登入（所有人都要用 Google 登入） */
export function watchAuth(cb) {
  return onAuthStateChanged(auth, cb);
}

export async function signInUser() {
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

export const signOutUser = () => signOut(auth);
