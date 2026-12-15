-- WP6: AI-generated per-deal overview (key takeaways with event citations).
-- Written by scripts/generate-overviews.js; rendered on the deal page's
-- Overview tab. takeaways = [{"text": ..., "event_ids": [uuid, ...]}, ...].

create table if not exists deal_overviews (
  deal_id text primary key,
  takeaways jsonb not null,
  model text not null,
  event_count int,
  storyline_count int,
  generator_version text not null,
  generated_at timestamptz default now()
);

alter table deal_overviews enable row level security;
