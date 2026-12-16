import React, { useState } from "react";
import { useAuth } from "../auth/AuthContext";

import { initializeAdmin, needsSetup } from "../auth/authStore";

export default function Login() {
  const setup = needsSetup();
  const { login } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    try {
      if (setup) await initializeAdmin(username, password);
      if (!await login(username, password)) setError("Invalid username or password.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to open this local workspace.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-screen">
      <form className="login-card" onSubmit={handleSubmit}>
        <div className="login-brand">
          <div className="app-brand-mark login-mark" aria-hidden="true"><span /><span /><span /></div>
          <div>
            <h1>UAV Engine Digital Twin</h1>
            <span>{setup ? "Create the first local administrator account" : "Sign in to your local simulator"}</span>
          </div>
        </div>

        <label>
          Username
          <input type="text" required autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        </label>

        <label>
          Password
          <input type="password" required minLength={setup ? 12 : undefined} autoComplete={setup ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>

        {error && <div className="login-error">{error}</div>}

        <button type="submit" className="primary-button" disabled={submitting}>
          {submitting ? "Opening…" : setup ? "Create local account" : "Sign in"}
        </button>

        <p className="login-hint">
          {setup && "Choose a password of 12 or more characters. "}
          <a href="./pitch.html">Explore the offline evidence demo</a>
        </p>
      </form>
    </div>
  );
}