import type { Metadata } from "next";
import { CHANGELOG } from "@/lib/changelog";

// Public page: the landing page footer links here, so it must render for
// signed-out visitors ("/changelog" is in publicPaths in src/proxy.ts).

export const metadata: Metadata = {
  title: "Changelog — Job Search",
  description: "What has changed in Job Search, week by week.",
};

function weekOf(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export default function ChangelogPage() {
  return (
    <main className="w-full px-5 py-12 text-sm leading-relaxed">
      {/* The width limit sits inside main: beside the app sidebar, main is stretched to fill the page. */}
      <div className="mx-auto max-w-3xl">
      <h1 className="text-2xl font-bold">Changelog</h1>
      <p className="mt-3 text-secondary">What has changed in Job Search, newest first.</p>
      {CHANGELOG.map((entry) => (
        <section key={entry.date} id={entry.date} className="mt-10 scroll-mt-20">
          <h2 className="text-lg font-semibold">
            <a href={`#${entry.date}`} className="hover:underline">Week of {weekOf(entry.date)}</a>
          </h2>
          <ul className="mt-3 list-disc pl-5">
            {entry.changes.map((change) => <li key={change} className="mt-1.5">{change}</li>)}
          </ul>
        </section>
      ))}
      </div>
    </main>
  );
}
