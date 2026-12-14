const { supabaseUrl, supabaseKey } = window.GYM_CONFIG;
const API = `${supabaseUrl}/rest/v1/workouts`;
const AUTH = `${supabaseUrl}/auth/v1`;
const HEADERS = { apikey: supabaseKey, "Content-Type": "application/json" };
const SESSION_KEY = "ironlog-session";
const $ = (id) => document.getElementById(id);

// ---- Sign in (Supabase Auth). Only a signed-in owner may add workouts. ----
let session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");

function saveSession(s) {
  session = s ? { ...s, expires_at: s.expires_at || Math.floor(Date.now() / 1000) + s.expires_in } : null;
  if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(SESSION_KEY);
  renderAuth();
}

async function authRequest(path, body) {
  const res = await fetch(`${AUTH}${path}`, { method: "POST", headers: HEADERS, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error_description || data.msg || data.message || "Sign-in failed");
  return data;
}

// Returns a valid access token, refreshing it if it is about to expire.
async function accessToken() {
  if (!session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  try {
    saveSession(await authRequest("/token?grant_type=refresh_token", { refresh_token: session.refresh_token }));
    return session.access_token;
  } catch {
    saveSession(null);
    return null;
  }
}

function renderAuth() {
  const signedIn = Boolean(session);
  $("signin-form").hidden = signedIn;
  $("workout-form").hidden = !signedIn;
  $("signed-in").hidden = !signedIn;
  $("signed-in-email").textContent = session?.user?.email || "";
}

$("signin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = $("signin-btn");
  const msg = $("signin-msg");
  btn.disabled = true;
  msg.className = "form-msg wide";
  msg.textContent = "Signing in…";
  try {
    saveSession(await authRequest("/token?grant_type=password", {
      email: form.email.value.trim(),
      password: form.password.value,
    }));
    form.reset();
    msg.textContent = "";
  } catch (err) {
    msg.classList.add("error");
    msg.textContent = "Wrong email or password.";
  } finally {
    btn.disabled = false;
  }
});

$("signout-btn").addEventListener("click", async () => {
  const token = session?.access_token;
  saveSession(null);
  if (token) fetch(`${AUTH}/logout`, { method: "POST", headers: { ...HEADERS, Authorization: `Bearer ${token}` } }).catch(() => {});
});

let workouts = [];

const kg = (n) => `${Number(n).toLocaleString("en", { maximumFractionDigits: 2 })} kg`;
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const niceDate = (d) =>
  new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function loadWorkouts() {
  try {
    const res = await fetch(`${API}?select=*&order=workout_date.desc,id.desc`, { headers: HEADERS });
    if (!res.ok) throw new Error(await res.text());
    workouts = await res.json();
    render();
  } catch (err) {
    console.error(err);
    $("history-body").innerHTML = `<tr><td colspan="6" class="empty">Couldn't load workouts. Check your connection and refresh.</td></tr>`;
  }
}

function render() {
  renderStats();
  renderRecords();
  renderFilters();
  renderHistory();
}

function renderStats() {
  $("stat-count").textContent = workouts.length;
  const top = workouts.reduce((a, w) => (!a || Number(w.weight_kg) > Number(a.weight_kg) ? w : a), null);
  $("stat-heaviest").textContent = top ? kg(top.weight_kg) : "–";
  const volume = workouts.reduce((sum, w) => sum + w.sets * w.reps * Number(w.weight_kg), 0);
  $("stat-volume").textContent = kg(volume);
}

function renderRecords() {
  const best = {};
  for (const w of workouts) {
    const key = w.exercise.trim().toLowerCase();
    if (!best[key] || Number(w.weight_kg) > Number(best[key].weight_kg)) best[key] = w;
  }
  const list = Object.values(best).sort((a, b) => b.weight_kg - a.weight_kg);
  $("records-grid").innerHTML = list.length
    ? list
        .map(
          (w, i) => `
      <article class="record ${i === 0 ? "top" : ""}">
        <span class="record-group">${esc(w.muscle_group || "—")}</span>
        <h3>${esc(w.exercise)}</h3>
        <p class="record-weight">${kg(w.weight_kg)}</p>
        <p class="record-meta">${w.sets} × ${w.reps} · ${niceDate(w.workout_date)}</p>
      </article>`
        )
        .join("")
    : `<p class="empty">No records yet. Log your first workout above.</p>`;

  $("exercise-list").innerHTML = Object.values(best).map((w) => `<option value="${esc(w.exercise)}">`).join("");
}

function renderFilters() {
  const select = $("filter-group");
  const current = select.value;
  const groups = [...new Set(workouts.map((w) => w.muscle_group).filter(Boolean))].sort();
  select.innerHTML =
    `<option value="">All muscle groups</option>` +
    groups.map((g) => `<option ${g === current ? "selected" : ""}>${esc(g)}</option>`).join("");
}

function renderHistory() {
  const group = $("filter-group").value;
  const sort = $("sort").value;
  let rows = workouts.filter((w) => !group || w.muscle_group === group);
  if (sort === "weight") rows = [...rows].sort((a, b) => b.weight_kg - a.weight_kg);

  $("history-body").innerHTML = rows.length
    ? rows
        .map(
          (w) => `
      <tr>
        <td>${niceDate(w.workout_date)}</td>
        <td class="ex">${esc(w.exercise)}</td>
        <td>${w.muscle_group ? `<span class="tag">${esc(w.muscle_group)}</span>` : "—"}</td>
        <td>${w.sets} × ${w.reps}</td>
        <td class="weight">${kg(w.weight_kg)}</td>
        <td class="notes">${esc(w.notes) || "—"}</td>
      </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="empty">No workouts here yet.</td></tr>`;
}

$("workout-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  const row = {
    workout_date: data.workout_date,
    exercise: data.exercise.trim(),
    muscle_group: data.muscle_group || null,
    sets: Number(data.sets),
    reps: Number(data.reps),
    weight_kg: Number(data.weight_kg),
    notes: data.notes.trim() || null,
  };

  const btn = $("submit-btn");
  const msg = $("form-msg");
  btn.disabled = true;
  msg.className = "form-msg wide";
  msg.textContent = "Saving…";

  try {
    const token = await accessToken();
    if (!token) throw new Error("signed-out");
    const res = await fetch(API, {
      method: "POST",
      headers: { ...HEADERS, Authorization: `Bearer ${token}`, Prefer: "return=representation" },
      body: JSON.stringify(row),
    });
    if (res.status === 401 || res.status === 403) throw new Error("not-owner");
    if (!res.ok) throw new Error(await res.text());
    const [saved] = await res.json();
    workouts.unshift(saved);
    workouts.sort((a, b) => b.workout_date.localeCompare(a.workout_date) || b.id - a.id);
    render();
    form.reset();
    form.workout_date.value = today();
    msg.classList.add("ok");
    msg.textContent = `Saved: ${saved.exercise}, ${saved.sets} × ${saved.reps} at ${kg(saved.weight_kg)}.`;
  } catch (err) {
    console.error(err);
    msg.classList.add("error");
    msg.textContent =
      err.message === "signed-out" ? "Your sign-in expired. Please sign in again."
      : err.message === "not-owner" ? "This account isn't allowed to add workouts."
      : "Couldn't save. Check every field and try again.";
  } finally {
    btn.disabled = false;
  }
});

$("filter-group").addEventListener("change", renderHistory);
$("sort").addEventListener("change", renderHistory);

$("workout-form").workout_date.value = today();
renderAuth();
loadWorkouts();
