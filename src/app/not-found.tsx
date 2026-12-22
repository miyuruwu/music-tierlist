import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-xl flex-col items-center justify-center px-6 py-16 text-center">
      <p className="font-mono text-xs tabular-nums text-[var(--accent)]">404</p>
      <h1 className="font-display mt-3 text-4xl font-normal leading-tight text-[var(--text-primary)]">
        Page not found
      </h1>
      <p className="mt-3 text-sm text-[var(--text-secondary)]">
        The link you followed does not match any page on Playlist Tierlist.
      </p>
      <Link
        href="/"
        className="mt-6 inline-flex h-10 items-center rounded-lg bg-[var(--text-primary)] px-4 text-sm font-medium text-[var(--bg-recessed)] transition-[background-color] duration-150 hover:bg-[#e4ddd0]"
      >
        Back to Playlist Tierlist
      </Link>
    </main>
  );
}
