import React, { useState, useMemo } from "react";
import Head from "next/head";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { Search, ArrowRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DealTable } from "@/components/legacy/DealTable";

export async function getServerSideProps({ query = {} } = {}) {
  const entry = require('../../../storylines/lib/server/current-private-readings').privateReadingEntryRedirect({ query, env: process.env });
  if (entry) return entry;
  const { listDealObjects } = require("../../../storylines/lib/ui/deal-objects");
  return { props: { deals: listDealObjects() } };
}

const TOOLS = [
  ["/storylines/legacy/query", "Query"],
  ["/storylines/legacy/canon", "Canon"],
  ["/storylines/legacy/draft-background", "Drafter"],
  ["/storylines/legacy/review-chronology", "Reviewer"],
];

export default function Storylines({ deals }) {
  const [q, setQ] = useState("");
  const [sector, setSector] = useState("all");
  const [year, setYear] = useState("all");
  const [sort, setSort] = useState("newest");

  const sectors = useMemo(
    () => [...new Set(deals.map((d) => d.sector).filter(Boolean))].sort(),
    [deals]
  );
  const years = useMemo(
    () => [...new Set(deals.map((d) => d.announcementDate?.slice(0, 4)).filter(Boolean))].sort((a, b) => b - a),
    [deals]
  );

  const filtered = useMemo(() => {
    const list = deals.filter((d) => {
      if (sector !== "all" && d.sector !== sector) return false;
      if (year !== "all" && d.announcementDate?.slice(0, 4) !== year) return false;
      const text = `${d.target} ${d.acquirer} ${d.sector}`.toLowerCase();
      if (q && !text.includes(q.toLowerCase())) return false;
      return true;
    });
    return list.sort((a, b) => {
      if (sort === "name") return (a.target || "").localeCompare(b.target || "");
      const da = a.announcementDate || "";
      const db = b.announcementDate || "";
      return sort === "newest" ? db.localeCompare(da) : da.localeCompare(db);
    });
  }, [deals, q, sector, year, sort]);

  return (
    <div className="min-h-screen bg-surface">
      <Head>
        <title>Deal Repo — Merger Brief</title>
      </Head>
      <header className="sticky top-0 z-30 border-t-[3px] border-t-accent border-b border-b-ink/15 bg-surface">
        <div className="mx-auto max-w-[1400px] px-5 py-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-baseline gap-2">
              <span className="font-ui text-[10px] font-bold uppercase tracking-[0.24em] text-accent">Merger Brief</span>
              <span className="font-serif text-[20px] font-bold leading-none tracking-tight text-ink">Deal Repo</span>
            </div>
            <nav className="flex items-center gap-4">
              {TOOLS.map(([href, label]) => (
                <Link
                  key={href}
                  href={href}
                  className="font-ui text-[10px] font-bold uppercase tracking-wide text-inkLight transition-colors hover:text-ink"
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="mt-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-inkLight" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search deals, parties, sectors"
                className="h-9 rounded-none border-ink/20 pl-9 font-ui text-sm"
              />
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1400px] px-5 py-4">
        <div className="flex flex-wrap items-center gap-2 border-b border-ink/15 pb-3">
          <Select value={sector} onValueChange={setSector}>
            <SelectTrigger className="h-8 w-[180px] rounded-none border-ink/25 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sectors</SelectItem>
              {sectors.map((s) => (
                <SelectItem key={s} value={s}>{s}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={year} onValueChange={setYear}>
            <SelectTrigger className="h-8 w-[120px] rounded-none border-ink/25 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All years</SelectItem>
              {years.map((y) => (
                <SelectItem key={y} value={y}>{y}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={setSort}>
            <SelectTrigger className="h-8 w-[150px] rounded-none border-ink/25 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="newest">Newest</SelectItem>
              <SelectItem value="oldest">Oldest</SelectItem>
              <SelectItem value="name">Name A–Z</SelectItem>
            </SelectContent>
          </Select>
          <span className="ml-auto font-ui text-[10px] tabular-nums text-inkLight">
            {filtered.length} of {deals.length} deals
          </span>
        </div>

        <DealTable
          deals={filtered}
          hrefFor={(d) => `/storylines/legacy/deals/${d.deal_id}`}
          columns={[
            {
              key: "target",
              label: "Target",
              render: (d) => (
                <span className="block font-ui text-[13px] font-bold text-ink group-hover:text-accent">{d.target}</span>
              ),
            },
            {
              key: "acquirer",
              label: "Acquirer",
              render: (d) => <span className="font-ui text-[12px] text-ink/80">{d.acquirer}</span>,
            },
            {
              key: "announced",
              label: "Announced",
              render: (d) => (
                <span className="font-ui text-[12px] tabular-nums text-inkLight">
                  {d.announcementDate ? format(parseISO(d.announcementDate), "MMM yyyy") : "—"}
                </span>
              ),
            },
            {
              key: "sector",
              label: "Sector",
              render: (d) => <span className="font-ui text-[11px] text-inkLight">{d.sector}</span>,
            },
            {
              key: "value",
              label: "Value",
              align: "right",
              render: (d) => (
                <span className="font-ui text-[12px] tabular-nums text-inkLight">
                  {d.enterpriseValue != null ? `$${d.enterpriseValue}` : "—"}
                </span>
              ),
            },
          ]}
          renderActions={(d) => (
            <div className="inline-flex items-center gap-1.5">
              {d.pmDealUrl ? (
                <a
                  href={d.pmDealUrl}
                  target="_blank"
                  rel="noreferrer"
                  title="Merger agreement in Precedent Machine"
                  className="border border-ink/20 px-2 py-1 font-ui text-[9px] font-bold uppercase tracking-wide text-inkLight transition-colors hover:bg-ink hover:text-surface"
                >
                  MA
                </a>
              ) : (
                <button
                  type="button"
                  title="No Precedent Machine deal page on record"
                  className="border border-ink/20 px-2 py-1 font-ui text-[9px] font-bold uppercase tracking-wide text-inkLight cursor-not-allowed"
                >
                  MA
                </button>
              )}
              <Link
                href={`/storylines/legacy/deals/${d.deal_id}`}
                className="inline-flex items-center gap-1 border border-accent px-2 py-1 font-ui text-[9px] font-bold uppercase tracking-wide text-accent transition-colors hover:bg-accent hover:text-surface"
              >
                Background <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          )}
        />
      </div>
    </div>
  );
}
