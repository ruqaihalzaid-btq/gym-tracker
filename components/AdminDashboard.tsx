"use client";

// Admin page (/admin). Only accounts on the owners list can see it: the database
// function admin_overview() checks that and refuses everyone else. It shows totals and
// a list of accounts with counts only: never anyone's workouts, medical records or files.
import { useCallback, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { niceDate } from "@/lib/format";
import AuthBox from "./AuthBox";

type Totals = {
  users: number;
  confirmed_users: number;
  new_users_7d: number;
  active_users_7d: number;
  workouts: number;
  workouts_7d: number;
  medical_records: number;
  training_plans: number;
  photographers: number;
  gallery_photos: number;
  files: number;
  files_mb: number;
};
type UserRow = {
  email: string;
  created_at: string;
  last_sign_in_at: string | null;
  confirmed: boolean;
  is_admin: boolean;
  is_photographer: boolean;
  gallery_photos: number;
  workouts: number;
  medical_records: number;
  training_plans: number;
  files: number;
};
type Overview = { totals: Totals; users: UserRow[] };
type State =
  | { kind: "loading" }
  | { kind: "signed-out" }
  | { kind: "not-admin" }
  | { kind: "error"; text: string }
  | { kind: "ok"; data: Overview; at: Date };

const day = (iso: string | null) => (iso ? niceDate(iso.slice(0, 10)) : "never");
const fmt = (n: number) => Number(n).toLocaleString("en");

export default function AdminDashboard() {
  const [session, setSession] = useState<Session | null>(null);
  const [checked, setChecked] = useState(false);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [query, setQuery] = useState("");

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecked(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    const { data, error } = await supabase.rpc("admin_overview");
    if (error) {
      if (error.code === "42501") return setState({ kind: "not-admin" });
      console.error(error);
      return setState({ kind: "error", text: "Couldn't load the admin data. Please try again." });
    }
    setState({ kind: "ok", data: data as Overview, at: new Date() });
  }, []);

  useEffect(() => {
    if (!checked) return;
    if (!session) setState({ kind: "signed-out" });
    else load();
  }, [checked, session, load]);

  const users =
    state.kind === "ok"
      ? state.data.users.filter((u) => u.email?.toLowerCase().includes(query.trim().toLowerCase()))
      : [];

  return (
    <>
      <header className="nav">
        <a href="/" className="logo">
          IRON<span>LOG</span>
        </a>
        <nav>
          <a href="/">Back to the site</a>
          {session && (
            <button type="button" className="link-btn" onClick={() => supabase.auth.signOut()}>
              Sign out
            </button>
          )}
        </nav>
      </header>

      <main className="section admin">
        <div className="admin-head">
          <h1 className="section-title">Admin</h1>
          {state.kind === "ok" && (
            <p className="record-meta">
              Updated {state.at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })} ·{" "}
              <button type="button" className="link-btn" onClick={load}>
                Refresh
              </button>
            </p>
          )}
        </div>

        {state.kind === "loading" && <p className="empty">Loading…</p>}
        {state.kind === "signed-out" && (
          <>
            <p className="admin-note">Sign in with an admin account to see this page.</p>
            <AuthBox />
          </>
        )}
        {state.kind === "not-admin" && (
          <p className="admin-note">
            This account isn&apos;t an admin. <a href="/">Go back to the site</a>.
          </p>
        )}
        {state.kind === "error" && <p className="admin-note ai-error">{state.text}</p>}

        {state.kind === "ok" && (
          <>
            <div className="admin-stats">
              <Stat label="Accounts" value={fmt(state.data.totals.users)} sub={`${fmt(state.data.totals.confirmed_users)} confirmed email`} />
              <Stat label="New this week" value={fmt(state.data.totals.new_users_7d)} sub="accounts made in 7 days" />
              <Stat label="Active this week" value={fmt(state.data.totals.active_users_7d)} sub="signed in in 7 days" />
              <Stat label="Workouts" value={fmt(state.data.totals.workouts)} sub={`${fmt(state.data.totals.workouts_7d)} in 7 days`} />
              <Stat label="Medical records" value={fmt(state.data.totals.medical_records)} sub="all accounts" />
              <Stat label="Training schedules" value={fmt(state.data.totals.training_plans)} sub="all accounts" />
              <Stat label="Photographers" value={fmt(state.data.totals.photographers)} sub={`${fmt(state.data.totals.gallery_photos)} gallery photos`} />
              <Stat label="Files" value={fmt(state.data.totals.files)} sub={`${state.data.totals.files_mb} MB in the bucket`} />
            </div>

            <div className="admin-users-head">
              <h2>Accounts</h2>
              <input
                type="search"
                className="admin-search"
                placeholder="Search by email"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Search accounts by email"
              />
            </div>
            <div className="card table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Email</th>
                    <th>Joined</th>
                    <th>Last sign-in</th>
                    <th className="num">Workouts</th>
                    <th className="num">Medical</th>
                    <th className="num">Schedules</th>
                    <th className="num">Files</th>
                    <th className="num">Photos</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.email + u.created_at}>
                      <td>
                        {u.email}
                        {u.is_admin && <span className="tag">admin</span>}
                        {u.is_photographer && <span className="tag">photographer</span>}
                        {!u.confirmed && <span className="tag tag-warn">email not confirmed</span>}
                      </td>
                      <td>{day(u.created_at)}</td>
                      <td>{day(u.last_sign_in_at)}</td>
                      <td className="num">{fmt(u.workouts)}</td>
                      <td className="num">{fmt(u.medical_records)}</td>
                      <td className="num">{fmt(u.training_plans)}</td>
                      <td className="num">{fmt(u.files)}</td>
                      <td className="num">{fmt(u.gallery_photos)}</td>
                    </tr>
                  ))}
                  {!users.length && (
                    <tr>
                      <td colSpan={8} className="empty">
                        No accounts match.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="record-meta">
              Counts only. Admins can&apos;t see anyone&apos;s workouts, medical records or files from here: those stay
              private to each account.
            </p>
          </>
        )}
      </main>
    </>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="stat admin-stat">
      <strong>{value}</strong>
      <span>{label}</span>
      <small>{sub}</small>
    </div>
  );
}
