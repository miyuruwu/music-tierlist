'use client';

export default function GlobalError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
      <p className="font-mono text-xs text-[var(--semantic-negative)]">Error</p>
      <h1 className="font-display mt-3 text-4xl font-normal leading-tight text-[var(--text-primary)]">
        Something went wrong
      </h1>
      <p className="mt-3 text-sm text-[var(--text-secondary)]">
        An unexpected error interrupted this view. Your saved ranking session is
        still stored locally.
      </p>
      <button
        type="button"
        onClick={reset}
        className="mt-6 inline-flex h-10 items-center rounded-lg bg-[var(--text-primary)] px-4 text-sm font-medium text-[var(--bg-recessed)] transition-[background-color] duration-150 hover:bg-[#e4ddd0]"
      >
        Try again
      </button>
    </main>
  );
}
