"use client";

import { HeartPulse } from "lucide-react";
import { ANOMALY_META, type AnomalyKey, type ProcessSignals } from "@/lib/calculations/process-anomalies";
import { GOV_HEALTH_META, healthFromScore, type GovHealth } from "@/lib/calculations/process-governance";
import { cn } from "@/lib/utils";
import { ScoreRing } from "./process-lifecycle";

const ORDER: GovHealth[] = ["healthy", "needs_attention", "critical", "no_data"];

/**
 * Hero strip of Process Management: one overall health score for every process in view,
 * how they split by health, and the anomalies leadership should act on (click to filter the grid).
 */
export function ProcessHealthHero({ signals, anomaly, onAnomaly, onHealth }: { signals: ProcessSignals[]; anomaly: string; onAnomaly: (k: AnomalyKey | null) => void; onHealth: (h: GovHealth) => void }) {
  const scored = signals.filter((s) => s.gov.score !== null);
  const score = scored.length ? Math.round(scored.reduce((t, s) => t + s.gov.score!, 0) / scored.length) : null;
  const health = healthFromScore(score);
  const counts = Object.fromEntries(ORDER.map((h) => [h, signals.filter((s) => s.gov.health === h).length])) as Record<GovHealth, number>;
  const total = signals.length || 1;
  const anomalyCounts = (Object.keys(ANOMALY_META) as AnomalyKey[]).map((k) => ({ key: k, n: signals.filter((s) => s.anomalies.includes(k)).length }));
  const flagged = signals.filter((s) => s.anomalies.length).length;

  return (
    <section aria-label="Overall process health" className="flex flex-col gap-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 p-4 text-white shadow-[0_4px_16px_-6px_rgba(79,70,229,0.5)] lg:flex-row lg:items-center">
      <div className="flex items-center gap-4">
        <div className="rounded-full bg-white p-1 text-slate-900">
          <ScoreRing score={score} health={health} size={78} />
        </div>
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/70">
            <HeartPulse className="size-3.5" /> Overall health score
          </div>
          <div className="text-xl font-bold leading-tight">{GOV_HEALTH_META[health].label}</div>
          <div className="text-xs text-white/75">
            {scored.length} of {signals.length} processes scored · KPI 35% · SLA 25% · missed 20% · risk 20%
          </div>
        </div>
      </div>

      <div className="min-w-0 flex-1 lg:max-w-sm">
        <div className="flex h-2.5 overflow-hidden rounded-full bg-white/20">
          {ORDER.map((h) => (counts[h] ? <div key={h} style={{ width: `${(counts[h] / total) * 100}%`, background: GOV_HEALTH_META[h].color }} title={`${GOV_HEALTH_META[h].label}: ${counts[h]}`} /> : null))}
        </div>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
          {ORDER.map((h) => (
            <button key={h} type="button" onClick={() => onHealth(h)} className="inline-flex items-center gap-1.5 hover:underline">
              <span className="size-2 rounded-full" style={{ background: GOV_HEALTH_META[h].color }} />
              {GOV_HEALTH_META[h].label} <b className="tabular-nums">{counts[h]}</b>
            </button>
          ))}
        </div>
      </div>

      <div className="min-w-0 flex-1">
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-white/70">
          Anomalies · {flagged} process{flagged === 1 ? "" : "es"} flagged
        </div>
        <div className="flex flex-wrap gap-1.5">
          {anomalyCounts.map(({ key, n }) => (
            <button
              key={key}
              type="button"
              disabled={!n}
              onClick={() => onAnomaly(anomaly === key ? null : key)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition",
                anomaly === key ? "bg-white text-indigo-700" : n ? "bg-white/15 hover:bg-white/25" : "bg-white/5 text-white/50",
              )}
              title={ANOMALY_META[key].label}
            >
              {ANOMALY_META[key].short}
              <span className={cn("rounded-full px-1.5 tabular-nums", n ? "bg-red-500 text-white" : "bg-white/10")}>{n}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
