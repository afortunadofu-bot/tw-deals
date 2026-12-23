// Cloudflare Pages Functions：/api/ 底下的請求都交給 worker/api.mjs。
// 其他網址（網頁、offers.json、stores.json）是靜態檔，不經過這裡，不算進 Functions 的免費額度。
import { handle } from '../../worker/api.mjs';

export const onRequest = ctx => handle(ctx.request, ctx.env, { waitUntil: ctx.waitUntil.bind(ctx) });  // waitUntil：踩到蜜罐時發通知不擋回應
