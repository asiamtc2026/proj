"use client";

// Fallback UI for unexpected runtime errors (e.g. a stale page after a new
// deployment). Shows a friendly reload screen instead of a blank page.
export default function Error({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="login-wrap">
      <div className="login-card" style={{ textAlign: "center" }}>
        <div className="logo-mark" style={{ margin: "0 auto" }}>Y</div>
        <h1 style={{ fontSize: 20, marginTop: 12 }}>Something went wrong</h1>
        <p className="note" style={{ marginTop: 8 }}>
          The page could not load. This usually happens right after an update.
          Reload the page and it should work.
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", marginTop: 16 }}>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => window.location.reload()}
          >
            Reload page
          </button>
          <button type="button" className="btn" onClick={() => retry()}>
            Try again
          </button>
        </div>
      </div>
    </div>
  );
}
