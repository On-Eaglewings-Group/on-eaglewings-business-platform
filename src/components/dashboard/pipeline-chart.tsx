const STAGE_COLORS: Record<string, string> = {
  Prospecting: "bg-text-muted",
  Qualification: "bg-sky-400",
  Proposal: "bg-amber-400",
  Negotiation: "bg-purple-400",
  "Closed Won": "bg-emerald-400",
  "Closed Lost": "bg-red-400",
};

export interface PipelineStageSummary {
  stage: string;
  count: number;
  value: number;
}

const currency = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});

export function PipelineChart({
  stages = [],
}: {
  stages?: PipelineStageSummary[];
}) {
  const maxValue = Math.max(1, ...stages.map((s) => s.count));

  return (
    <div className="overflow-hidden rounded-xl border border-soft-grey bg-panel-bg shadow-sm">
      <div className="p-5">
        <h2 className="mb-5 text-lg font-bold text-text-primary">
          Opportunity Pipeline
        </h2>
        {stages.some((s) => s.count > 0) ? (
          <div className="flex flex-col gap-3">
            {stages.map((stage) => (
              <div key={stage.stage} className="group">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-sm text-text-secondary">{stage.stage}</span>
                  <span className="text-xs font-medium text-text-primary">
                    {stage.count} · {currency.format(stage.value)}
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-soft-grey">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${STAGE_COLORS[stage.stage] ?? "bg-champagne-gold"}`}
                    style={{
                      width: `${stage.count ? Math.max(4, (stage.count / maxValue) * 100) : 0}%`,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-text-muted">
            No opportunities recorded yet.
          </p>
        )}
      </div>
    </div>
  );
}
