'use client';

import { useTranslations } from 'next-intl';
import { CardImage } from '@/components/card-image';
import type { AgentAuditSpec } from '@/components/agent/agent-chart';
import type { AuditRecommendation, CategoryScore } from '@/lib/actions/audits';
import { asScoreRange } from '@/lib/audit/score-range';
import { CATEGORY_META, ScoreGauge, pct, barColor } from '@/components/audit/audit-report';
import { useScoreRangeTip } from '@/components/audit/score-range';
import { cn } from '@/lib/utils';
import { useRubricText } from '@/hooks/use-rubric-text';

export function AuditResultCard({
  audit,
  done = true,
}: {
  audit: AgentAuditSpec;
  /** The whole audit is in: before that, half of it can't be saved as a picture. */
  done?: boolean;
}) {
  // The render_audit tool schema uses z.unknown(), so narrow the types here.
  const categoryScores = audit.categoryScores as Record<string, CategoryScore>;
  const recommendations = audit.recommendations as AuditRecommendation[];
  // The score's range as get_site_audit gave it ("64 ± 2"), as the audit report shows it.
  const range = audit.totalScore === null ? null : asScoreRange(audit.scoreRange);
  const rangeTip = useScoreRangeTip();
  const rubric = useRubricText();
  const t = useTranslations('audit');

  return (
    <div data-card="box" className="my-3 space-y-5 rounded-lg border bg-card p-4">
      {/* Header */}
      <div className="flex items-center gap-4">
        <ScoreGauge score={audit.totalScore} range={range} />

        <div className="min-w-0 flex-1 space-y-2">
          <h3 data-card-image="skip" className="text-sm font-semibold">
            {t('title')}
          </h3>

          <p className="break-all text-xs text-muted-foreground">{audit.url}</p>

          <p className="text-xs text-muted-foreground">
            {audit.signalsEvaluated ?? '—'} / {audit.signalsTotal ?? '—'} {t('signalsEvaluated')}
          </p>

          {/* What the gauge's "± 2" means, written out for touch screens and screen readers. */}
          {range && <p className="text-xs text-muted-foreground">{rangeTip(range)}</p>}
        </div>
        {done && audit.totalScore !== null && (
          <CardImage card="site-audit" title={t('title')} className="self-start" />
        )}
      </div>

      {/* Category breakdown */}
      <div className="space-y-3">
        <h4 className="text-sm font-medium">{t('categoryBreakdown')}</h4>

        {CATEGORY_META.map((category) => {
          const score = categoryScores[category.key]?.score ?? null;
          const percentage = pct(score);

          return (
            <div key={category.key}>
              <div className="mb-1 flex items-center justify-between text-xs">
                <span>{rubric.category(category.key, category.label)}</span>

                <span className="text-muted-foreground">
                  {percentage === null ? t('na') : `${percentage}/100`}
                </span>
              </div>

              <div className="h-2 overflow-hidden rounded-full bg-muted">
                <div
                  className={cn('h-full rounded-full transition-all', barColor(score))}
                  style={{
                    width: `${percentage ?? 0}%`,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Recommendations */}
      {recommendations.length > 0 && (
        <div className="space-y-2">
          <h4 className="text-sm font-medium">{t('topRecommendations')}</h4>

          <ul className="space-y-2 text-sm text-muted-foreground">
            {recommendations.slice(0, 3).map((rec, index) => (
              <li key={`${rec.signalKey}-${index}`} className="flex gap-2">
                <span>•</span>
                <span>{rec.recommendation}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
