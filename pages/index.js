import React, { useState, useMemo } from "react";
import Head from "next/head";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { Search, ArrowRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

export async function getServerSideProps() {
  const { listDealObjects } = require("../lib/ui/deal-objects");
  return { props: { deals: listDealObjects() } };
}

const TOOLS = [
  ["/query", "Query"],
  ["/canon", "Canon"],
  ["/draft-background", "Drafter"],
  ["/review-chronology", "Reviewer"],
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
    <div className="min-h-screen bg-background">
      <Head>
        <title>Deal Repo — Merger Brief</title>
      </Head>
      <header className="sticky top-0 z-30 border-t-[3px] border-t-brand border-b border-b-foreground/15 bg-background">
        <div className="mx-auto max-w-[1400px] px-5 py-3">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-baseline gap-2">
              <span className="font-body text-[10px] font-bold uppercase tracking-[0.24em] text-brand">Merger Brief</span>
              <span className="font-heading text-[20px] font-bold leading-none tracking-tight text-foreground">Deal Repo</span>
            </div>
            <nav className="flex items-center gap-4">
              {TOOLS.map(([href, label]) => (
                <Link
                  key={href}
                  href={href}
                  className="font-body text-[10px] font-bold uppercase tracking-wide text-muted-foreground transition-colors hover:text-foreground"
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="mt-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search deals, parties, sectors"
                className="h-9 rounded-none border-foreground/20 pl-9 font-body text-sm"
              />
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-[1400px] px-5 py-4">
        <div className="flex flex-wrap items-center gap-2 border-b border-foreground/15 pb-3">
          <Select value={sector} onValueChange={setSector}>
            <SelectTrigger className="h-8 w-[180px] rounded-none border-foreground/25 text-xs">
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
            <SelectTrigger className="h-8 w-[120px] rounded-none border-foreground/25 text-xs">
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
            <SelectTrigger className="h-8 w-[150px] rounded-none border-foreground/25 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="newest">Newest</SelectItem>
              <SelectItem value="oldest">Oldest</SelectItem>
              <SelectItem value="name">Name A–Z</SelectItem>
            </SelectContent>
          </Select>
          <span className="ml-auto font-body text-[10px] tabular-nums text-muted-foreground">
            {filtered.length} of {deals.length} deals
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-foreground/15 text-left">
                <th className="py-2 pr-3 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Target</th>
                <th className="py-2 pr-3 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Acquirer</th>
                <th className="py-2 pr-3 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Announced</th>
                <th className="py-2 pr-3 font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Sector</th>
                <th className="py-2 pr-3 text-right font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Value</th>
                <th className="py-2 pl-3 text-right font-body text-[10px] font-semibold uppercase tracking-wide text-muted-foreground"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-foreground/10">
              {filtered.map((d) => (
                <tr key={d.deal_id} className="group align-top hover:bg-muted/20">
                  <td className="py-3 pr-3">
                    <Link href={`/deals/${d.deal_id}`} className="block">
                      <span className="block font-body text-[13px] font-bold text-foreground group-hover:text-brand">{d.target}</span>
                    </Link>
                  </td>
                  <td className="py-3 pr-3 font-body text-[12px] text-foreground/80">{d.acquirer}</td>
                  <td className="py-3 pr-3 font-body text-[12px] tabular-nums text-muted-foreground">
                    {d.announcementDate ? format(parseISO(d.announcementDate), "MMM yyyy") : "—"}
                  </td>
                  <td className="py-3 pr-3 font-body text-[11px] text-muted-foreground">{d.sector}</td>
                  <td className="py-3 pr-3 text-right font-body text-[12px] tabular-nums text-muted-foreground">
                    {d.enterpriseValue != null ? `$${d.enterpriseValue}` : "—"}
                  </td>
                  <td className="py-3 pl-3 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      {d.pmDealUrl ? (
                        <a
                          href={d.pmDealUrl}
                          target="_blank"
                          rel="noreferrer"
                          title="Merger agreement in Precedent Machine"
                          className="border border-foreground/20 px-2 py-1 font-body text-[9px] font-bold uppercase tracking-wide text-muted-foreground transition-colors hover:bg-foreground hover:text-background"
                        >
                          MA
                        </a>
                      ) : (
                        <button
                          type="button"
                          title="No Precedent Machine deal page on record"
                          className="border border-foreground/20 px-2 py-1 font-body text-[9px] font-bold uppercase tracking-wide text-muted-foreground cursor-not-allowed"
                        >
                          MA
                        </button>
                      )}
                      <Link
                        href={`/deals/${d.deal_id}`}
                        className="inline-flex items-center gap-1 border border-brand px-2 py-1 font-body text-[9px] font-bold uppercase tracking-wide text-brand transition-colors hover:bg-brand hover:text-background"
                      >
                        Background <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!filtered.length && (
            <div className="py-12 text-center font-body text-sm text-muted-foreground">No deals match your filters.</div>
          )}
        </div>
      </div>
    </div>
  );
}
