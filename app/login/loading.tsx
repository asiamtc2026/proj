// First-paint fallback for /login: shows the login card shape immediately
// so the page never opens blank while the session check streams in.
export default function LoginLoading() {
  return (
    <div className="login-wrap">
      <div className="login-card" aria-label="Loading">
        <div className="login-brand">
          <div className="logo-mark">Y</div>
          <h1 style={{ fontSize: 20 }}>Younis Melamine</h1>
          <div className="note">Trading Management Software — sign in to continue</div>
        </div>
        <div className="field">
          <label>Email</label>
          <div className="skeleton-bar" style={{ height: 38 }} />
        </div>
        <div className="field">
          <label>Password</label>
          <div className="skeleton-bar" style={{ height: 38 }} />
        </div>
        <div className="skeleton-bar" style={{ height: 40, marginTop: 8 }} />
        <p className="note" style={{ textAlign: "center", marginTop: 12 }}>Loading…</p>
      </div>
    </div>
  );
}
