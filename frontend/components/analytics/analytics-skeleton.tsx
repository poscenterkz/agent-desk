import { Card } from '@/components/ui';

export function AnalyticsSkeleton() {
  return (
    <div
      className="flex flex-col gap-6 animate-pulse"
      aria-busy="true"
      aria-label="Загрузка аналитики"
    >
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map(i => (
          <Card key={i} className="flex flex-col gap-2 p-5">
            <div className="h-3 w-24 bg-border/80 rounded" />
            <div className="h-7 w-28 bg-border rounded" />
            <div className="h-2.5 w-32 bg-border/60 rounded" />
          </Card>
        ))}
      </div>

      <div className="h-12 w-full rounded-card bg-surface border border-border" />

      <Card className="flex flex-col gap-4 p-5">
        <div className="flex justify-between items-center">
          <div className="h-4 w-36 bg-border rounded" />
          <div className="h-8 w-60 bg-border/70 rounded" />
        </div>
        <div className="h-60 w-full bg-background rounded" />
      </Card>

      <div className="grid grid-cols-1 gap-6">
        <Card className="p-5 flex flex-col gap-3">
          <div className="h-4 w-28 bg-border rounded" />
          <div className="h-36 w-full bg-background rounded" />
        </Card>

        <Card className="p-5 flex flex-col gap-3">
          <div className="h-4 w-24 bg-border rounded" />
          <div className="h-36 w-full bg-background rounded" />
        </Card>

        <Card className="p-5 flex flex-col gap-3">
          <div className="h-4 w-32 bg-border rounded" />
          <div className="h-20 w-full bg-background rounded" />
        </Card>
      </div>
    </div>
  );
}
