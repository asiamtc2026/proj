import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card">
      <h1>Page not found</h1>
      <p className="note">This page does not exist or the record was removed.</p>
      <p><Link href="/dashboard">Go to Dashboard</Link></p>
    </div>
  );
}
