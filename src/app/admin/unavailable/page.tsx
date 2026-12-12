import Link from "next/link";

export const dynamic = "force-dynamic";

// Shown when Supabase Auth could not answer (outage, network failure, rate limit).
// Not "sign in again" and not "no access": nothing is known about this visitor.
// A plain link retries; there is no automatic retry loop.
export default function AdminUnavailablePage() {
  return (
    <main className="mx-auto w-full max-w-md px-4 py-12 sm:px-6">
      <h1 className="text-3xl font-bold">We can&apos;t verify access right now.</h1>
      <p className="mt-4">Please try again in a moment.</p>
      <Link href="/admin" className="mt-6 inline-block underline">Try again</Link>
    </main>
  );
}
