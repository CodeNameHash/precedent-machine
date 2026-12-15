'use strict';

const TABLE = 'storyline_registered_reading_note_versions';
const FIELDS = 'reading_revision,event_id,version,note_text,reviewer_id';

function target(input) {
  if (typeof input?.revision !== 'string' || !/^[a-f0-9]{64}$/.test(input.revision)
    || typeof input.eventId !== 'string'
    || !/^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,159}$/.test(input.eventId)) {
    throw new Error('NOTE_ID_INVALID');
  }
}

function note(row, input) {
  if (!row || row.reading_revision !== input.revision || row.event_id !== input.eventId
    || typeof row.note_text !== 'string' || row.note_text.length > 20000
    || !Number.isInteger(row.version) || row.version < 1 || row.version > 99999999
    || typeof row.reviewer_id !== 'string'
    || !/^[a-zA-Z0-9._:@-]{3,128}$/.test(row.reviewer_id)) throw new Error('NOTE_CORRUPT');
  return { text: row.note_text, version: row.version };
}

function response(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)
    || !Object.hasOwn(result, 'data') || !Object.hasOwn(result, 'error')
    || (result.error !== null && (!result.error || typeof result.error !== 'object'))) {
    throw new Error('NOTE_RESPONSE_INVALID');
  }
  return result;
}

function createRegisteredReadingNoteStore({ client }) {
  if (typeof window !== 'undefined') throw new Error('NOTE_STORE_SERVER_ONLY');
  if (!client || typeof client.from !== 'function') throw new Error('NOTE_STORE_CONFIG_INVALID');

  async function load(input) {
    target(input);
    const { data, error } = response(await client.from(TABLE).select(FIELDS)
      .eq('reading_revision', input.revision).eq('event_id', input.eventId)
      .order('version', { ascending: false }).limit(1).maybeSingle());
    if (error) throw new Error('NOTE_READ_FAILED');
    return data === null ? { text: '', version: 0 } : note(data, input);
  }

  async function save(input) {
    target(input);
    if (typeof input.text !== 'string' || input.text.length > 20000
      || input.text.includes('\0') || !Number.isInteger(input.version)
      || input.version < 0 || input.version >= 99999999
      || typeof input.reviewer_id !== 'string'
      || !/^[a-zA-Z0-9._:@-]{3,128}$/.test(input.reviewer_id)) throw new Error('NOTE_INVALID');
    const current = await load(input);
    if (current.version !== input.version) return { conflict: true, ...current };
    const row = { reading_revision: input.revision, event_id: input.eventId,
      version: input.version + 1, note_text: input.text, reviewer_id: input.reviewer_id };
    // The unique version admits one writer across server processes without replacing history.
    const { data, error } = response(await client.from(TABLE).insert(row).select(FIELDS).single());
    if (error?.code === '23505') return { conflict: true, ...await load(input) };
    if (error) throw new Error('NOTE_WRITE_FAILED');
    const saved = note(data, input);
    if (saved.version !== row.version || saved.text !== input.text
      || data.reviewer_id !== input.reviewer_id) throw new Error('NOTE_CORRUPT');
    return saved;
  }

  return Object.freeze({ load, save });
}

function createHostedRegisteredReadingNoteStore(env, clientFactory) {
  if (env.VERCEL_ENV !== 'preview'
    || env.STORYLINES_REGISTERED_READING_NOTES_STORE !== 'supabase') {
    throw new Error('NOTE_STORE_NOT_ENABLED');
  }
  const { loadOrdinaryAnalysisJobStoreConfig } = require('./ordinary-analysis-job-store');
  const config = loadOrdinaryAnalysisJobStoreConfig(env);
  const factory = clientFactory || require('@supabase/supabase-js').createClient;
  return createRegisteredReadingNoteStore({ client: factory(config.url, config.serviceKey,
    { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }) });
}

module.exports = { createRegisteredReadingNoteStore, createHostedRegisteredReadingNoteStore };
