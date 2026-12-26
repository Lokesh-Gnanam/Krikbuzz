"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";

export interface ClientUser {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}

interface AuthDialogProps {
  open: boolean;
  reason?: string;
  onClose: () => void;
  onAuthenticated: (token: string, user: ClientUser) => void;
}

export function AuthDialog({ open, reason, onClose, onAuthenticated }: AuthDialogProps) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    const id = window.setTimeout(() => emailRef.current?.focus(), 40);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/signup";
      const payload =
        mode === "login"
          ? { email: email.trim(), password }
          : { email: email.trim(), password, name: name.trim() };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        token?: string;
        user?: ClientUser;
        error?: string;
      };
      if (!res.ok || !data.token || !data.user) {
        setError(data.error ?? "Authentication failed. Please check your details.");
        return;
      }
      setPassword("");
      onAuthenticated(data.token, data.user);
    } catch {
      setError("Network error. Please retry.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#142130]/45 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-dialog-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-md rounded-2xl bg-[#FFFFFF] p-5 shadow-2xl ring-1 ring-[#8EA8C3]/50">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2 id="auth-dialog-title" className="text-lg font-extrabold text-[#142130]">
              {mode === "login" ? "Sign in to Krikbuzz" : "Create fan account"}
            </h2>
            {reason && (
              <p className="mt-1 text-xs font-medium text-[#733900]">{reason}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sign in dialog"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-[#ECF2F6] text-[#142130] hover:bg-[#DDE7EE]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-1 rounded-xl bg-[#ECF2F6] p-1">
          {(["login", "signup"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                setMode(tab);
                setError(null);
              }}
              className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                mode === tab ? "bg-[#FFFFFF] text-[#142130] shadow-sm" : "text-[#586F85]"
              }`}
            >
              {tab === "login" ? "Sign in" : "Sign up"}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode === "signup" && (
            <div>
              <label htmlFor="auth-name" className="block text-xs font-semibold text-[#3D5266]">
                Display name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 min-h-[44px] w-full rounded-xl border border-[#8EA8C3]/55 bg-[#F9FCFC] px-3 text-sm text-[#142130]"
                placeholder="e.g. Rohan Verma"
              />
            </div>
          )}

          <div>
            <label htmlFor="auth-email" className="block text-xs font-semibold text-[#3D5266]">
              Email
            </label>
            <input
              ref={emailRef}
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-[#8EA8C3]/55 bg-[#F9FCFC] px-3 text-sm text-[#142130]"
              placeholder="fan@example.com"
            />
          </div>

          <div>
            <label htmlFor="auth-password" className="block text-xs font-semibold text-[#3D5266]">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={mode === "signup" ? 8 : 1}
              autoComplete={mode === "login" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 min-h-[44px] w-full rounded-xl border border-[#8EA8C3]/55 bg-[#F9FCFC] px-3 text-sm text-[#142130]"
              placeholder={mode === "signup" ? "Min 8 chars, letters + digits" : "Your password"}
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-xl bg-[#F6E5E5] px-3 py-2 text-xs font-medium text-[#9E1F34] ring-1 ring-[#D4BEBE]"
            >
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="min-h-[44px] w-full rounded-xl bg-[#FA9500] px-4 text-sm font-extrabold text-[#142130] transition-colors hover:bg-[#E58800] disabled:opacity-60"
          >
            {submitting
              ? "Please wait..."
              : mode === "login"
                ? "Sign in"
                : "Create fan account"}
          </button>
        </form>
      </div>
    </div>
  );
}
