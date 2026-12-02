// First-paint fallback: branded and clearly visible so a slow first load
// never looks like a blank page.
export default function Loading() {
  return (
    <div aria-label="Loading">
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 16 }}>
        <div className="logo-mark">Y</div>
        <div>
          <div style={{ fontWeight: 600 }}>Younis Melamine</div>
          <div className="note">Loading…</div>
        </div>
      </div>
      <div className="skeleton-bar" style={{ width: 220, height: 24 }} />
      <div className="skeleton" />
      <div className="skeleton" />
    </div>
  );
}
