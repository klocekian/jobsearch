import { notFound } from "next/navigation";
import { reviewLoginEnabled } from "@/lib/review-login";

export const dynamic = "force-dynamic";

export default async function ReviewLoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  if (!reviewLoginEnabled()) notFound();
  const { error } = await searchParams;

  return (
    <main className="mx-auto mt-24 max-w-sm px-6">
      <h1 className="text-xl font-semibold">Reviewer sign-in</h1>
      <p className="mt-2 text-sm text-slate-600">
        For Chrome Web Store review. This opens a test account with made-up details.
      </p>
      <form method="post" action="/api/auth/review-login" className="mt-6 space-y-3">
        <label className="block text-sm font-medium" htmlFor="password">Password</label>
        <input
          id="password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className="w-full rounded-md border border-slate-300 px-3 py-2"
        />
        {error && <p className="text-sm text-red-700">That password isn&apos;t right.</p>}
        <button type="submit" className="w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-semibold text-white">
          Sign in
        </button>
      </form>
    </main>
  );
}
