/* 測試用的假 supabase-js（t05、t06 共用）。只做頁面用到的部分，不連網。 */
/* 迷你版 supabase-js：只做這個頁面用到的 auth 跟 from().select/insert/delete/update/eq/in/order */
function fakeSdk({ session = null, admin = false, offers = [], favorites = [], failInsert = false } = {}) {
  const db = { offers: offers.map(o => ({ ...o })), favorites: favorites.map(f => ({ ...f })) };
  const log = { oauth: [], signOut: 0, updates: [], inserts: [] };
  const client = {
    auth: {
      getSession: async () => ({ data: { session } }),
      onAuthStateChange: cb => { client._cb = cb; return { data: { subscription: { unsubscribe() {} } } }; },
      signInWithOAuth: async arg => { log.oauth.push(arg); return { error: null }; },
      signOut: async () => { log.signOut++; session = null; return { error: null }; },
    },
    rpc: async name => ({ data: name === 'is_admin' ? admin : null, error: null }),
    from(table) {
      const q = { op: 'select', filters: [], payload: null };
      const run = () => {
        let rows = db[table];
        const keep = r => q.filters.every(([k, v, inList]) => (inList ? v.includes(r[k]) : r[k] === v));
        if (q.op === 'select') return { data: rows.filter(keep).map(r => ({ ...r })), error: null };
        if (q.op === 'insert') {
          if (failInsert) return { data: null, error: { message: 'permission denied for table favorites', code: '42501' } };
          rows.push({ id: 1000 + rows.length, created_at: new Date().toISOString(), ...q.payload }); log.inserts.push({ table, row: q.payload }); return { data: null, error: null };
        }
        if (q.op === 'delete') { db[table] = rows.filter(r => !keep(r)); return { data: null, error: null }; }
        if (q.op === 'update') { rows.filter(keep).forEach(r => Object.assign(r, q.payload)); log.updates.push(q); return { data: null, error: null }; }
      };
      const b = {
        select() { return b; }, order() { return b; }, limit() { return b; },
        insert(p) { q.op = 'insert'; q.payload = p; return b; },
        delete() { q.op = 'delete'; return b; },
        update(p) { q.op = 'update'; q.payload = p; return b; },
        eq(k, v) { q.filters.push([k, v]); return b; },
        in(k, v) { q.filters.push([k, v, true]); return b; },
        then(ok, bad) { return Promise.resolve(run()).then(ok, bad); },
      };
      return b;
    },
  };
  return { sdk: { createClient: () => client }, db, log, client };
}

module.exports = { fakeSdk };
