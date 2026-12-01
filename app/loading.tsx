export default function Loading() {
  return (
    <div aria-label="Loading">
      <div className="skeleton-bar" style={{ width: 220, height: 24 }} />
      <div className="skeleton" />
      <div className="skeleton" />
    </div>
  );
}
