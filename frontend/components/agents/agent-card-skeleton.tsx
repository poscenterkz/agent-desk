export function AgentCardSkeleton() {
  return (
    <div className="space-y-4 rounded-card border border-border bg-surface p-5">
      <div className="h-5 w-2/3 rounded bg-background" />
      <div className="h-14 rounded-control bg-background" />
      <div className="h-12 rounded-control bg-background" />
      <div className="h-11 rounded-control bg-background" />
    </div>
  );
}
