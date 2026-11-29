-- An operator inserts a gzip archive in order, addressed by the SHA-256 of
-- the uncompressed SQLite bytes. A deployment selects its own pinned hash.
CREATE TABLE public.seed_research_parts (
  snapshot_sha256 text NOT NULL CHECK (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  part_no integer NOT NULL CHECK (part_no BETWEEN 0 AND 127),
  payload bytea NOT NULL CHECK (octet_length(payload) BETWEEN 1 AND 262144),
  PRIMARY KEY (snapshot_sha256, part_no)
);

ALTER TABLE public.seed_research_parts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.seed_research_parts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.seed_research_parts TO service_role;
