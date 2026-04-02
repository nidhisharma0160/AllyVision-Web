import type { ScanSummary } from '@shared/types';

interface SummaryCardsProps {
  summary: ScanSummary | null;
}

export function SummaryCards({ summary }: SummaryCardsProps) {
  const items = [
    { label: 'Images', value: summary?.totalImages ?? 0 },
    { label: 'Missing alt', value: summary?.missingAltCount ?? 0 },
    { label: 'Weak alt', value: summary?.weakAltCount ?? 0 }
  ];

  return (
    <div className="summary-grid" aria-label="Page scan summary">
      {items.map((item) => (
        <section key={item.label} className="card compact-card">
          <p className="card-label">{item.label}</p>
          <p className="card-value">{item.value}</p>
        </section>
      ))}
    </div>
  );
}
