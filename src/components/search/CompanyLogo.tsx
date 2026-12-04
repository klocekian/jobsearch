"use client";

import { useState } from "react";
import type { JobRow } from "@/lib/db/jobs";
import styles from "./search.module.css";

/**
 * The company's icon when one is known, over its first two letters, which show
 * while the icon loads and stay when there's none. A job not yet looked up asks
 * its own logo route, which looks the company up once.
 */
export function CompanyLogo({ job }: { job: Pick<JobRow, "id" | "company" | "company_domain"> }) {
  const src = job.company_domain ? `/api/logos/${job.company_domain}` : job.company_domain === null ? `/api/jobs/${job.id}/logo` : null;
  const [state, setState] = useState<{ src: string | null; status: "loading" | "loaded" | "failed" }>({ src, status: "loading" });
  // A new src (the job's domain was looked up or edited) starts over.
  const status = state.src === src ? state.status : "loading";
  if (state.src !== src) setState({ src, status: "loading" });
  return <span className={styles.companyLogo} aria-hidden="true">
    {(job.company || "?").slice(0, 2).toUpperCase()}
    {/* A small icon from our own route; next/image's resizing has nothing to add. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    {src && status !== "failed" && <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      data-loaded={status === "loaded"}
      // An image already in the cache can finish before React attaches onLoad.
      ref={(img) => { if (img?.complete && img.naturalWidth > 0 && status === "loading") setState({ src, status: "loaded" }); }}
      onLoad={() => setState({ src, status: "loaded" })}
      onError={() => setState({ src, status: "failed" })}
    />}
  </span>;
}
