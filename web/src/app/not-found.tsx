import Link from "next/link";

/** 404 for unknown pages, and for scenarios or teams that don't exist (see proxy.ts). */
export default function NotFound() {
  return (
    <div role="status" className="mx-auto max-w-xl rounded-lg border border-line bg-panel p-6">
      <h1 className="text-lg font-semibold">Not found</h1>
      <p className="mt-2 text-sm text-muted">
        There&apos;s nothing at this address. A scenario may have been deleted, or the link may be mistyped.
      </p>
      <Link href="/scenarios" className="mt-4 inline-flex min-h-11 items-center rounded-md bg-accent px-4 font-medium text-on-accent">
        Go to scenarios
      </Link>
    </div>
  );
}
