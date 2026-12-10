"use client";
import dynamic from "next/dynamic";

// The whole app runs in the browser behind Supabase Auth; data access is enforced by database RLS.
const Root = dynamic(() => import("@/components/Root"), { ssr: false, loading: () => <div className="login">Loading…</div> });

export default function Page() {
  return <Root />;
}
