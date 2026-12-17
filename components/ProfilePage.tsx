"use client";

// Profile page (/profile): your name, goal, weight/height and photo, your account
// type and totals, and password change. Everything here is private to you
// (sql/16_profiles.sql); the counts come from your own rows only.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { kg, niceDate } from "@/lib/format";
import AuthBox from "./AuthBox";

const BUCKET = "avatars";
const TYPES = ["image/jpeg", "image/png", "image/webp"];

type Profile = {
  display_name: string | null;
  goal: string | null;
  weight_kg: number | null;
  height_cm: number | null;
  avatar_path: string | null;
};
type Counts = { workouts: number; volume: number; best: number; medical: number; plans: number; photos: number };
type Msg = { text: string; error?: boolean };

const EMPTY: Profile = { display_name: null, goal: null, weight_kg: null, height_cm: null, avatar_path: null };

export default function ProfilePage() {
  const [session, setSession] = useState<Session | null>(null);
  const [checked, setChecked] = useState(false);
  const [profile, setProfile] = useState<Profile>(EMPTY);
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [roles, setRoles] = useState({ admin: false, photographer: false });
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState<Msg>({ text: "" });
  const [pwMsg, setPwMsg] = useState<Msg>({ text: "" });
  const [busy, setBusy] = useState(false);
  const photoInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecked(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id;

  const showAvatar = useCallback(async (path: string | null) => {
    if (!path) return setAvatarUrl(null);
    const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
    setAvatarUrl(data?.signedUrl ?? null);
  }, []);

  const load = useCallback(async () => {
    if (!userId) return;
    const [p, w, m, t, g, a, ph] = await Promise.all([
      supabase.from("profiles").select("display_name, goal, weight_kg, height_cm, avatar_path").eq("user_id", userId).maybeSingle(),
      supabase.from("workouts").select("weight_kg, sets, reps").eq("user_id", userId),
      supabase.from("medical_records").select("id", { count: "exact", head: true }).eq("user_id", userId),
      supabase.from("training_plans").select("id", { count: "exact", head: true }).eq("user_id", userId),
      supabase.from("gallery_photos").select("id", { count: "exact", head: true }).eq("user_id", userId),
      supabase.from("owners").select("user_id").eq("user_id", userId).maybeSingle(),
      supabase.from("photographers").select("user_id").eq("user_id", userId).maybeSingle(),
    ]);
    const prof = (p.data as Profile | null) ?? EMPTY;
    setProfile(prof);
    showAvatar(prof.avatar_path);
    const rows = (w.data ?? []) as { weight_kg: number; sets: number; reps: number }[];
    setCounts({
      workouts: rows.length,
      volume: rows.reduce((s, r) => s + Number(r.weight_kg) * r.sets * r.reps, 0),
      best: rows.reduce((b, r) => Math.max(b, Number(r.weight_kg)), 0),
      medical: m.count ?? 0,
      plans: t.count ?? 0,
      photos: g.count ?? 0,
    });
    setRoles({ admin: Boolean(a.data), photographer: Boolean(ph.data) });
    setLoaded(true);
  }, [userId, showAvatar]);

  useEffect(() => {
    setLoaded(false);
    load();
  }, [load]);

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const num = (k: string) => {
      const v = String(f.get(k) ?? "").trim();
      return v === "" ? null : Number(v);
    };
    const next = {
      display_name: String(f.get("display_name") ?? "").trim().slice(0, 60) || null,
      goal: String(f.get("goal") ?? "").trim().slice(0, 300) || null,
      weight_kg: num("weight_kg"),
      height_cm: num("height_cm"),
    };
    setBusy(true);
    const { error } = await supabase
      .from("profiles")
      .upsert({ user_id: userId, ...next, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) {
      console.error(error);
      return setMsg({ text: "Couldn't save. Check the numbers (weight 20–400 kg, height 80–260 cm).", error: true });
    }
    setProfile((p) => ({ ...p, ...next }));
    setMsg({ text: "Saved." });
  }

  async function changePhoto(file: File | undefined) {
    if (!file || !userId) return;
    if (!TYPES.includes(file.type)) return setMsg({ text: "Please choose a JPG, PNG or WEBP photo.", error: true });
    if (file.size > 5 * 1024 * 1024) return setMsg({ text: "That photo is over 5 MB.", error: true });
    setMsg({ text: "Uploading photo…" });
    const path = `${userId}/${Date.now()}.${file.type.split("/")[1]}`;
    const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type });
    if (upErr) return setMsg({ text: "Couldn't upload the photo. Please try again.", error: true });
    const { error } = await supabase
      .from("profiles")
      .upsert({ user_id: userId, avatar_path: path, updated_at: new Date().toISOString() });
    if (error) {
      await supabase.storage.from(BUCKET).remove([path]);
      return setMsg({ text: "Couldn't save the photo. Please try again.", error: true });
    }
    if (profile.avatar_path) await supabase.storage.from(BUCKET).remove([profile.avatar_path]);
    setProfile((p) => ({ ...p, avatar_path: path }));
    showAvatar(path);
    setMsg({ text: "Photo updated." });
  }

  async function removePhoto() {
    if (!profile.avatar_path || !userId) return;
    const old = profile.avatar_path;
    const { error } = await supabase.from("profiles").update({ avatar_path: null }).eq("user_id", userId);
    if (error) return setMsg({ text: "Couldn't remove the photo.", error: true });
    await supabase.storage.from(BUCKET).remove([old]);
    setProfile((p) => ({ ...p, avatar_path: null }));
    setAvatarUrl(null);
    setMsg({ text: "Photo removed." });
  }

  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const pw = (form.elements.namedItem("pw") as HTMLInputElement).value;
    const pw2 = (form.elements.namedItem("pw2") as HTMLInputElement).value;
    if (pw.length < 6) return setPwMsg({ text: "Use at least 6 characters.", error: true });
    if (pw !== pw2) return setPwMsg({ text: "The two passwords don't match.", error: true });
    const { error } = await supabase.auth.updateUser({ password: pw });
    if (error) return setPwMsg({ text: error.message || "Couldn't change the password.", error: true });
    form.reset();
    setPwMsg({ text: "Password changed." });
  }

  const user = session?.user;
  const name = profile.display_name || user?.email?.split("@")[0] || "";
  const bmi =
    profile.weight_kg && profile.height_cm
      ? (Number(profile.weight_kg) / (Number(profile.height_cm) / 100) ** 2).toFixed(1)
      : null;

  return (
    <>
      <header className="nav">
        <a href="/" className="logo">
          IRON<span>LOG</span>
        </a>
        <nav>
          <a href="/">Back to the site</a>
          {roles.admin && <a href="/admin">Admin</a>}
          {session && (
            <button type="button" className="link-btn" onClick={() => supabase.auth.signOut()}>
              Sign out
            </button>
          )}
        </nav>
      </header>

      <main className="section profile">
        <h1 className="section-title">Profile</h1>

        {!checked && <p className="empty">Loading…</p>}
        {checked && !session && (
          <>
            <p className="admin-note">Sign in to see your profile.</p>
            <AuthBox />
          </>
        )}

        {user && (
          <>
            <div className="card profile-head">
              <div className="avatar">
                {avatarUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={avatarUrl} alt="Your profile photo" />
                ) : (
                  <span>{name.slice(0, 1).toUpperCase()}</span>
                )}
              </div>
              <div className="profile-id">
                <h2>{name}</h2>
                <p className="record-meta">{user.email}</p>
                <p>
                  <span className="tag">member</span>
                  {roles.photographer && <span className="tag">photographer</span>}
                  {roles.admin && <span className="tag">admin</span>}
                </p>
                <p className="record-meta">Joined {niceDate(user.created_at.slice(0, 10))}</p>
                <div className="form-actions">
                  <button type="button" className="btn btn-ghost" onClick={() => photoInput.current?.click()}>
                    {avatarUrl ? "Change photo" : "Add photo"}
                  </button>
                  {avatarUrl && (
                    <button type="button" className="link-btn danger" onClick={removePhoto}>
                      Remove photo
                    </button>
                  )}
                  <input
                    ref={photoInput}
                    type="file"
                    accept={TYPES.join(",")}
                    hidden
                    onChange={(e) => {
                      changePhoto(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
            </div>

            {counts && (
              <div className="admin-stats">
                <Stat label="Exercises logged" value={String(counts.workouts)} />
                <Stat label="Heaviest lift" value={kg(counts.best)} />
                <Stat label="Total volume" value={kg(counts.volume)} />
                <Stat label="Medical records" value={String(counts.medical)} />
                <Stat label="Training schedules" value={String(counts.plans)} />
                {roles.photographer && <Stat label="Gallery photos" value={String(counts.photos)} />}
                {bmi && <Stat label="BMI" value={bmi} />}
              </div>
            )}

            {loaded && (
              <form className="card form" onSubmit={save} key={profile.display_name + String(profile.weight_kg)}>
                <h2 className="wide form-heading">About you</h2>
                <label>
                  Name
                  <input name="display_name" maxLength={60} defaultValue={profile.display_name ?? ""} placeholder="Your name" />
                </label>
                <label>
                  Weight (kg)
                  <input name="weight_kg" type="number" step="0.1" min="20" max="400" defaultValue={profile.weight_kg ?? ""} />
                </label>
                <label>
                  Height (cm)
                  <input name="height_cm" type="number" step="0.1" min="80" max="260" defaultValue={profile.height_cm ?? ""} />
                </label>
                <label className="wide">
                  Fitness goal
                  <textarea name="goal" maxLength={300} rows={3} defaultValue={profile.goal ?? ""} placeholder="e.g. Squat 100 kg by summer" />
                </label>
                <button type="submit" className="btn" disabled={busy}>
                  {busy ? "Saving…" : "Save profile"}
                </button>
                <p className={`form-msg wide ${msg.error ? "error" : "ok"}`} role="status">
                  {msg.text}
                </p>
              </form>
            )}

            <form className="card form profile-pw" onSubmit={changePassword}>
              <h2 className="wide form-heading">Change password</h2>
              <label>
                New password
                <input name="pw" type="password" autoComplete="new-password" minLength={6} required />
              </label>
              <label>
                Type it again
                <input name="pw2" type="password" autoComplete="new-password" minLength={6} required />
              </label>
              <button type="submit" className="btn">
                Change password
              </button>
              <p className={`form-msg wide ${pwMsg.error ? "error" : "ok"}`} role="status">
                {pwMsg.text}
              </p>
            </form>

            <p className="record-meta">Your profile is private: only you can see it.</p>
          </>
        )}
      </main>
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="card stat admin-stat">
      <strong>{value}</strong>
      <span>{label}</span>
    </div>
  );
}
