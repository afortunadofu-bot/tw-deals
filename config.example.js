// 複製這個檔案成 config.js，填入 tw-deals 的 Supabase 專案資訊（不是壽星日那個專案）。
// 這兩個值是公開的，可以放在前端，安全性靠資料庫的 RLS 規則把關。
// 位置：Supabase Dashboard → Project Settings → API Keys（步驟見 SETUP.md）
// anonKey 填 Publishable key（sb_publishable_…）；舊版專案填 anon key（eyJ…）也可以。
window.SUPABASE_CONFIG = {
  url: "https://你的專案代號.supabase.co",
  anonKey: "sb_publishable_…",
};

// ⚠️ 絕對不要把 Secret key（sb_secret_…，舊版叫 service_role key）放進這裡。那把鑰匙可以繞過所有 RLS，
//    只能放在爬蟲的環境變數或 GitHub Secrets。
