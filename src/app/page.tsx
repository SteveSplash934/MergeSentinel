export default function HomePage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-background p-6 text-foreground">
      <div className="max-w-xl rounded-lg border border-border bg-card p-6 text-center shadow-sm">
        <h1 className="text-2xl font-semibold tracking-tight">MergeSentinel</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Post-merge GitHub risk watchdog and stakeholder release translator.
        </p>
      </div>
    </main>
  );
}
