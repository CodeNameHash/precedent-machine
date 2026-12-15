const WINDOW_DAYS = 30;

function shiftDate(iso, days) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function createResolver({ pmClient, localClient }) {
  /** @param {{target?: string, cik?: string, announceDate?: string}} params */
  async function resolveDeal({ target, cik, announceDate }) {
    if (!target && !cik) throw new Error('target or cik required');

    let match = null;
    if (target) {
      let query = pmClient
        .from('deals')
        .select('id, acquirer, target, sector, announce_date')
        .ilike('target', `%${target}%`);
      if (announceDate) {
        query = query
          .gte('announce_date', shiftDate(announceDate, -WINDOW_DAYS))
          .lte('announce_date', shiftDate(announceDate, WINDOW_DAYS));
      }
      const { data, error } = await query.limit(2);
      if (error) throw new Error(`PM query failed: ${error.message}`);
      if (data && data.length === 1) match = data[0];
      if (data && data.length > 1) {
        throw new Error(`Ambiguous PM match for "${target}": ${data.map((d) => d.id).join(', ')}`);
      }
    }

    if (!match) {
      const { error } = await localClient.from('pm_resolution_misses').insert({
        target_hint: target || null,
        cik: cik || null,
        announce_date_hint: announceDate || null,
      });
      if (error) throw new Error(`Failed to log resolution miss: ${error.message}`);
      return null;
    }

    const { error: upsertError } = await localClient.from('deals_local').upsert(
      {
        deal_id: match.id,
        pm_last_synced_at: new Date().toISOString(),
        pm_target: match.target,
        pm_acquirer: match.acquirer,
        pm_sector: match.sector,
        pm_announce_date: match.announce_date,
      },
      { onConflict: 'deal_id' }
    );
    if (upsertError) throw new Error(`Failed to upsert deals_local: ${upsertError.message}`);

    return {
      deal_id: match.id,
      acquirer: match.acquirer,
      target: match.target,
      sector: match.sector,
      announce_date: match.announce_date,
    };
  }

  async function resolveAlias(dealId) {
    const { data, error } = await localClient
      .from('deal_id_aliases')
      .select('canonical_deal_id')
      .eq('alias_deal_id', dealId)
      .maybeSingle();
    if (error) throw new Error(`Alias lookup failed: ${error.message}`);
    return data ? data.canonical_deal_id : dealId;
  }

  async function retryMisses() {
    const { data: misses, error } = await localClient
      .from('pm_resolution_misses')
      .select('id, target_hint, cik, announce_date_hint')
      .is('resolved_deal_id', null);
    if (error) throw new Error(`Failed to read misses: ${error.message}`);

    const results = { retried: 0, resolved: 0 };
    for (const miss of misses || []) {
      results.retried += 1;
      let resolved = null;
      try {
        resolved = await resolveDealNoLog(miss);
      } catch {
        resolved = null;
      }
      const update = { last_retry_at: new Date().toISOString() };
      if (resolved) {
        update.resolved_deal_id = resolved.deal_id;
        results.resolved += 1;
      }
      await localClient.from('pm_resolution_misses').update(update).eq('id', miss.id);
    }
    return results;
  }

  async function resolveDealNoLog(miss) {
    if (!miss.target_hint) return null;
    let query = pmClient
      .from('deals')
      .select('id, acquirer, target, sector, announce_date')
      .ilike('target', `%${miss.target_hint}%`);
    if (miss.announce_date_hint) {
      query = query
        .gte('announce_date', shiftDate(miss.announce_date_hint, -WINDOW_DAYS))
        .lte('announce_date', shiftDate(miss.announce_date_hint, WINDOW_DAYS));
    }
    const { data, error } = await query.limit(2);
    if (error || !data || data.length !== 1) return null;
    const match = data[0];
    await localClient.from('deals_local').upsert(
      {
        deal_id: match.id,
        pm_last_synced_at: new Date().toISOString(),
        pm_target: match.target,
        pm_acquirer: match.acquirer,
        pm_sector: match.sector,
        pm_announce_date: match.announce_date,
      },
      { onConflict: 'deal_id' }
    );
    return { deal_id: match.id };
  }

  return { resolveDeal, resolveAlias, retryMisses };
}

module.exports = { createResolver, WINDOW_DAYS };
