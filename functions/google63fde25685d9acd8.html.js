// Google Search Console 的「HTML 檔案」驗證：要在這個網址原封不動回這一行。
// 不放成 site/ 裡的靜態檔，是因為 Cloudflare Pages 會把 .html 網址 308 轉到沒有 .html 的網址，Google 驗證不接受轉址。
// 驗證通過後也要一直留著（Google 會不定期重新檢查）。
export const onRequest = () => new Response('google-site-verification: google63fde25685d9acd8.html', {
  headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
});
