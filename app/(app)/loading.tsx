export default function AppLoading() {
  return (
    <div aria-label="Loading">
      <div className="skeleton-bar" style={{ width: 220, height: 26, marginBottom: 16 }} />
      <div className="stat-grid">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="skeleton" style={{ minHeight: 84, marginBottom: 0 }} />
        ))}
      </div>
      <div className="skeleton-card">
        <div className="skeleton-bar" style={{ width: "40%" }} />
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="skeleton-bar" style={{ width: `${92 - i * 7}%` }} />
        ))}
      </div>
    </div>
  );
}
