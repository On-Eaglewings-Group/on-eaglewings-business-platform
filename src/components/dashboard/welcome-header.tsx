export function WelcomeHeader() {
  return (
    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold text-text-primary tracking-tight">
          Welcome back
        </h1>
        <p className="text-text-secondary">
          Here&apos;s what&apos;s happening with your business today.
        </p>
      </div>
    </div>
  );
}