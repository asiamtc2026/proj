"use client";

import { useEffect, useState } from "react";

type ToastItem = { id: number; message: string; error?: boolean };

/** Fire a toast from anywhere in the client: toast("Sale saved."). */
export function toast(message: string, error = false) {
  window.dispatchEvent(new CustomEvent("ym-toast", { detail: { message, error } }));
}

export function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);

  useEffect(() => {
    let seq = 0;
    const onToast = (e: Event) => {
      const detail = (e as CustomEvent<{ message: string; error?: boolean }>).detail;
      const id = ++seq;
      setItems((prev) => [...prev.slice(-3), { id, message: detail.message, error: detail.error }]);
      setTimeout(() => setItems((prev) => prev.filter((t) => t.id !== id)), 4200);
    };
    window.addEventListener("ym-toast", onToast);
    return () => window.removeEventListener("ym-toast", onToast);
  }, []);

  if (!items.length) return null;
  return (
    <div className="toast-wrap" role="status" aria-live="polite">
      {items.map((t) => (
        <div key={t.id} className={t.error ? "toast error-toast" : "toast"}>
          <span aria-hidden="true">{t.error ? "⚠" : "✓"}</span>
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
