"use client";

// Last-resort fallback when even the root layout fails to render.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", padding: 40, textAlign: "center" }}>
        <h1 style={{ fontSize: 20 }}>Something went wrong</h1>
        <p style={{ color: "#555" }}>
          The page could not load. This usually happens right after an update.
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{ padding: "10px 20px", fontSize: 15, cursor: "pointer" }}
        >
          Reload page
        </button>
        <button
          type="button"
          onClick={() => retry()}
          style={{ padding: "10px 20px", fontSize: 15, cursor: "pointer", marginLeft: 8 }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
