const test = require('node:test');
const assert = require('node:assert');
const { createResolver } = require('../lib/resolve-deal');

function fakePm(rows) {
  const calls = [];
  return {
    calls,
    from(table) {
      const q = {
        table,
        filters: [],
        select() { return q; },
        ilike(col, val) { q.filters.push(['ilike', col, val]); return q; },
        gte(col, val) { q.filters.push(['gte', col, val]); return q; },
        lte(col, val) { q.filters.push(['lte', col, val]); return q; },
        limit() {
          calls.push(q);
          return Promise.resolve({ data: rows, error: null });
        },
      };
      return q;
    },
  };
}

function fakeLocal() {
  const writes = { inserts: [], upserts: [] };
  return {
    writes,
    from(table) {
      return {
        insert(row) {
          writes.inserts.push({ table, row });
          return Promise.resolve({ error: null });
        },
        upsert(row) {
          writes.upserts.push({ table, row });
          return Promise.resolve({ error: null });
        },
      };
    },
  };
}

const REDFIN = {
  id: 'b57d0d65-d9d6-4e77-8e2e-08da4eb58f81',
  acquirer: 'Rocket Companies',
  target: 'Redfin Corporation',
  sector: 'Real Estate Tech',
  announce_date: '2025-03-09',
};

test('resolves a single PM match and syncs deals_local', async () => {
  const pm = fakePm([REDFIN]);
  const local = fakeLocal();
  const resolver = createResolver({ pmClient: pm, localClient: local });

  const result = await resolver.resolveDeal({ target: 'Redfin', announceDate: '2025-03-09' });

  assert.equal(result.deal_id, REDFIN.id);
  assert.equal(result.target, 'Redfin Corporation');
  assert.equal(local.writes.upserts.length, 1);
  assert.equal(local.writes.upserts[0].table, 'deals_local');
  assert.equal(local.writes.upserts[0].row.deal_id, REDFIN.id);
  assert.equal(local.writes.inserts.length, 0);
});

test('applies ±30d announce window to the PM query', async () => {
  const pm = fakePm([REDFIN]);
  const resolver = createResolver({ pmClient: pm, localClient: fakeLocal() });

  await resolver.resolveDeal({ target: 'Redfin', announceDate: '2025-03-09' });

  const filters = pm.calls[0].filters;
  assert.deepEqual(filters[0], ['ilike', 'target', '%Redfin%']);
  assert.deepEqual(filters[1], ['gte', 'announce_date', '2025-02-07']);
  assert.deepEqual(filters[2], ['lte', 'announce_date', '2025-04-08']);
});

test('returns null on no match and logs to pm_resolution_misses', async () => {
  const pm = fakePm([]);
  const local = fakeLocal();
  const resolver = createResolver({ pmClient: pm, localClient: local });

  const result = await resolver.resolveDeal({ target: 'NoSuchCompany', announceDate: '2020-01-01' });

  assert.equal(result, null);
  assert.equal(local.writes.inserts.length, 1);
  assert.equal(local.writes.inserts[0].table, 'pm_resolution_misses');
  assert.equal(local.writes.inserts[0].row.target_hint, 'NoSuchCompany');
  assert.equal(local.writes.upserts.length, 0, 'no deal_id may be minted or stored on a miss');
});

test('throws on ambiguous PM matches instead of guessing', async () => {
  const pm = fakePm([REDFIN, { ...REDFIN, id: 'other-id' }]);
  const resolver = createResolver({ pmClient: pm, localClient: fakeLocal() });

  await assert.rejects(
    () => resolver.resolveDeal({ target: 'Redfin', announceDate: '2025-03-09' }),
    /Ambiguous/
  );
});

test('no local deal_id minting: repo has no uuid/id generation for deal_id', () => {
  const fs = require('fs');
  const path = require('path');
  const roots = ['lib', 'scripts', 'pages'].map((d) => path.join(__dirname, '..', d));
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(p);
      else if (/\.(js|ts)$/.test(entry.name)) {
        const src = fs.readFileSync(p, 'utf8');
        if (/deal_id\s*:\s*(randomUUID|crypto|uuid|gen_random_uuid)/.test(src)) offenders.push(p);
      }
    }
  };
  roots.forEach(walk);
  assert.deepEqual(offenders, []);
});
