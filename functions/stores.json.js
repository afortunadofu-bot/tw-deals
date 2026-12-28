// /stores.json：先過門口檢查（worker/gate.mjs），再給靜態檔
import { dataFile } from '../worker/gate.mjs';

export const onRequestGet = ctx => dataFile({request: ctx.request, env: ctx.env, waitUntil: ctx.waitUntil.bind(ctx)});
