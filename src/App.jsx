import { useState, useEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import {
  NotebookPen,
  Gift,
  Package,
  Settings,
  X,
  Trash2,
  Plus,
  Sparkles,
  CalendarDays,
  Lock,
  LogOut,
  Image as ImageIcon,
  Pencil,
} from "lucide-react";
import { subscribeSets, saveSet, patchSet, removeSet, watchAuth, signInUser, signOutUser, subscribeProfile, createProfile, patchProfile, subscribeAllProfiles, subscribeTasks, saveTasks } from "./firebase.js";
import { ADMIN_EMAIL, QUICK_TASKS } from "./config.js";

/* ------------------------------------------------------------------ */
/*  常數                                                               */
/* ------------------------------------------------------------------ */

const POINTS_PER_DRAW = 5;
const TODAY = () => new Date().toISOString().slice(0, 10);
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const DEFAULT_WEIGHT_NORMAL = 18;
const DEFAULT_WEIGHT_SPECIAL = 10;
// 系列的顯示順序：有設定 order 的照 order 排，沒設定的排後面（新到舊）
const sortSets = (sets) =>
  sets.slice().sort((a, b) => {
    const ao = typeof a.order === "number" ? a.order : Infinity;
    const bo = typeof b.order === "number" ? b.order : Infinity;
    if (ao !== bo) return ao < bo ? -1 : 1;
    return (b.createdMs || 0) - (a.createdMs || 0);
  });
const RECORD_LIMIT = 30; // 記錄頁最多顯示最近幾筆
const DEFAULT_SET_WEIGHT = 10; // 系列本身被抽到的比重（舊系列沒設定時也用這個）
const setWeightOf = (s) => (typeof s.setWeight === "number" && s.setWeight > 0 ? s.setWeight : DEFAULT_SET_WEIGHT);

const STORAGE_KEYS = {
  records: "xahb-records",
  drawCount: "xahb-draw-count",
  collection: "xahb-collection",
};



function formatDate(iso) {
  if (!iso) return "";
  const d = new Date(iso + "T00:00:00");
  const now = new Date();
  const y = d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()}/`;
  return `${y}${d.getMonth() + 1}/${d.getDate()}`;
}

function itemWeight(it) {
  if (typeof it.weight === "number" && it.weight > 0) return it.weight;
  return it.isSpecial ? DEFAULT_WEIGHT_SPECIAL : DEFAULT_WEIGHT_NORMAL;
}

/* 讀取圖片檔案並壓縮成較小的 dataURL，避免超出儲存空間限制 */
function fileToCompressedDataUrl(file, maxDim = 640, quality = 0.78) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("讀取檔案失敗"));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error("圖片載入失敗"));
      img.onload = () => {
        let { width, height } = img;
        if (width > height && width > maxDim) {
          height = Math.round(height * (maxDim / width));
          width = maxDim;
        } else if (height >= width && height > maxDim) {
          width = Math.round(width * (maxDim / height));
          height = maxDim;
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* ------------------------------------------------------------------ */
/*  Storage helpers                                                    */
/* ------------------------------------------------------------------ */

/* 目前存在這個瀏覽器的 localStorage。
   shared 參數先保留：之後接上 Firebase 時，shared=true 的資料（扭蛋系列）會改存到雲端資料庫。 */
async function storageGet(key, shared, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}
async function storageSet(key, shared, value) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 空間不足或被瀏覽器擋住時，先讓畫面維持目前狀態 */
  }
}

/* ------------------------------------------------------------------ */
/*  App                                                                 */
/* ------------------------------------------------------------------ */

export default function App() {
  const [tab, setTab] = useState("record");
  const [adminOpen, setAdminOpen] = useState(false);
  const [playersOpen, setPlayersOpen] = useState(false);

  const [records, setRecords] = useState([]);
  const [drawCount, setDrawCount] = useState(0);
  const [collection, setCollection] = useState([]);
  const [gachaSets, setGachaSets] = useState([]);
  const [setsLoaded, setSetsLoaded] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [user, setUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [tasks, setTasks] = useState(QUICK_TASKS);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileError, setProfileError] = useState(false);

  const [reveal, setReveal] = useState(null); // {phase:'shaking'|'result', item, setName}

  /* 扭蛋系列放在雲端，所有人共用；後台一改，大家的畫面就跟著更新 */
  useEffect(() => {
    const timer = setTimeout(() => setSetsLoaded(true), 5000); // 連不上雲端時，不要一直卡在載入畫面
    const unsub = subscribeSets(
      (sets) => {
        setGachaSets(sortSets(sets));
        setSyncError(false);
        setSetsLoaded(true);
      },
      () => {
        setSyncError(true);
        setSetsLoaded(true);
      }
    );
    return () => {
      clearTimeout(timer);
      unsub();
    };
  }, []);

  /* 記點項目清單放在雲端，後台改了大家都會更新；讀不到時用內建的預設清單 */
  useEffect(
    () =>
      subscribeTasks(
        (items) => setTasks(items || QUICK_TASKS),
        () => setTasks(QUICK_TASKS)
      ),
    []
  );

  useEffect(
    () =>
      watchAuth((u) => {
        setUser(u);
        setAuthReady(true);
      }),
    []
  );

  /* 玩家資料放在雲端 users/{uid}，換手機登入同一個帳號就能接著玩 */
  const uidNow = user ? user.uid : null;
  useEffect(() => {
    setProfileLoaded(false);
    setProfileError(false);
    if (!uidNow) {
      setRecords([]);
      setDrawCount(0);
      setCollection([]);
      return;
    }
    let creating = false;
    const timer = setTimeout(() => setProfileError(true), 15000);
    const unsub = subscribeProfile(
      uidNow,
      async ({ exists, data, fromCache }) => {
        if (exists) {
          clearTimeout(timer);
          setProfileError(false);
          setRecords(data.records || []);
          setDrawCount(data.drawCount || 0);
          setCollection(data.collection || []);
          setProfileLoaded(true);
          return;
        }
        // 只有確定伺服器上真的沒有這份資料才建立，避免用快取的空結果蓋掉真資料
        if (fromCache || creating) return;
        creating = true;
        let r = [], dc = 0, col = [];
        try {
          if (!localStorage.getItem("xahb-migrated")) {
            [r, dc, col] = await Promise.all([
              storageGet(STORAGE_KEYS.records, false, []),
              storageGet(STORAGE_KEYS.drawCount, false, 0),
              storageGet(STORAGE_KEYS.collection, false, []),
            ]);
            localStorage.setItem("xahb-migrated", "1");
          }
        } catch {}
        try {
          await createProfile(uidNow, {
            email: user.email || "",
            name: user.displayName || "",
            records: r,
            drawCount: dc,
            collection: col,
            createdMs: Date.now(),
            lastSeenMs: Date.now(),
          });
        } catch (e) {
          console.error(e);
          setProfileError(true);
        }
      },
      () => setProfileError(true)
    );
    const seen = setTimeout(() => patchProfile(uidNow, { lastSeenMs: Date.now() }).catch(() => {}), 6000);
    return () => {
      clearTimeout(timer);
      clearTimeout(seen);
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uidNow]);

  const isAdmin =
    !!user &&
    !!ADMIN_EMAIL &&
    !!user.email &&
    user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();

  const totalEarned = records.reduce((s, r) => s + r.points, 0);
  const available = totalEarned - drawCount * POINTS_PER_DRAW;
  const activeSets = gachaSets.filter((s) => s.active);

  /* ---------------- record ---------------- */
  const addRecord = useCallback(
    (reason, date, points) => {
      const rec = { id: uid(), reason, date, points, ts: Date.now() };
      const next = [rec, ...records];
      setRecords(next);
      patchProfile(uidNow, { records: next }).catch(reportError);
    },
    [records, uidNow]
  );

  const deleteRecord = useCallback(
    (id) => {
      const next = records.filter((r) => r.id !== id);
      setRecords(next);
      patchProfile(uidNow, { records: next }).catch(reportError);
    },
    [records, uidNow]
  );

  /* ---------------- draw ---------------- */
  const performDraw = useCallback(
    (sets) => {
      if (!sets || sets.length === 0) return;
      // 先依「系列比重」決定抽到哪個系列，再依該系列內的比例抽出一顆
      const setW = sets.map(setWeightOf);
      let sr = Math.random() * setW.reduce((a, b) => a + b, 0);
      let set = sets[sets.length - 1];
      for (let k = 0; k < sets.length; k++) {
        if (sr < setW[k]) {
          set = sets[k];
          break;
        }
        sr -= setW[k];
      }
      const available2 = totalEarned - drawCount * POINTS_PER_DRAW;
      if (available2 < POINTS_PER_DRAW || reveal) return;
      const items = set.items;
      const weights = items.map(itemWeight);
      const total = weights.reduce((a, b) => a + b, 0) || 1;
      let r = Math.random() * total;
      let chosen = items[items.length - 1];
      for (let i = 0; i < items.length; i++) {
        if (r < weights[i]) {
          chosen = items[i];
          break;
        }
        r -= weights[i];
      }

      const nextDrawCount = drawCount + 1;

      const entry = {
        id: uid(),
        setId: set.id,
        setName: set.name,
        itemId: chosen.id,
        itemName: chosen.name,
        itemDescription: chosen.description || "",
        itemEmoji: chosen.emoji,
        isSpecial: chosen.isSpecial,
        date: TODAY(),
      };
      const nextCollection = [entry, ...collection];
      setDrawCount(nextDrawCount);
      setCollection(nextCollection);
      patchProfile(uidNow, { drawCount: nextDrawCount, collection: nextCollection }).catch(reportError);

      setReveal({ phase: "shaking", item: chosen, setName: set.name });
      setTimeout(() => {
        setReveal((cur) => (cur ? { ...cur, phase: "result" } : cur));
      }, 1100);
    },
    [totalEarned, reveal, drawCount, collection, uidNow]
  );

  /* ---------------- admin: sets（寫入雲端資料庫） ---------------- */
  const reportError = (e) => {
    console.error(e);
    window.alert(
      e && e.code === "permission-denied"
        ? "儲存失敗：這個帳號沒有後台權限，請確認用管理者的 Google 帳號登入。"
        : "儲存失敗，請確認網路連線後再試一次。"
    );
  };

  const tooBig = (set) => {
    if (JSON.stringify(set).length > 900000) {
      window.alert("這個系列的圖片加起來太大了，請換小一點的圖片，或少上傳幾張。");
      return true;
    }
    return false;
  };

  const addSet = useCallback((name, normalItems, specialItem, setWeight) => {
    const newSet = {
      id: uid(),
      name,
      createdAt: TODAY(),
      createdMs: Date.now(),
      active: true,
      ...(gachaSets.some((x) => typeof x.order === "number")
        ? { order: Math.max(...gachaSets.map((x) => (typeof x.order === "number" ? x.order : -1))) + 1 }
        : {}),
      setWeight: Number(setWeight) > 0 ? Number(setWeight) : DEFAULT_SET_WEIGHT,
      items: [
        ...normalItems.map((it) => ({
          id: uid(),
          name: it.name,
          description: it.description,
          emoji: it.emoji,
          image: it.image || null,
          weight: Number(it.weight) || DEFAULT_WEIGHT_NORMAL,
          isSpecial: false,
        })),
        {
          id: uid(),
          name: specialItem.name,
          description: specialItem.description,
          emoji: specialItem.emoji,
          image: specialItem.image || null,
          weight: Number(specialItem.weight) || DEFAULT_WEIGHT_SPECIAL,
          isSpecial: true,
        },
      ],
    };
    if (tooBig(newSet)) return false;
    saveSet(newSet).catch(reportError);
    return true;
  }, [gachaSets]);

  const updateSet = useCallback(
    (setId, name, normalItems, specialItem, setWeight) => {
      const s0 = gachaSets.find((x) => x.id === setId);
      if (!s0) return false;
      const oldNormals = s0.items.filter((it) => !it.isSpecial);
      const oldSpecial = s0.items.find((it) => it.isSpecial);
      const items = [
        ...normalItems.map((it, i) => ({
          id: oldNormals[i]?.id || uid(),
          name: it.name,
          description: it.description,
          emoji: it.emoji,
          image: it.image || null,
          weight: Number(it.weight) || DEFAULT_WEIGHT_NORMAL,
          isSpecial: false,
        })),
        {
          id: oldSpecial?.id || uid(),
          name: specialItem.name,
          description: specialItem.description,
          emoji: specialItem.emoji,
          image: specialItem.image || null,
          weight: Number(specialItem.weight) || DEFAULT_WEIGHT_SPECIAL,
          isSpecial: true,
        },
      ];
      const next = { ...s0, name, items, setWeight: Number(setWeight) > 0 ? Number(setWeight) : DEFAULT_SET_WEIGHT };
      if (tooBig(next)) return false;
      saveSet(next).catch(reportError);
      return true;
    },
    [gachaSets]
  );

  const toggleActive = useCallback(
    (id) => {
      const s0 = gachaSets.find((x) => x.id === id);
      if (!s0) return;
      patchSet(id, { active: !s0.active }).catch(reportError);
    },
    [gachaSets]
  );

  const moveSet = useCallback(
    (id, dir) => {
      const list = gachaSets.slice();
      const i = list.findIndex((x) => x.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return;
      [list[i], list[j]] = [list[j], list[i]];
      list.forEach((x, idx) => {
        if (x.order !== idx) patchSet(x.id, { order: idx }).catch(reportError);
      });
    },
    [gachaSets]
  );

  const deleteSet = useCallback((id) => {
    removeSet(id).catch(reportError);
  }, []);

  const handleSignIn = useCallback(async () => {
    try {
      await signInUser();
    } catch (e) {
      if (e && (e.code === "auth/popup-closed-by-user" || e.code === "auth/cancelled-popup-request")) return;
      console.error(e);
      window.alert("登入失敗，請再試一次。");
    }
  }, []);

  const loadingView = (text) => (
    <div style={styles.appShell}>
      <FontStyle />
      <div style={{ ...styles.center, height: "100%" }}>
        <div style={styles.loadingCapsule} />
        <p style={{ color: "var(--text-muted)", marginTop: 16, fontSize: 14 }}>{text}</p>
      </div>
    </div>
  );

  if (!authReady || !setsLoaded) return loadingView("集點簿載入中…");
  if (!user) return <LoginScreen onSignIn={handleSignIn} />;
  if (profileError && !profileLoaded) {
    return (
      <div style={styles.appShell}>
        <FontStyle />
        <div style={{ ...styles.center, height: "100%", padding: 30, textAlign: "center", gap: 14 }}>
          <p style={{ fontSize: 14, lineHeight: 1.7 }}>
            讀取你的資料失敗了。請確認網路連線後重新整理；
            如果一直這樣，可能是管理者還沒完成設定。
          </p>
          <button style={{ ...styles.primaryBtn, flex: "none", padding: "10px 20px" }} onClick={() => window.location.reload()}>
            重新整理
          </button>
          <button style={styles.smallGhostBtn} onClick={signOutUser}>登出</button>
        </div>
      </div>
    );
  }
  if (!profileLoaded) return loadingView("讀取你的集點資料中…");

  return (
    <div style={styles.appShell}>
      <FontStyle />

      {/* Header */}
      <header style={styles.header}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={styles.mascot}>
            <div style={styles.mascotTop} />
            <div style={styles.mascotBottom} />
          </div>
          <div>
            <h1 style={styles.title}>好棒集點簿</h1>
            <p style={styles.subtitle}>每天好棒，集點集點！</p>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
          <div style={styles.pointPill}>
            <span style={styles.pointPillNum}>{available}</span>
            <span style={styles.pointPillLabel}>好棒點</span>
          </div>
          <button aria-label="後台管理" onClick={() => setAdminOpen(true)} style={styles.iconBtn}>
            <Settings size={18} color="var(--text-muted)" />
          </button>
          <button aria-label="登出" onClick={() => window.confirm("要登出嗎？資料都存在雲端，下次登入就會回來。") && signOutUser()} style={styles.iconBtn}>
            <LogOut size={18} color="var(--text-muted)" />
          </button>
        </div>
      </header>

      {/* Content */}
      <main style={styles.main}>
        {syncError && (
          <p style={styles.syncBanner}>目前連不上雲端，扭蛋系列可能不是最新的。請確認網路後重新整理。</p>
        )}
        {tab === "record" && (
          <RecordTab tasks={tasks} records={records} onAdd={addRecord} onDelete={deleteRecord} totalEarned={totalEarned} />
        )}
        {tab === "gacha" && (
          <GachaTab
            available={available}
            activeSets={activeSets}
            collection={collection}
            onDraw={performDraw}
            drawing={!!reveal}
          />
        )}
        {tab === "collection" && <CollectionTab gachaSets={gachaSets} collection={collection} />}
      </main>

      {/* Tab bar */}
      <nav style={styles.tabBar}>
        <TabButton icon={NotebookPen} label="記錄" active={tab === "record"} onClick={() => setTab("record")} />
        <TabButton icon={Gift} label="扭蛋機" active={tab === "gacha"} onClick={() => setTab("gacha")} />
        <TabButton icon={Package} label="收藏" active={tab === "collection"} onClick={() => setTab("collection")} />
      </nav>

      {/* Reveal modal */}
      {reveal && <RevealModal reveal={reveal} onClose={() => setReveal(null)} />}

      {/* Admin */}
      {adminOpen && !isAdmin && (
        <AdminGate
          user={user}
          authReady={authReady}
          onClose={() => setAdminOpen(false)}
          onSignIn={handleSignIn}
          onSignOut={signOutUser}
        />
      )}
      {adminOpen && isAdmin && playersOpen && <PlayersPanel onBack={() => setPlayersOpen(false)} />}
      {adminOpen && isAdmin && !playersOpen && (
        <AdminPanel
          onOpenPlayers={() => setPlayersOpen(true)}
          gachaSets={gachaSets}
          onClose={() => setAdminOpen(false)}
          onSignOut={() => {
            signOutUser();
            setAdminOpen(false);
          }}
          tasks={tasks}
          onSaveTasks={(items) => saveTasks(items).catch(reportError)}
          onMoveSet={moveSet}
          onAddSet={addSet}
          onUpdateSet={updateSet}
          onToggleActive={toggleActive}
          onDeleteSet={deleteSet}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Admin Gate：後台要用管理者的 Google 帳號登入                          */
/* ------------------------------------------------------------------ */

function AdminGate({ user, authReady, onClose, onSignIn, onSignOut }) {
  return (
    <div style={styles.modalOverlay}>
      <div style={{ ...styles.adminSheet, height: "auto", minHeight: 280 }}>
        <div style={styles.adminHeader}>
          <p style={{ fontWeight: 700, fontSize: 16 }}>後台管理</p>
          <button onClick={onClose} style={styles.iconBtn}>
            <X size={18} color="var(--text-muted)" />
          </button>
        </div>
        <div style={{ ...styles.adminBody, alignItems: "center", textAlign: "center", padding: "30px 22px 36px", gap: 14 }}>
          {!authReady ? (
            <p style={{ color: "var(--text-muted)", fontSize: 14 }}>確認登入狀態中…</p>
          ) : !user ? (
            <>
              <Lock size={28} color="var(--pink-text)" />
              <p style={{ fontSize: 14, lineHeight: 1.7 }}>後台只有管理者能進入，請用管理者的 Google 帳號登入。</p>
              <button style={{ ...styles.primaryBtn, flex: "none", padding: "12px 22px" }} onClick={onSignIn}>
                用 Google 登入
              </button>
            </>
          ) : (
            <>
              <Lock size={28} color="var(--pink-text)" />
              <p style={{ fontSize: 14, lineHeight: 1.7 }}>
                {user.email} 不是管理者帳號，沒辦法進入後台。
              </p>
              <button style={styles.smallGhostBtn} onClick={onSignOut}>
                登出，換另一個帳號
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Record Tab                                                         */
/* ------------------------------------------------------------------ */

function RecordTab({ tasks, records, onAdd, onDelete, totalEarned }) {
  const [reason, setReason] = useState("");
  const [date, setDate] = useState(TODAY());
  const [confirmId, setConfirmId] = useState(null);
  const [mode, setModeState] = useState(() => {
    try {
      return localStorage.getItem("xahb-record-mode") === "type" ? "type" : "pick";
    } catch {
      return "pick";
    }
  });
  const [pickIdx, setPickIdx] = useState("");
  const setMode = (m) => {
    setModeState(m);
    try {
      localStorage.setItem("xahb-record-mode", m);
    } catch {}
  };

  const task = pickIdx === "" ? null : tasks[Number(pickIdx)] || null;
  const canSubmit = mode === "type" || !!task;

  const submit = () => {
    if (!canSubmit) return;
    if (mode === "pick") {
      onAdd(task.name, date, task.points || 1);
      setPickIdx("");
    } else {
      onAdd(reason.trim() || "完成任務", date, 1);
      setReason("");
    }
    setDate(TODAY());
  };
  const shown = records.slice(0, RECORD_LIMIT);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <section style={styles.card}>
        <p style={styles.cardLabel}>今天完成了什麼？</p>
        <div style={styles.modeRow}>
          <button style={{ ...styles.modeBtn, ...(mode === "pick" ? styles.modeBtnActive : {}) }} onClick={() => setMode("pick")}>
            選擇項目
          </button>
          <button style={{ ...styles.modeBtn, ...(mode === "type" ? styles.modeBtnActive : {}) }} onClick={() => setMode("type")}>
            自己輸入
          </button>
        </div>
        {mode === "pick" ? (
          <select value={pickIdx} onChange={(e) => setPickIdx(e.target.value)} style={styles.selectInput}>
            <option value="">請選擇做了什麼事…</option>
            {tasks.map((t, i) => (
              <option key={i} value={i}>
                {t.name}
                {t.points > 1 ? `（+${t.points}）` : ""}
              </option>
            ))}
          </select>
        ) : (
          <input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
            placeholder="例如：喝滿 2000cc 的水"
            style={styles.textInput}
          />
        )}
        <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
          <div style={styles.dateWrap}>
            <CalendarDays size={15} color="var(--text-muted)" />
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} style={styles.dateInput} />
          </div>
          <button onClick={submit} disabled={!canSubmit} style={{ ...styles.primaryBtn, ...(canSubmit ? {} : { opacity: 0.5 }) }}>
            好棒點 +{mode === "pick" && task ? task.points || 1 : 1}
          </button>
        </div>
      </section>

      <section>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 8 }}>
          <p style={styles.sectionTitle}>集點紀錄</p>
          <p style={{ color: "var(--text-muted)", fontSize: 12.5 }}>累計 {totalEarned} 點 · 顯示最近 {RECORD_LIMIT} 筆</p>
        </div>
        {records.length === 0 ? (
          <EmptyState text="還沒有紀錄，完成第一件事就集一點吧" />
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {shown.map((r) => (
              <div key={r.id} style={styles.recordRow}>
                <div style={styles.recordDateBadge}>{formatDate(r.date)}</div>
                <p style={styles.recordReason}>{r.reason}</p>
                <span style={styles.recordPoints}>+{r.points}</span>
                {confirmId === r.id ? (
                  <div style={{ display: "flex", gap: 4 }}>
                    <button
                      style={styles.smallDangerBtn}
                      onClick={() => {
                        onDelete(r.id);
                        setConfirmId(null);
                      }}
                    >
                      刪除
                    </button>
                    <button style={styles.smallGhostBtn} onClick={() => setConfirmId(null)}>
                      取消
                    </button>
                  </div>
                ) : (
                  <button aria-label="刪除紀錄" style={styles.recordDeleteBtn} onClick={() => setConfirmId(r.id)}>
                    <X size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Gacha Tab                                                           */
/* ------------------------------------------------------------------ */

function GachaTab({ available, activeSets, collection, onDraw, drawing }) {
  const readyDraws = Math.floor(available / POINTS_PER_DRAW);
  const pct = ((available % POINTS_PER_DRAW) / POINTS_PER_DRAW) * 100;
  const canDraw = available >= POINTS_PER_DRAW;

  if (activeSets.length === 0) {
    return <EmptyState text="後台目前還沒有上架扭蛋系列，等等看吧" />;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 14, paddingTop: 2 }}>
      <div style={{ textAlign: "center", marginBottom: -8, marginTop: -4 }}>
        <p style={{ ...styles.sectionTitle, fontSize: 18, fontWeight: 800, lineHeight: 1.25, margin: "0 0 4px" }}>目前上架系列</p>
        <div style={{ display: "flex", flexDirection: "column", gap: 0, marginTop: 0 }}>
          {activeSets.map((set) => {
            const found = collection.some((c) => c.setId === set.id);
            return (
              <p key={set.id} style={{ color: "var(--pink-text)", fontWeight: 700, fontSize: 13, lineHeight: 1.3, margin: 0 }}>
                {found ? set.name : "？？？系列"}
              </p>
            );
          })}
        </div>
      </div>

      <img
        src={`${import.meta.env.BASE_URL}machine.png`}
        alt="扭蛋機"
        style={{ height: 255, width: "auto", maxWidth: "100%", objectFit: "contain", display: "block" }}
      />

      <div style={{ width: "100%" }}>
        <div style={styles.progressTrack}>
          <div style={{ ...styles.progressFill, width: `${available >= POINTS_PER_DRAW ? 100 : pct}%` }} />
        </div>
        <p style={{ textAlign: "center", color: "var(--text-muted)", fontSize: 13, marginTop: 8 }}>
          {available >= POINTS_PER_DRAW
            ? `可以轉 ${readyDraws} 次扭蛋囉！`
            : `有${POINTS_PER_DRAW}點好棒點就能轉1次扭蛋喔！`}
        </p>
      </div>

      <button onClick={() => onDraw(activeSets)} disabled={!canDraw || drawing} style={styles.drawBtn}>
        <Sparkles size={18} /> 轉扭蛋
      </button>

    </div>
  );
}

/* 半透明兩截式扭蛋殼：上半透明玻璃感、下半糖果色，中間一圈接縫與兩側小卡榫 */
function CapsuleIcon({ size = 44, color = "var(--pink)", glow = false, style }) {
  const seam = Math.max(2, size * 0.07);
  const flange = size * 0.16;
  return (
    <div
      style={{
        width: size,
        height: size,
        borderRadius: "50%",
        position: "relative",
        overflow: "hidden",
        background: `linear-gradient(to bottom, rgba(255,255,255,0.75) 0%, rgba(255,255,255,0.4) 47%, ${color} 53%, ${color} 100%)`,
        border: "1px solid rgba(64,42,77,0.22)",
        boxShadow: glow ? "0 0 10px rgba(255,209,102,0.65)" : "none",
        flexShrink: 0,
        ...style,
      }}
    >
      <div style={{ position: "absolute", top: "47%", left: -2, right: -2, height: seam, background: "rgba(64,42,77,0.22)" }} />
      <div style={{ position: "absolute", top: "42%", left: -flange * 0.3, width: flange, height: flange, borderRadius: 3, background: "rgba(255,255,255,0.55)", border: "1px solid rgba(64,42,77,0.2)" }} />
      <div style={{ position: "absolute", top: "42%", right: -flange * 0.3, width: flange, height: flange, borderRadius: 3, background: "rgba(255,255,255,0.55)", border: "1px solid rgba(64,42,77,0.2)" }} />
      <div style={{ position: "absolute", top: "12%", left: "16%", width: "30%", height: "22%", borderRadius: "50%", background: "rgba(255,255,255,0.8)", filter: "blur(1px)" }} />
    </div>
  );
}

/* 玻璃球內堆滿的扭蛋（位置單位 px，球體 188x174） */
const DOME_PILE = [
  [50, 40], [83, 40], [116, 40],
  [34, 72], [67, 72], [100, 72], [133, 72],
  [14, 104], [47, 104], [80, 104], [113, 104], [146, 104],
  [28, 134], [61, 134], [94, 134], [127, 134],
];
const DOME_BALL_COLORS = ["var(--pink)", "#FFFFFF", "var(--teal)", "#FFFFFF", "var(--pink)", "var(--gold)", "#FFFFFF", "var(--teal)"];

/* 圓形玻璃球扭蛋機：投幣頂蓋 + 玻璃球 + 金屬收口 + 粉色機身與轉盤 */
function MachineGraphic({ items }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <div
        style={{
          width: 52,
          height: 15,
          borderRadius: "50% / 60%",
          background: "linear-gradient(180deg,#F5F2F7,#C9C2D2)",
          border: "1px solid rgba(64,42,77,0.25)",
          marginBottom: -5,
          zIndex: 2,
        }}
      />
      <div
        style={{
          width: 188,
          height: 174,
          borderRadius: "50%",
          background: "linear-gradient(160deg, rgba(255,255,255,0.85), rgba(255,255,255,0.45) 45%, rgba(255,255,255,0.28))",
          border: "2px solid rgba(64,42,77,0.2)",
          position: "relative",
          overflow: "hidden",
          boxShadow: "inset -12px -16px 24px rgba(64,42,77,0.08), inset 8px 10px 16px rgba(255,255,255,0.7)",
        }}
      >
        {DOME_PILE.map(([left, top], i) => (
          <CapsuleIcon
            key={i}
            size={34}
            color={DOME_BALL_COLORS[i % DOME_BALL_COLORS.length]}
            glow={i === 5 && !!(items && items.some((it) => it.isSpecial))}
            style={{ position: "absolute", left, top, animation: "floatCapsule 2.6s ease-in-out infinite", animationDelay: `${(i % 5) * -0.5}s` }}
          />
        ))}
        <div style={{ position: "absolute", top: 8, left: 22, width: 24, height: 88, background: "rgba(255,255,255,0.45)", borderRadius: 20, transform: "rotate(14deg)", filter: "blur(2px)" }} />
      </div>
      <div
        style={{
          width: 148,
          height: 13,
          borderRadius: 6,
          background: "linear-gradient(180deg,#EAE5EE,#B9B1C4)",
          border: "1px solid rgba(64,42,77,0.25)",
          marginTop: -7,
          zIndex: 2,
        }}
      />
      <div
        style={{
          width: 118,
          minHeight: 84,
          background: "var(--pink)",
          borderRadius: "0 0 16px 16px",
          marginTop: -2,
          border: "1px solid rgba(64,42,77,0.2)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 9,
          padding: "10px 0",
        }}
      >
        <div
          style={{
            width: 32,
            height: 32,
            borderRadius: "50%",
            background: "linear-gradient(145deg,#F3EFF5,#B0A7BF)",
            border: "1px solid rgba(64,42,77,0.3)",
            position: "relative",
          }}
        >
          <div style={{ position: "absolute", top: "50%", left: "100%", width: 15, height: 7, background: "#B0A7BF", borderRadius: 3, transform: "translateY(-50%)" }} />
        </div>
        <div style={{ width: 38, height: 9, background: "rgba(64,42,77,0.35)", borderRadius: 3 }} />
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Reveal Modal                                                        */
/* ------------------------------------------------------------------ */

function RevealModal({ reveal, onClose }) {
  const { phase, item, setName } = reveal;
  return (
    <div style={styles.modalOverlay}>
      <div style={styles.modalCard}>
        {phase === "shaking" ? (
          <>
            <CapsuleIcon size={72} color="var(--pink)" style={{ animation: "shakeCapsule 0.5s ease-in-out infinite" }} />
            <p style={{ color: "var(--text-muted)", marginTop: 18, fontSize: 14 }}>扭蛋轉呀轉…</p>
          </>
        ) : (
          <>
            <p style={{ color: "var(--text-muted)", fontSize: 12.5, marginBottom: 4 }}>{setName}</p>
            {item.isSpecial && <p style={styles.limitedBadge}>限定隱藏款</p>}
            {item.image ? (
              <img src={item.image} alt={item.name} style={item.isSpecial ? styles.resultImageSpecial : styles.resultImage} />
            ) : (
              <div style={item.isSpecial ? styles.resultEmojiSpecial : styles.resultEmoji}>{item.emoji}</div>
            )}
            <p style={styles.resultName}>{item.name}</p>
            {item.description && <p style={styles.resultDesc}>{item.description}</p>}
            <button onClick={onClose} style={styles.primaryBtn}>
              收進扭蛋收藏
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Collection Tab                                                      */
/* ------------------------------------------------------------------ */

/* 全螢幕看圖：雙指縮放、單指拖曳、雙擊放大/還原、滑鼠滾輪縮放 */
function ImageViewer({ src, alt, onClose }) {
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const imgRef = useState(() => ({ current: null }))[0];
  const gest = useState(() => ({ pts: new Map(), startDist: 0, startS: 1, moved: false, lastTap: 0 }))[0];
  const MAX_S = 6;

  const clampView = (v) => {
    const el = imgRef.current;
    const w = el ? el.offsetWidth : 300;
    const h = el ? el.offsetHeight : 300;
    const s = Math.min(MAX_S, Math.max(1, v.s));
    const mx = Math.max(0, (w * s - window.innerWidth) / 2) + (s > 1 ? 40 : 0);
    const my = Math.max(0, (h * s - window.innerHeight) / 2) + (s > 1 ? 40 : 0);
    return { s, x: s === 1 ? 0 : Math.max(-mx, Math.min(mx, v.x)), y: s === 1 ? 0 : Math.max(-my, Math.min(my, v.y)) };
  };
  const dist = () => {
    const [a, b] = [...gest.pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };

  const down = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    gest.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    gest.moved = false;
    if (gest.pts.size === 2) {
      gest.startDist = dist();
      gest.startS = view.s;
    }
  };
  const move = (e) => {
    const prev = gest.pts.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (gest.pts.size === 2) {
      gest.pts.set(e.pointerId, cur);
      const d = dist();
      gest.moved = true;
      if (gest.startDist > 0) setView((v) => clampView({ ...v, s: gest.startS * (d / gest.startDist) }));
    } else {
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      if (Math.abs(dx) + Math.abs(dy) > 2) gest.moved = true;
      gest.pts.set(e.pointerId, cur);
      setView((v) => (v.s > 1 ? clampView({ ...v, x: v.x + dx, y: v.y + dy }) : v));
    }
  };
  const up = (e) => {
    const wasSingle = gest.pts.size === 1;
    gest.pts.delete(e.pointerId);
    if (wasSingle && !gest.moved) {
      const now = Date.now();
      if (now - gest.lastTap < 300) {
        setView((v) => (v.s > 1 ? { s: 1, x: 0, y: 0 } : clampView({ s: 2.5, x: 0, y: 0 })));
        gest.lastTap = 0;
      } else gest.lastTap = now;
    }
    if (gest.pts.size === 1) gest.startS = view.s;
  };
  const zoomBy = (f) => setView((v) => clampView({ ...v, s: v.s * f }));

  const ctrlBtn = { width: 44, height: 44, borderRadius: 22, border: "none", background: "rgba(255,255,255,0.9)", color: "#3B2A7A", fontSize: 22, fontWeight: 700, cursor: "pointer" };

  return (
    <div
      style={{ position: "fixed", top: 0, left: 0, right: 0, bottom: 0, height: "100%", zIndex: 1000, background: "rgba(20,12,28,0.94)", display: "flex", alignItems: "center", justifyContent: "center", touchAction: "none", overflow: "hidden" }}
      onClick={(e) => e.target === e.currentTarget && view.s === 1 && onClose()}
      onWheel={(e) => zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15)}
    >
      <img
        ref={(el) => (imgRef.current = el)}
        src={src}
        alt={alt}
        draggable={false}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        style={{
          maxWidth: "100%",
          maxHeight: "calc(100% - 150px)",
          objectFit: "contain",
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
          transition: gest.pts.size ? "none" : "transform 0.18s ease",
          touchAction: "none",
          userSelect: "none",
          WebkitUserSelect: "none",
          cursor: view.s > 1 ? "grab" : "zoom-in",
        }}
      />
      <button aria-label="關閉" onClick={onClose} style={{ ...ctrlBtn, position: "absolute", top: "calc(env(safe-area-inset-top) + 14px)", right: 14, width: 40, height: 40, fontSize: 18 }}>
        ✕
      </button>
      <div style={{ position: "absolute", bottom: "calc(env(safe-area-inset-bottom) + 22px)", left: 0, right: 0, display: "flex", justifyContent: "center", alignItems: "center", gap: 12 }}>
        <button aria-label="縮小" style={ctrlBtn} onClick={() => zoomBy(1 / 1.4)}>−</button>
        <button style={{ ...ctrlBtn, width: "auto", padding: "0 16px", fontSize: 14 }} onClick={() => setView({ s: 1, x: 0, y: 0 })}>
          {Math.round(view.s * 100)}%
        </button>
        <button aria-label="放大" style={ctrlBtn} onClick={() => zoomBy(1.4)}>＋</button>
      </div>
      {view.s === 1 && (
        <p style={{ position: "absolute", top: "calc(env(safe-area-inset-top) + 24px)", left: 0, right: 0, textAlign: "center", color: "rgba(255,255,255,0.7)", fontSize: 12, pointerEvents: "none" }}>
          雙指或點兩下可以放大
        </p>
      )}
    </div>
  );
}

function CollectionTab({ gachaSets, collection }) {
  const [selected, setSelected] = useState(null); // {item, setName, count}
  const [viewerSrc, setViewerSrc] = useState(null);

  // 還沒抽到任何一顆的系列完全不顯示，抽到之後才會出現
  const visibleSets = gachaSets.filter((set) => collection.some((c) => c.setId === set.id));
  const totalOwned = collection.length;
  if (visibleSets.length === 0) {
    return <EmptyState text="還沒有抽到任何扭蛋，去轉一顆吧！" />;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
        <p style={styles.sectionTitle}>扭蛋收藏</p>
        <p style={{ color: "var(--text-muted)", fontSize: 12.5 }}>共抽中 {totalOwned} 顆</p>
      </div>
      {visibleSets.map((set) => {
        const owned = collection.filter((c) => c.setId === set.id);
        const countFor = (itemId) => owned.filter((o) => o.itemId === itemId).length;
        return (
          <section key={set.id} style={styles.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
              <p style={{ fontWeight: 700, fontSize: 15.5 }}>{set.name}</p>
              {set.active && <span style={styles.activeTag}>上架中</span>}
            </div>
            <div style={styles.grid6}>
              {set.items.map((it) => {
                const c = countFor(it.id);
                const owned6 = c > 0;
                return (
                  <button
                    key={it.id}
                    onClick={() => owned6 && setSelected({ item: it, setName: set.name, count: c })}
                    style={{
                      ...styles.slot,
                      ...(it.isSpecial ? styles.slotSpecial : {}),
                      ...(owned6 ? {} : styles.slotLocked),
                      cursor: owned6 ? "pointer" : "default",
                    }}
                  >
                    {it.isSpecial && <span style={styles.slotRibbon}>限定</span>}
                    {owned6 ? (
                      it.image ? (
                        <img src={it.image} alt={it.name} style={styles.slotImage} />
                      ) : (
                        <span style={{ fontSize: 26 }}>{it.emoji}</span>
                      )
                    ) : (
                      <Lock size={18} color="var(--text-muted)" />
                    )}
                    <span style={styles.slotName}>{owned6 ? it.name : "尚未抽到"}</span>
                    {c > 0 && <span style={styles.slotCount}>x{c}</span>}
                  </button>
                );
              })}
            </div>
          </section>
        );
      })}

      {selected && createPortal(
        <div style={{ ...vars, color: "var(--text)", fontFamily: "'Noto Sans TC', sans-serif", position: "fixed", top: 0, left: 0, right: 0, bottom: 0, zIndex: 900, background: "var(--surface)", display: "flex", justifyContent: "center" }} onClick={() => setSelected(null)}>
          <div style={styles.detailCard} onClick={(e) => e.stopPropagation()}>
            <button aria-label="關閉" style={styles.detailClose} onClick={() => setSelected(null)}>
              <X size={16} color="var(--text-muted)" />
            </button>
            <p style={{ color: "var(--text-muted)", fontSize: 12.5, marginBottom: 4 }}>{selected.setName}</p>
            {selected.item.isSpecial && <p style={styles.limitedBadge}>限定隱藏款</p>}
            {selected.item.image ? (
              <>
              <img
                src={selected.item.image}
                alt={selected.item.name}
                onClick={() => setViewerSrc(selected.item.image)}
                style={{
                  width: "100%",
                  height: "auto",
                  maxHeight: "52%",
                  objectFit: "contain",
                  borderRadius: 20,
                  marginBottom: 6,
                  cursor: "zoom-in",
                  border: selected.item.isSpecial ? "2px solid var(--gold)" : "1px solid var(--border)",
                  boxShadow: selected.item.isSpecial ? "0 0 20px rgba(255,200,75,0.55)" : "none",
                }}
              />
              <p style={{ fontSize: 11.5, color: "var(--text-muted)", marginBottom: 10 }}>點圖片可以放大觀看</p>
              </>
            ) : (
              <div style={selected.item.isSpecial ? styles.resultEmojiSpecial : styles.resultEmoji}>
                {selected.item.emoji}
              </div>
            )}
            <p style={styles.resultName}>{selected.item.name}</p>
            <p style={styles.resultDesc}>{selected.item.description || "這顆扭蛋還沒有寫敘述。"}</p>
            <span style={styles.detailCount}>擁有 x{selected.count}</span>
          </div>
        </div>,
        document.body
      )}
      {viewerSrc && createPortal(<ImageViewer src={viewerSrc} alt={selected ? selected.item.name : ""} onClose={() => setViewerSrc(null)} />, document.body)}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/*  Admin Panel                                                         */
/* ------------------------------------------------------------------ */

const blankItem = (weight) => ({ name: "", description: "", emoji: "🎁", image: null, weight });

function AdminPanel({ onMoveSet, tasks, onSaveTasks, onOpenPlayers, gachaSets, onClose, onSignOut, onAddSet, onUpdateSet, onToggleActive, onDeleteSet }) {
  const [editingId, setEditingId] = useState(null); // null = 新增模式
  const [name, setName] = useState("");
  const [setWeight, setSetWeight] = useState(DEFAULT_SET_WEIGHT);
  const [normals, setNormals] = useState([
    blankItem(DEFAULT_WEIGHT_NORMAL),
    blankItem(DEFAULT_WEIGHT_NORMAL),
    blankItem(DEFAULT_WEIGHT_NORMAL),
    blankItem(DEFAULT_WEIGHT_NORMAL),
    blankItem(DEFAULT_WEIGHT_NORMAL),
  ]);
  const [special, setSpecial] = useState({ ...blankItem(DEFAULT_WEIGHT_SPECIAL), emoji: "✨" });
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setSetWeight(DEFAULT_SET_WEIGHT);
    setNormals([
      blankItem(DEFAULT_WEIGHT_NORMAL),
      blankItem(DEFAULT_WEIGHT_NORMAL),
      blankItem(DEFAULT_WEIGHT_NORMAL),
      blankItem(DEFAULT_WEIGHT_NORMAL),
      blankItem(DEFAULT_WEIGHT_NORMAL),
    ]);
    setSpecial({ ...blankItem(DEFAULT_WEIGHT_SPECIAL), emoji: "✨" });
  };

  const startEdit = (set) => {
    setEditingId(set.id);
    setName(set.name);
    setSetWeight(setWeightOf(set));
    setNormals(
      set.items
        .filter((it) => !it.isSpecial)
        .map((it) => ({ name: it.name, description: it.description || "", emoji: it.emoji, image: it.image || null, weight: itemWeight(it) }))
    );
    const sp = set.items.find((it) => it.isSpecial);
    if (sp) setSpecial({ name: sp.name, description: sp.description || "", emoji: sp.emoji, image: sp.image || null, weight: itemWeight(sp) });
    window.scrollTo?.({ top: 0 });
  };

  const updateNormal = (i, field, value) => {
    setNormals((prev) => prev.map((n, idx) => (idx === i ? { ...n, [field]: value } : n)));
  };

  const totalWeight = normals.reduce((s, n) => s + (Number(n.weight) || 0), 0) + (Number(special.weight) || 0);
  const pctOf = (w) => (totalWeight > 0 ? ((Number(w) || 0) / totalWeight) * 100 : 0);

  // 這個系列在「所有上架中系列」裡被抽到的機率（新系列上架後就算進去；編輯中的系列用表單裡的新數字）
  const activeOthers = gachaSets.filter((x) => x.active && x.id !== editingId);
  const editedIsActive = !editingId || !!gachaSets.find((x) => x.id === editingId)?.active;
  const myW = Number(setWeight) > 0 ? Number(setWeight) : 0;
  const poolTotal = activeOthers.reduce((a, x) => a + setWeightOf(x), 0) + (editedIsActive ? myW : 0);
  const mySetPct = editedIsActive && poolTotal > 0 ? (myW / poolTotal) * 100 : 0;
  const activeTotal = gachaSets.filter((x) => x.active).reduce((a, x) => a + setWeightOf(x), 0);

  const valid =
    name.trim() && special.name.trim() && special.emoji.trim() && normals.every((n) => n.name.trim() && n.emoji.trim());

  const submit = () => {
    if (!valid) return;
    const ok = editingId
      ? onUpdateSet(editingId, name.trim(), normals, special, setWeight)
      : onAddSet(name.trim(), normals, special, setWeight);
    if (ok !== false) resetForm();
  };

  const handleImagePick = async (e, isSpecialItem, i) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const dataUrl = await fileToCompressedDataUrl(file);
      if (isSpecialItem) setSpecial((s) => ({ ...s, image: dataUrl }));
      else updateNormal(i, "image", dataUrl);
    } catch {
      /* 圖片處理失敗就維持原狀，使用者可重新選擇 */
    }
  };

  const renderItemCard = (data, isSpecialItem, i) => (
    <div style={{ ...styles.itemCard, ...(isSpecialItem ? styles.itemCardSpecial : {}) }}>
      <div style={styles.itemCardTop}>
        <label style={styles.imageUploadBtn}>
          {data.image ? (
            <img src={data.image} alt="" style={styles.imageUploadPreview} />
          ) : (
            <>
              <ImageIcon size={18} color="var(--text-muted)" />
              <span style={{ fontSize: 9.5, color: "var(--text-muted)" }}>上傳圖片</span>
            </>
          )}
          <input type="file" accept="image/*" hidden onChange={(e) => handleImagePick(e, isSpecialItem, i)} />
        </label>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 6 }}>
          <div style={{ display: "flex", gap: 6 }}>
            <input
              value={data.emoji}
              onChange={(e) => (isSpecialItem ? setSpecial((s) => ({ ...s, emoji: e.target.value })) : updateNormal(i, "emoji", e.target.value))}
              placeholder="emoji"
              maxLength={4}
              style={styles.emojiInput}
            />
            <input
              value={data.name}
              onChange={(e) => (isSpecialItem ? setSpecial((s) => ({ ...s, name: e.target.value })) : updateNormal(i, "name", e.target.value))}
              placeholder={isSpecialItem ? "限定款名稱" : `一般款 ${i + 1} 名稱`}
              style={styles.itemNameInput}
            />
          </div>
          {data.image && (
            <button
              type="button"
              style={styles.removeImageBtn}
              onClick={() => (isSpecialItem ? setSpecial((s) => ({ ...s, image: null })) : updateNormal(i, "image", null))}
            >
              移除圖片，改用 emoji
            </button>
          )}
        </div>
      </div>
      <input
        value={data.description}
        onChange={(e) => (isSpecialItem ? setSpecial((s) => ({ ...s, description: e.target.value })) : updateNormal(i, "description", e.target.value))}
        placeholder="敘述（抽到後會顯示給玩家看）"
        style={{ ...styles.textInput, marginTop: 8 }}
      />
      <div style={styles.weightRow}>
        <span style={styles.miniLabel}>出現比例</span>
        <input
          type="number"
          min="0"
          value={data.weight}
          onChange={(e) => (isSpecialItem ? setSpecial((s) => ({ ...s, weight: e.target.value })) : updateNormal(i, "weight", e.target.value))}
          style={styles.weightInput}
        />
        <span style={{ fontSize: 11.5, color: isSpecialItem ? "var(--gold-text)" : "var(--pink-text)", fontWeight: 700 }}>
          ≈ {pctOf(data.weight).toFixed(1)}%
        </span>
      </div>
    </div>
  );

  return (
    <div style={styles.modalOverlay}>
      <div style={styles.adminSheet}>
        <div style={styles.adminHeader}>
          <p style={{ fontWeight: 700, fontSize: 16 }}>後台管理</p>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button style={styles.smallGhostBtn} onClick={onOpenPlayers}>
              玩家
            </button>
            <button style={styles.smallGhostBtn} onClick={onSignOut}>
              登出
            </button>
            <button
              onClick={() => {
                resetForm();
                onClose();
              }}
              style={styles.iconBtn}
            >
              <X size={18} color="var(--text-muted)" />
            </button>
          </div>
        </div>

        <div style={styles.adminBody}>
          <section style={styles.card}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
              <p style={styles.cardLabel}>{editingId ? "編輯扭蛋系列" : "上架新的扭蛋系列"}</p>
              {editingId && (
                <button style={styles.smallGhostBtn} onClick={resetForm}>
                  取消編輯
                </button>
              )}
            </div>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="系列名稱，例如：夏日海洋扭蛋" style={styles.textInput} />

            <div style={{ ...styles.weightRow, marginTop: 12 }}>
              <span style={{ ...styles.miniLabel, flex: 1 }}>這個系列被抽到的比重</span>
              <input
                type="number"
                min="1"
                value={setWeight}
                onChange={(e) => setSetWeight(e.target.value)}
                style={styles.weightInput}
              />
              <span style={{ fontSize: 11.5, color: "var(--pink-text)", fontWeight: 700, minWidth: 48 }}>
                {editedIsActive ? `≈ ${mySetPct.toFixed(1)}%` : "未上架"}
              </span>
            </div>
            <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
              數字越大越容易被抽到，會跟其他上架中的系列一起換算成機率（預設 {DEFAULT_SET_WEIGHT}）
            </p>

            <p style={{ ...styles.miniLabel, marginTop: 14, marginBottom: 8 }}>固定內容（5 顆）</p>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {normals.map((n, i) => (
                <div key={i}>{renderItemCard(n, false, i)}</div>
              ))}
            </div>

            <p style={{ ...styles.miniLabel, marginTop: 16, marginBottom: 8, color: "var(--gold-text)" }}>限定隱藏款（1 顆，可設定較低比例）</p>
            {renderItemCard(special, true, -1)}

            <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 10 }}>
              目前總比例 {totalWeight || 0}，系統會自動依比例換算成機率，不需要湊成 100
            </p>

            <button onClick={submit} disabled={!valid} style={{ ...styles.primaryBtn, width: "100%", marginTop: 14 }}>
              {editingId ? "儲存變更" : "上架這個系列"}
            </button>
          </section>

          <section>
            <p style={{ ...styles.sectionTitle, marginBottom: 8 }}>已上架系列</p>
            {gachaSets.length === 0 ? (
              <EmptyState text="目前沒有任何系列" />
            ) : (
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {gachaSets.map((s) => (
                  <div key={s.id} style={styles.setRow}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.name}</p>
                      <p style={{ color: "var(--text-muted)", fontSize: 11.5 }}>{formatDate(s.createdAt)} 上架 · 6 顆 · 比重 {setWeightOf(s)}{s.active && activeTotal > 0 ? `（≈ ${((setWeightOf(s) / activeTotal) * 100).toFixed(1)}%）` : ""}</p>
                    </div>
                    <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
                      {s.active ? (
                        <>
                          <span style={styles.activeTag}>上架中</span>
                          <button style={styles.smallGhostBtn} onClick={() => onToggleActive(s.id)}>
                            下架
                          </button>
                        </>
                      ) : (
                        <button style={styles.smallGhostBtn} onClick={() => onToggleActive(s.id)}>
                          上架
                        </button>
                      )}
                      <button aria-label="編輯系列" style={styles.recordDeleteBtn} onClick={() => startEdit(s)}>
                        <Pencil size={14} />
                      </button>
                      {confirmDeleteId === s.id ? (
                        <div style={{ display: "flex", gap: 4 }}>
                          <button
                            style={styles.smallDangerBtn}
                            onClick={() => {
                              onDeleteSet(s.id);
                              setConfirmDeleteId(null);
                            }}
                          >
                            確定
                          </button>
                          <button style={styles.smallGhostBtn} onClick={() => setConfirmDeleteId(null)}>
                            取消
                          </button>
                        </div>
                      ) : (
                        <button aria-label="刪除系列" style={styles.recordDeleteBtn} onClick={() => setConfirmDeleteId(s.id)}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {gachaSets.length > 1 && (
            <section style={styles.card}>
              <p style={styles.cardLabel}>收藏頁的系列順序</p>
              <p style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 10 }}>
                用箭頭調整，越上面的系列在玩家的收藏頁越前面。
              </p>
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {gachaSets.map((s, i) => (
                  <div key={s.id} style={styles.setRow}>
                    <span style={{ fontSize: 12, color: "var(--text-muted)", width: 18 }}>{i + 1}</span>
                    <p style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 14, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.name}</p>
                    <button aria-label="往上移" disabled={i === 0} style={{ ...styles.recordDeleteBtn, opacity: i === 0 ? 0.35 : 1 }} onClick={() => onMoveSet(s.id, -1)}>
                      ▲
                    </button>
                    <button aria-label="往下移" disabled={i === gachaSets.length - 1} style={{ ...styles.recordDeleteBtn, opacity: i === gachaSets.length - 1 ? 0.35 : 1 }} onClick={() => onMoveSet(s.id, 1)}>
                      ▼
                    </button>
                  </div>
                ))}
              </div>
            </section>
          )}

          <TasksEditor tasks={tasks} onSave={onSaveTasks} />
        </div>
      </div>
    </div>
  );
}

function TasksEditor({ tasks, onSave }) {
  const [rows, setRows] = useState(() => tasks.map((t) => ({ ...t })));
  const [dirty, setDirty] = useState(false);
  const [saved, setSaved] = useState(false);
  const key = JSON.stringify(tasks);
  useEffect(() => {
    if (!dirty) setRows(tasks.map((t) => ({ ...t })));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const edit = (i, field, v) => {
    setRows((r) => r.map((x, idx) => (idx === i ? { ...x, [field]: v } : x)));
    setDirty(true);
    setSaved(false);
  };
  const clean = rows
    .map((r) => ({ name: String(r.name || "").trim(), points: Math.max(1, Math.round(Number(r.points) || 1)) }))
    .filter((r) => r.name);
  const save = () => {
    onSave(clean);
    setRows(clean);
    setDirty(false);
    setSaved(true);
  };

  return (
    <section style={styles.card}>
      <p style={styles.cardLabel}>記點項目（下拉選單）</p>
      <p style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 10 }}>
        玩家在記錄頁選「選擇項目」時看到的清單，每項可以設定得到幾點。
      </p>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {rows.map((r, i) => (
          <div key={i} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <input value={r.name} onChange={(e) => edit(i, "name", e.target.value)} placeholder="事項名稱" style={{ ...styles.textInput, flex: 1, minWidth: 0 }} />
            <input
              type="number"
              min="1"
              value={r.points}
              onChange={(e) => edit(i, "points", e.target.value)}
              style={styles.weightInput}
              aria-label="點數"
            />
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>點</span>
            <button
              aria-label="刪除項目"
              style={styles.recordDeleteBtn}
              onClick={() => {
                setRows((x) => x.filter((_, idx) => idx !== i));
                setDirty(true);
                setSaved(false);
              }}
            >
              <Trash2 size={14} />
            </button>
          </div>
        ))}
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12, alignItems: "center" }}>
        <button
          style={styles.smallGhostBtn}
          onClick={() => {
            setRows((x) => [...x, { name: "", points: 1 }]);
            setDirty(true);
            setSaved(false);
          }}
        >
          ＋ 新增項目
        </button>
        <button onClick={save} disabled={!dirty} style={{ ...styles.primaryBtn, flex: 1, opacity: dirty ? 1 : 0.5 }}>
          儲存項目
        </button>
      </div>
      {saved && <p style={{ fontSize: 11.5, color: "var(--teal-text)", marginTop: 6 }}>已儲存</p>}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/*  Small pieces                                                        */
/* ------------------------------------------------------------------ */

function LoginScreen({ onSignIn }) {
  return (
    <div style={styles.appShell}>
      <FontStyle />
      <div style={{ ...styles.center, height: "100%", padding: 30, textAlign: "center", gap: 14 }}>
        <div style={{ ...styles.mascot, zoom: 2 }}>
          <div style={styles.mascotTop} />
          <div style={styles.mascotBottom} />
        </div>
        <h1 style={{ ...styles.title, fontSize: 24 }}>好棒集點簿</h1>
        <p style={{ fontSize: 14, lineHeight: 1.8, color: "var(--text-muted)" }}>
          登入後，你的好棒點和收藏
          <br />
          會存在雲端，換手機也不會不見
        </p>
        <button style={{ ...styles.primaryBtn, flex: "none", padding: "13px 26px", marginTop: 6 }} onClick={onSignIn}>
          用 Google 登入
        </button>
      </div>
    </div>
  );
}

function PlayersPanel({ onBack }) {
  const [players, setPlayers] = useState(null);
  const [err, setErr] = useState(false);
  const [openId, setOpenId] = useState(null);
  useEffect(() => subscribeAllProfiles(setPlayers, () => setErr(true)), []);
  const list = (players || []).slice().sort((a, b) => (b.lastSeenMs || 0) - (a.lastSeenMs || 0));
  const fmt = (ms) => (ms ? new Date(ms).toLocaleString("zh-TW", { hour12: false }) : "—");
  return (
    <div style={styles.modalOverlay}>
      <div style={styles.adminSheet}>
        <div style={styles.adminHeader}>
          <p style={{ fontWeight: 700, fontSize: 16 }}>玩家（{list.length}）</p>
          <button style={styles.smallGhostBtn} onClick={onBack}>返回後台</button>
        </div>
        <div style={styles.adminBody}>
          {err ? (
            <EmptyState text="讀取失敗，請確認規則已更新" />
          ) : players === null ? (
            <EmptyState text="載入中…" />
          ) : list.length === 0 ? (
            <EmptyState text="還沒有玩家登入過" />
          ) : (
            list.map((p) => {
              const earned = (p.records || []).reduce((s, r) => s + r.points, 0);
              const avail = earned - (p.drawCount || 0) * POINTS_PER_DRAW;
              const open = openId === p.uid;
              return (
                <section key={p.uid} style={styles.card}>
                  <div onClick={() => setOpenId(open ? null : p.uid)} style={{ cursor: "pointer" }}>
                    <p style={{ fontWeight: 700, fontSize: 14 }}>{p.name || p.email}</p>
                    <p style={{ fontSize: 11, color: "var(--text-muted)" }}>{p.email}</p>
                    <p style={{ fontSize: 12, marginTop: 6, lineHeight: 1.7 }}>
                      目前 {avail} 點 ・ 累積 {earned} 點 ・ 抽過 {p.drawCount || 0} 次 ・ 收藏 {(p.collection || []).length} 個
                    </p>
                    <p style={{ fontSize: 11, color: "var(--text-muted)" }}>最後上線：{fmt(p.lastSeenMs)}</p>
                  </div>
                  {open && (
                    <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.7 }}>
                      <p style={styles.miniLabel}>最近記錄</p>
                      {(p.records || []).slice(0, 15).map((r) => (
                        <p key={r.id}>{formatDate(r.date)}　{r.reason}　+{r.points}</p>
                      ))}
                      <p style={{ ...styles.miniLabel, marginTop: 8 }}>收藏</p>
                      <p>
                        {(p.collection || []).length === 0
                          ? "還沒有"
                          : (p.collection || []).slice(0, 30).map((c) => `${c.itemEmoji || ""}${c.itemName}`).join("、")}
                      </p>
                    </div>
                  )}
                </section>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

function TabButton({ icon: Icon, label, active, onClick }) {
  return (
    <button onClick={onClick} style={{ ...styles.tabBtn, ...(active ? styles.tabBtnActive : {}) }}>
      <Icon size={20} color={active ? "var(--pink-text)" : "var(--text-muted)"} />
      <span style={{ color: active ? "var(--pink-text)" : "var(--text-muted)", fontSize: 11 }}>{label}</span>
    </button>
  );
}

function EmptyState({ text }) {
  return (
    <div style={styles.emptyState}>
      <p style={{ color: "var(--text-muted)", fontSize: 13.5 }}>{text}</p>
    </div>
  );
}

function FontStyle() {
  return (
    <style>{`
      @import url('https://fonts.googleapis.com/css2?family=Baloo+2:wght@600;800&family=Noto+Sans+TC:wght@400;500;700;900&display=swap');
      * { box-sizing: border-box; }
      @keyframes shakeCapsule {
        0%, 100% { transform: translateX(0) rotate(0deg); }
        20% { transform: translateX(-6px) rotate(-8deg); }
        40% { transform: translateX(6px) rotate(8deg); }
        60% { transform: translateX(-6px) rotate(-6deg); }
        80% { transform: translateX(6px) rotate(6deg); }
      }
      @keyframes popIn {
        0% { transform: scale(0.5); opacity: 0; }
        70% { transform: scale(1.08); opacity: 1; }
        100% { transform: scale(1); }
      }
      @keyframes floatCapsule {
        0%, 100% { transform: translateY(0); }
        50% { transform: translateY(-4px); }
      }
      @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
      @keyframes spin { to { transform: rotate(360deg); } }
    `}</style>
  );
}

/* ------------------------------------------------------------------ */
/*  Styles (colors via CSS variables set on root wrapper)              */
/* ------------------------------------------------------------------ */

const vars = {
  "--bg": "#F4EEFF",
  "--surface": "#FFFFFF",
  "--surface-2": "#E8E0FA",
  "--text": "#3B2A7A",
  "--text-muted": "#74689F",
  "--pink": "#FFD84D",
  "--pink-text": "#6D4AE0",
  "--teal": "#4FD9B0",
  "--teal-text": "#0E8F72",
  "--gold": "#FFD166",
  "--gold-text": "#B8860B",
  "--limited": "#9A3FE0",
  "--border": "#DDD3F4",
};

const styles = {
  appShell: {
    ...vars,
    background: "var(--bg)",
    color: "var(--text)",
    fontFamily: "'Noto Sans TC', sans-serif",
    position: "fixed",
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
    display: "flex",
    flexDirection: "column",
    maxWidth: 420,
    margin: "0 auto",
    overflow: "hidden",
  },
  center: { display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" },
  loadingCapsule: {
    width: 40,
    height: 40,
    borderRadius: "50%",
    border: "4px solid var(--surface-2)",
    borderTopColor: "var(--pink)",
    animation: "spin 0.8s linear infinite",
  },
  header: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    padding: "14px 12px 12px",gap: 6,
    borderBottom: "1px solid var(--border)",
    flexShrink: 0,
  },
  mascot: { width: 30, height: 30, position: "relative", flexShrink: 0 },
  mascotTop: { position: "absolute", top: 0, width: 30, height: 16, background: "var(--pink)", borderRadius: "15px 15px 0 0" },
  mascotBottom: { position: "absolute", bottom: 0, width: 30, height: 16, background: "var(--teal)", borderRadius: "0 0 15px 15px" },
  title: { whiteSpace: "nowrap", fontFamily: "'Noto Sans TC', sans-serif", fontWeight: 900, fontSize: 16.5, lineHeight: 1.1, margin: 0 },
  subtitle: { whiteSpace: "nowrap", color: "var(--text-muted)", fontSize: 10.5, margin: "2px 0 0" },
  pointPill: { flexShrink: 0, whiteSpace: "nowrap", display: "flex", alignItems: "baseline", gap: 4, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 999, padding: "5px 9px" },
  pointPillNum: { fontFamily: "'Baloo 2', sans-serif", fontWeight: 800, color: "var(--gold-text)", fontSize: 15 },
  pointPillLabel: { fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" },
  iconBtn: { width: 32, height: 32, borderRadius: 10, border: "1px solid var(--border)", background: "var(--surface)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" },
  main: { flex: 1, minHeight: 0, overflowY: "auto", overscrollBehavior: "contain", WebkitOverflowScrolling: "touch", padding: "16px 16px 16px" },
  tabBar: { display: "flex", borderTop: "1px solid var(--border)", background: "var(--surface)", flexShrink: 0, paddingBottom: "env(safe-area-inset-bottom)" },
  tabBtn: { flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 3, padding: "9px 0 10px", background: "transparent", border: "none", cursor: "pointer" },
  tabBtnActive: {},
  card: { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 18, padding: 16 },
  cardLabel: { fontSize: 13.5, fontWeight: 700, marginBottom: 10 },
  miniLabel: { fontSize: 12, color: "var(--text-muted)", fontWeight: 600 },
  textInput: { width: "100%", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 12, padding: "10px 12px", color: "var(--text)", fontSize: 14, fontFamily: "inherit", outline: "none" },
  modeRow: { display: "flex", gap: 6, marginBottom: 10 },
  modeBtn: { flex: 1, background: "var(--surface-2)", color: "var(--text-muted)", border: "1px solid var(--border)", borderRadius: 999, padding: "7px 0", fontSize: 13, fontWeight: 600, cursor: "pointer", fontFamily: "inherit" },
  modeBtnActive: { background: "var(--pink)", color: "var(--text)", borderColor: "var(--pink)" },
  selectInput: { width: "100%", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 12, padding: "10px 12px", color: "var(--text)", fontSize: 14, fontFamily: "inherit", outline: "none" },
  dateWrap: { display: "flex", alignItems: "center", gap: 6, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 12, padding: "0 10px" },
  dateInput: { background: "transparent", border: "none", color: "var(--text)", fontSize: 13, padding: "9px 0", fontFamily: "inherit", outline: "none", colorScheme: "light" },
  primaryBtn: { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, background: "var(--pink)", color: "var(--text)", fontWeight: 700, fontSize: 13.5, border: "none", borderRadius: 12, padding: "10px 14px", cursor: "pointer" },
  sectionTitle: { fontWeight: 700, fontSize: 14.5 },
  recordRow: { display: "flex", alignItems: "center", gap: 10, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 14, padding: "10px 12px" },
  recordDateBadge: { fontFamily: "'Baloo 2', sans-serif", fontSize: 12.5, color: "var(--pink-text)", background: "var(--surface-2)", borderRadius: 8, padding: "4px 7px", flexShrink: 0 },
  recordReason: { flex: 1, fontSize: 13.5, margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  recordPoints: { color: "var(--gold-text)", fontWeight: 700, fontSize: 13, flexShrink: 0 },
  recordDeleteBtn: { width: 26, height: 26, borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 },
  smallDangerBtn: { background: "#FF4F6E", color: "#FFFFFF", border: "none", borderRadius: 8, padding: "5px 9px", fontSize: 11.5, fontWeight: 700, cursor: "pointer" },
  smallGhostBtn: { background: "var(--surface-2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 8, padding: "5px 9px", fontSize: 11.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" },
  emptyState: { display: "flex", alignItems: "center", justifyContent: "center", padding: "34px 20px", background: "var(--surface)", border: "1px dashed var(--border)", borderRadius: 16, textAlign: "center" },
  seriesChipRow: { display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center", width: "100%" },
  seriesChip: { background: "var(--surface-2)", color: "var(--text-muted)", border: "1px solid var(--border)", borderRadius: 999, padding: "6px 13px", fontSize: 12.5, fontWeight: 600, cursor: "pointer", whiteSpace: "nowrap" },
  seriesChipActive: { background: "var(--pink)", color: "var(--text)", border: "1px solid var(--pink)" },
  progressTrack: { width: "100%", height: 10, background: "var(--surface-2)", borderRadius: 999, overflow: "hidden", border: "1px solid var(--border)" },
  progressFill: { height: "100%", background: "linear-gradient(90deg, var(--pink), var(--gold))", borderRadius: 999, transition: "width 0.4s ease" },
  drawBtn: { display: "flex", alignItems: "center", gap: 8, background: "var(--pink)", color: "var(--text)", fontWeight: 800, fontSize: 14.5, border: "none", borderRadius: 999, padding: "13px 22px", cursor: "pointer", opacity: 1 },
  modalOverlay: { position: "absolute", inset: 0, background: "rgba(15, 8, 26, 0.72)", display: "flex", alignItems: "flex-end", justifyContent: "center", animation: "fadeIn 0.2s ease", zIndex: 20 },
  modalCard: { width: "100%", maxWidth: 420, background: "var(--surface)", borderRadius: "24px 24px 0 0", padding: "34px 24px 30px", display: "flex", flexDirection: "column", alignItems: "center", border: "1px solid var(--border)", borderBottom: "none" },
  limitedBadge: { background: "var(--limited)", color: "#FFFFFF", fontWeight: 800, fontSize: 11.5, borderRadius: 999, padding: "3px 12px", marginBottom: 10 },
  resultEmoji: { fontSize: 70, animation: "popIn 0.45s ease", marginBottom: 6 },
  resultEmojiSpecial: { fontSize: 78, animation: "popIn 0.45s ease", marginBottom: 6, filter: "drop-shadow(0 0 14px rgba(255,200,75,0.7))" },
  resultImage: { width: 140, height: 140, objectFit: "cover", borderRadius: 20, animation: "popIn 0.45s ease", marginBottom: 10, border: "1px solid var(--border)" },
  resultImageSpecial: { width: 150, height: 150, objectFit: "cover", borderRadius: 20, animation: "popIn 0.45s ease", marginBottom: 10, border: "2px solid var(--gold)", boxShadow: "0 0 20px rgba(255,200,75,0.55)" },
  resultName: { fontWeight: 800, fontSize: 19, marginBottom: 6, textAlign: "center" },
  resultDesc: { color: "var(--text-muted)", fontSize: 13, textAlign: "center", lineHeight: 1.6, marginBottom: 20, maxWidth: 300 },
  detailCard: { height: "100%", overflowY: "auto", boxSizing: "border-box", width: "100%", maxWidth: 420, background: "var(--surface)", borderRadius: 0, padding: "calc(env(safe-area-inset-top) + 60px) 22px calc(env(safe-area-inset-bottom) + 28px)", display: "flex", flexDirection: "column", alignItems: "center", position: "relative" },
  detailClose: { position: "sticky", alignSelf: "flex-end", top: "calc(env(safe-area-inset-top) + 16px)", marginBottom: -34, zIndex: 2, flexShrink: 0, width: 36, height: 36, borderRadius: 12, border: "1px solid var(--border)", background: "var(--surface-2)", display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer" },
  detailCount: { background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--gold-text)", fontWeight: 700, fontSize: 12.5, borderRadius: 999, padding: "5px 14px" },
  syncBanner: { background: "var(--surface-2)", color: "var(--text-muted)", border: "1px solid var(--border)", borderRadius: 12, padding: "8px 12px", fontSize: 12, lineHeight: 1.6, marginBottom: 12 },
  adminSheet: { width: "100%", maxWidth: 420, height: "88%", background: "var(--bg)", borderRadius: "22px 22px 0 0", display: "flex", flexDirection: "column", border: "1px solid var(--border)", borderBottom: "none" },
  adminHeader: { display: "flex", justifyContent: "space-between", alignItems: "center", padding: "16px 18px", borderBottom: "1px solid var(--border)", flexShrink: 0 },
  adminBody: { flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 20 },
  itemCard: { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 14, padding: 10 },
  itemCardSpecial: { border: "1px solid rgba(255,200,75,0.45)", background: "rgba(255,200,75,0.06)" },
  itemCardTop: { display: "flex", gap: 10 },
  imageUploadBtn: { width: 58, height: 58, borderRadius: 12, border: "1px dashed var(--border)", background: "var(--surface)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2, cursor: "pointer", flexShrink: 0, overflow: "hidden" },
  imageUploadPreview: { width: "100%", height: "100%", objectFit: "cover" },
  removeImageBtn: { alignSelf: "flex-start", background: "transparent", border: "none", color: "var(--limited)", fontSize: 11, cursor: "pointer", padding: 0, textDecoration: "underline" },
  emojiInput: { width: 46, textAlign: "center", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "9px 0", color: "var(--text)", fontSize: 16, flexShrink: 0, outline: "none" },
  itemNameInput: { flex: 1, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "9px 12px", color: "var(--text)", fontSize: 13.5, fontFamily: "inherit", outline: "none", minWidth: 0 },
  weightRow: { display: "flex", alignItems: "center", gap: 8, marginTop: 8 },
  weightInput: { width: 62, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, padding: "6px 8px", color: "var(--text)", fontSize: 13, outline: "none" },
  setRow: { display: "flex", alignItems: "center", gap: 8, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 14, padding: "10px 12px", flexWrap: "wrap" },
  activeTag: { background: "var(--pink)", color: "var(--text)", fontWeight: 700, fontSize: 10.5, borderRadius: 999, padding: "4px 9px", whiteSpace: "nowrap" },
  grid6: { display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8 },
  slot: { position: "relative", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 14, padding: "12px 4px 10px", textAlign: "center", minHeight: 96, fontFamily: "inherit" },
  slotSpecial: { border: "1px solid rgba(255,200,75,0.5)", background: "rgba(255,200,75,0.07)" },
  slotLocked: { opacity: 0.55 },
  slotImage: { width: 34, height: 34, objectFit: "cover", borderRadius: 8 },
  slotRibbon: { position: "absolute", top: 6, right: 6, background: "var(--gold)", color: "var(--text)", fontSize: 9, fontWeight: 800, borderRadius: 6, padding: "1px 5px" },
  slotName: { fontSize: 10.5, color: "var(--text-muted)", lineHeight: 1.2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" },
  slotCount: { fontSize: 11, fontWeight: 800, color: "var(--gold-text)", lineHeight: 1 },
};
