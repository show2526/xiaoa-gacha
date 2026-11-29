// 管理者的 Google 信箱：只有這個帳號登入後才看得到後台。
// （真正的保護在 Firestore 安全規則，見 firestore.rules；這裡只是決定畫面要不要顯示後台。）
export const ADMIN_EMAIL = "showtongli@gmail.com";

// 「選擇項目」模式下拉選單裡的事項。每項按一下得到的好棒點數可以自己設定。
// 想增減項目，改這裡就好（name 是顯示的文字，points 是點數）。
export const QUICK_TASKS = [
  { name: "喝滿 2000cc 的水", points: 1 },
  { name: "整理房間", points: 1 },
  { name: "寫完功課", points: 1 },
  { name: "運動", points: 1 },
  { name: "幫忙做家事", points: 1 },
  { name: "早睡早起", points: 1 },
];
