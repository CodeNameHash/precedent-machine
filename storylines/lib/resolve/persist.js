// L2 write side. Idempotent per (deal, _resolver_version):
//   - a same-version re-run replaces that version's rows (replay contract,
//     mirrors lib/extract/ledger.js);
//   - a version bump supersedes prior-version rows (superseded_at, plus
//     superseded_by_id successor matching on occurrences) — mirrors the WP7
//     re-extraction contract; nothing is deleted across versions.
// L1 mentions are never deleted (§5.3); their mention_kind is restamped.

const crypto = require('node:crypto');

async function persistDealResolution(client, plan) {
  const dealId = plan.dealId;
  const version = plan.resolverVersion;
  await client.query('begin');
  try {
    // 1. Same-version replay: clear this version's rows for the deal.
    //    (children first; date_resolutions + event_references cascade from
    //    occurrences, agreement_versions cascade from agreements)
    await client.query(`delete from resolver_flags where deal_id = $1 and _resolver_version = $2`, [dealId, version]);
    await client.query(`delete from holdings where deal_id = $1 and _resolver_version = $2`, [dealId, version]);
    await client.query(`delete from interests where deal_id = $1 and _resolver_version = $2`, [dealId, version]);
    await client.query(`delete from positions where deal_id = $1 and _resolver_version = $2`, [dealId, version]);
    await client.query(`delete from postures where deal_id = $1 and _resolver_version = $2`, [dealId, version]);
    await client.query(`delete from agreements where deal_id = $1 and _resolver_version = $2`, [dealId, version]);
    await client.query(
      `delete from event_references er using occurrences o
       where er.occurrence_id = o.id and o.deal_id = $1 and er._resolver_version = $2`,
      [dealId, version]
    );
    // Detach successor pointers into the rows being replayed (a same-version
    // re-run after a version bump would otherwise violate the self-FK).
    await client.query(
      `update occurrences set superseded_by_id = null
       where deal_id = $1 and superseded_by_id in
         (select id from occurrences where deal_id = $1 and _resolver_version = $2)`,
      [dealId, version]
    );
    await client.query(`delete from occurrences where deal_id = $1 and _resolver_version = $2`, [dealId, version]);

    // 2. Version bump: supersede prior-version current rows.
    for (const table of ['occurrences', 'agreements', 'positions', 'postures', 'interests', 'holdings', 'resolver_flags']) {
      await client.query(
        `update ${table} set superseded_at = now()
         where deal_id = $1 and _resolver_version <> $2 and superseded_at is null`,
        [dealId, version]
      );
    }
    await client.query(
      `update event_references er set superseded_at = now()
       from occurrences o
       where er.occurrence_id = o.id and o.deal_id = $1
         and er._resolver_version <> $2 and er.superseded_at is null`,
      [dealId, version]
    );

    // 3. Insert occurrences (+ date_resolutions).
    const occIds = new Map(); // plan key -> uuid
    for (const occ of plan.occurrences) {
      const id = crypto.randomUUID();
      occIds.set(occ.key, id);
      await client.query(
        `insert into occurrences
           (id, deal_id, event_type, primary_mention_id, date_kind, date_start, date_end, channel, _resolver_version)
         values ($1, $2, $3::event_type, $4, $5, $6, $7, $8, $9)`,
        [id, dealId, occ.event_type, occ.primary_mention.id, occ.date_kind, occ.date_start, occ.date_end, occ.primary_mention.channel || null, version]
      );
      if (occ.resolution) {
        await client.query(
          `insert into date_resolutions
             (occurrence_id, method, anchor_before_mention_id, anchor_after_mention_id, note)
           values ($1, $2, $3, $4, $5)`,
          [
            id,
            occ.resolution.method,
            occ.resolution.anchor_before_mention_id,
            occ.resolution.anchor_after_mention_id,
            occ.resolution.note,
          ]
        );
      }
    }

    // Successor matching for superseded occurrences (same primary mention).
    await client.query(
      `update occurrences old set superseded_by_id = new.id
       from occurrences new
       where old.deal_id = $1 and old.superseded_at is not null and old.superseded_by_id is null
         and new.deal_id = $1 and new._resolver_version = $2 and new.superseded_at is null
         and new.primary_mention_id = old.primary_mention_id`,
      [dealId, version]
    );

    // 4. event_references + mention_kind restamp (§5.3: hiding recaps is a
    //    projection choice; the mention row itself is only re-labelled).
    //    background_statement stamps are re-derived by the plan (extractor-
    //    stamped ∪ §9 escalation reclass), so the blanket reset is safe.
    await client.query(
      `update events set mention_kind = 'narration'
       where deal_id = $1 and mention_kind <> 'narration'`,
      [dealId]
    );
    for (const ref of plan.references) {
      await client.query(
        `insert into event_references (mention_id, occurrence_id, reference_kind, matched_by, recapped_in_occurrence_id, _resolver_version)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          ref.mention_id,
          occIds.get(ref.occurrence_key),
          ref.reference_kind,
          ref.matched_by,
          ref.recapped_in_occurrence_key ? occIds.get(ref.recapped_in_occurrence_key) : null,
          version,
        ]
      );
      await client.query(`update events set mention_kind = $2 where id = $1`, [ref.mention_id, ref.reference_kind]);
    }
    for (const bg of plan.backgroundStatements || []) {
      await client.query(`update events set mention_kind = 'background_statement' where id = $1`, [bg.mention_id]);
    }

    // 5. Agreements + versions.
    for (const agr of plan.agreements) {
      const agrId = crypto.randomUUID();
      await client.query(
        `insert into agreements (id, deal_id, agreement_type, counterparty_actor_id, _resolver_version)
         values ($1, $2, $3, $4, $5)`,
        [agrId, dealId, agr.agreement_type, agr.counterparty_actor_id, version]
      );
      for (const v of agr.versions) {
        await client.query(
          `insert into agreement_versions
             (agreement_id, version_kind, version_seq, occurred_on, date_kind,
              sent_by_actor_id, received_by_actor_id, source_mention_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [agrId, v.version_kind, v.version_seq, v.occurred_on, v.date_kind, v.sent_by_actor_id, v.received_by_actor_id, v.source_mention_id]
        );
      }
    }

    // 6. positions + postures (R4, §9 unified model). proposal_group_id is
    //    minted per deterministic group key — one uuid per proposal bundle.
    const groupIds = new Map();
    const groupIdOf = (key) => {
      if (!groupIds.has(key)) groupIds.set(key, crypto.randomUUID());
      return groupIds.get(key);
    };
    for (const p of plan.positions || []) {
      await client.query(
        `insert into positions
           (deal_id, mention_id, occurrence_id, counterparty_actor_id, term_key, proposed_label,
            value_text, value_numeric, value_unit, proposed_by_actor_id, directed_at_actor_id,
            channel, proposal_group_id, stated_on, date_kind, is_final, _resolver_version)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
        [
          dealId, p.mention_id,
          p.occurrence_key ? occIds.get(p.occurrence_key) || null : null,
          p.counterparty_actor_id, p.term_key, p.proposed_label,
          p.value_text, p.value_numeric, p.value_unit,
          p.proposed_by_actor_id, p.directed_at_actor_id,
          p.channel, groupIdOf(p.group_key), p.stated_on, p.date_kind, p.is_final, version,
        ]
      );
    }
    for (const p of plan.postures || []) {
      await client.query(
        `insert into postures
           (deal_id, mention_id, occurrence_id, actor_id, directed_at_actor_id, posture_type,
            proposed_label, description, channel, stated_on, date_kind, _resolver_version)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          dealId, p.mention_id,
          p.occurrence_key ? occIds.get(p.occurrence_key) || null : null,
          p.actor_id, p.directed_at_actor_id, p.posture_type,
          p.proposed_label, p.description, p.channel, p.stated_on, p.date_kind, version,
        ]
      );
    }

    // 7. interests.
    for (const r of plan.interests) {
      await client.query(
        `insert into interests
           (deal_id, holder_actor_id, interest_kind, counterparty_actor_id, status,
            amount_usd, description, source_mention_ids, _resolver_version)
         values ($1,$2,$3,$4,$5,$6,$7,$8::uuid[],$9)`,
        [dealId, r.holder_actor_id, r.interest_kind, r.counterparty_actor_id, r.status, r.amount_usd, r.description, r.source_mention_ids, version]
      );
    }

    // 8. holdings.
    for (const h of plan.holdings) {
      await client.query(
        `insert into holdings
           (deal_id, holder_actor_id, subject_actor_id, stake_pct, stake_text,
            holder_kind, source_mention_ids, _resolver_version)
         values ($1,$2,$3,$4,$5,$6,$7::uuid[],$8)`,
        [dealId, h.holder_actor_id, h.subject_actor_id, h.stake_pct, h.stake_text, h.holder_kind, h.source_mention_ids, version]
      );
    }

    // 9. review-queue flags (§5.6).
    for (const f of plan.flags) {
      await client.query(
        `insert into resolver_flags (deal_id, flag, occurrence_id, mention_id, note, _resolver_version)
         values ($1,$2,$3,$4,$5,$6)`,
        [dealId, f.flag, f.occurrence_key ? occIds.get(f.occurrence_key) : null, f.mention_id || null, f.note || null, version]
      );
    }

    await client.query('commit');
  } catch (err) {
    await client.query('rollback');
    throw err;
  }
}

module.exports = { persistDealResolution };
