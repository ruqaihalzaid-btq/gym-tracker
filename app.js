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
  if (loaded) renderHistory(); // show or hide the delete buttons
}

// The sign-in box has two modes: "signin" and "signup" (create account).
let authMode = "signin";

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  $("signin-btn").textContent = signup ? "Create account" : "Sign in";
  $("switch-text").textContent = signup ? "Already have an account?" : "No account yet?";
  $("switch-mode").textContent = signup ? "Sign in" : "Create account";
  $("signin-form").password.autocomplete = signup ? "new-password" : "current-password";
  $("signin-form").password.minLength = signup ? 6 : 0;
  $("signin-msg").className = "form-msg wide";
  $("signin-msg").textContent = "";
}

$("switch-mode").addEventListener("click", () => setAuthMode(authMode === "signin" ? "signup" : "signin"));

$("signin-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const btn = $("signin-btn");
  const msg = $("signin-msg");
  const creds = { email: form.email.value.trim(), password: form.password.value };
  btn.disabled = true;
  msg.className = "form-msg wide";

  if (authMode === "signup") {
    msg.textContent = "Creating account…";
    try {
      const back = encodeURIComponent(location.origin + location.pathname);
      const data = await authRequest(`/signup?redirect_to=${back}`, creds);
      if (data.access_token) {
        saveSession(data); // email confirmation is off: signed in straight away
      } else {
        setAuthMode("signin");
        form.password.value = "";
        msg.className = "form-msg wide ok";
        msg.textContent = "Account created. Check your email and click the confirmation link, then sign in here.";
      }
    } catch (err) {
      msg.classList.add("error");
      msg.textContent = /password/i.test(err.message)
        ? "Password too weak: use at least 6 characters."
        : "Couldn't create the account. " + err.message;
    } finally {
      btn.disabled = false;
    }
    return;
  }

  msg.textContent = "Signing in…";
  try {
    saveSession(await authRequest("/token?grant_type=password", creds));
    form.reset();
    msg.textContent = "";
  } catch (err) {
    msg.classList.add("error");
    msg.textContent = /confirm/i.test(err.message)
      ? "Please confirm your email first: click the link we sent you."
      : "Wrong email or password.";
  } finally {
    btn.disabled = false;
  }
});

// After clicking the email confirmation link, Supabase may send you back here
// with the sign-in details in the address (#access_token=…). Use them, then tidy the address.
async function finishEmailLink() {
  const p = new URLSearchParams(location.hash.slice(1));
  if (!p.get("access_token")) return;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const res = await fetch(`${AUTH}/user`, { headers: { ...HEADERS, Authorization: `Bearer ${p.get("access_token")}` } });
    if (!res.ok) return;
    saveSession({
      access_token: p.get("access_token"),
      refresh_token: p.get("refresh_token"),
      expires_in: Number(p.get("expires_in") || 3600),
      user: await res.json(),
    });
  } catch {}
}

$("signout-btn").addEventListener("click", async () => {
  const token = session?.access_token;
  stopEdit();
  saveSession(null);
  if (token) fetch(`${AUTH}/logout`, { method: "POST", headers: { ...HEADERS, Authorization: `Bearer ${token}` } }).catch(() => {});
});

let workouts = [];
let loaded = false; // true once workouts have come back from the database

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
    loaded = true;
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

  // Delete buttons only show when signed in. The database still decides who may delete.
  const canDelete = Boolean(session);
  $("delete-col").hidden = !canDelete;
  const cols = canDelete ? 7 : 6;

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
        ${canDelete ? `<td class="actions">
            <button type="button" class="edit-btn" data-id="${w.id}"
              aria-label="Edit ${esc(w.exercise)} on ${niceDate(w.workout_date)}">Edit</button>
            <button type="button" class="delete-btn" data-id="${w.id}"
              aria-label="Delete ${esc(w.exercise)} on ${niceDate(w.workout_date)}">Delete</button></td>` : ""}
      </tr>`
        )
        .join("")
    : `<tr><td colspan="${cols}" class="empty">No workouts here yet.</td></tr>`;
}

async function deleteWorkout(btn) {
  const id = Number(btn.dataset.id);
  const w = workouts.find((x) => x.id === id);
  if (!w) return;
  const what = `${w.exercise}, ${w.sets} × ${w.reps} at ${kg(w.weight_kg)} (${niceDate(w.workout_date)})`;
  if (!confirm(`Delete this workout?\n\n${what}\n\nThis can't be undone.`)) return;

  btn.disabled = true;
  btn.textContent = "Deleting…";
  try {
    const token = await accessToken();
    if (!token) throw new Error("Your sign-in expired. Please sign in again.");
    const res = await fetch(`${API}?id=eq.${id}`, {
      method: "DELETE",
      headers: { ...HEADERS, Authorization: `Bearer ${token}`, Prefer: "return=representation" },
    });
    if (!res.ok) throw new Error("Couldn't delete. Please try again.");
    const deleted = await res.json();
    // If the database refused (not an owner), nothing comes back.
    if (!deleted.length) throw new Error("This account isn't allowed to delete workouts.");
    workouts = workouts.filter((x) => x.id !== id);
    if (editingId === id) stopEdit();
    render();
  } catch (err) {
    console.error(err);
    alert(err.message);
    btn.disabled = false;
    btn.textContent = "Delete";
  }
}

$("history-body").addEventListener("click", (e) => {
  const del = e.target.closest(".delete-btn");
  if (del) deleteWorkout(del);
  const edit = e.target.closest(".edit-btn");
  if (edit) startEdit(Number(edit.dataset.id));
});

// ---- Edit: load a workout into the "Log a workout" form, then save changes ----
let editingId = null;

function startEdit(id) {
  const w = workouts.find((x) => x.id === id);
  if (!w) return;
  const form = $("workout-form");
  editingId = id;
  form.workout_date.value = w.workout_date;
  if (GROUP_OF[w.exercise]) {
    form.exercise.value = w.exercise;
    form.exercise_other.value = "";
  } else {
    form.exercise.value = OTHER; // not in the list: show it in the "type it" box
    form.exercise_other.value = w.exercise;
  }
  onExerciseChange();
  form.muscle_group.value = w.muscle_group || ""; // keep what was saved
  form.sets.value = w.sets;
  form.reps.value = w.reps;
  form.weight_kg.value = Number(w.weight_kg);
  form.notes.value = w.notes || "";

  $("edit-what").textContent = `${w.exercise} (${niceDate(w.workout_date)})`;
  $("edit-banner").hidden = false;
  $("cancel-edit-btn").hidden = false;
  $("submit-btn").textContent = "Save changes";
  $("form-msg").className = "form-msg wide";
  $("form-msg").textContent = "";
  $("log").scrollIntoView({ behavior: "smooth" });
}

function stopEdit() {
  const form = $("workout-form");
  editingId = null;
  form.reset();
  form.workout_date.value = today();
  onExerciseChange();
  $("edit-banner").hidden = true;
  $("cancel-edit-btn").hidden = true;
  $("submit-btn").textContent = "Save workout";
}

$("cancel-edit-btn").addEventListener("click", () => {
  stopEdit();
  $("form-msg").textContent = "";
});

// ---- Exercise drop-down, grouped by muscle group ----
const OTHER = "__other__";
const EXERCISES = {
  Chest: ["Bench press", "Incline bench press", "Decline bench press", "Dumbbell bench press",
    "Incline dumbbell press", "Chest fly (dumbbell)", "Cable crossover", "Pec deck", "Chest press machine",
    "Push-up", "Dips (chest)"],
  Back: ["Deadlift", "Pull-up", "Chin-up", "Lat pulldown", "Barbell row", "Dumbbell row", "Seated cable row",
    "T-bar row", "Machine row", "Face pull", "Straight-arm pulldown", "Back extension", "Rack pull"],
  Legs: ["Squat", "Front squat", "Leg press", "Hack squat", "Romanian deadlift", "Lunge", "Bulgarian split squat",
    "Leg extension", "Lying leg curl", "Seated leg curl", "Hip thrust", "Glute bridge", "Goblet squat",
    "Step-up", "Hip abduction", "Hip adduction", "Standing calf raise", "Seated calf raise"],
  Shoulders: ["Overhead press", "Dumbbell shoulder press", "Arnold press", "Shoulder press machine",
    "Lateral raise", "Cable lateral raise", "Front raise", "Rear delt fly", "Reverse pec deck", "Upright row",
    "Shrug"],
  Arms: ["Barbell curl", "Dumbbell curl", "Hammer curl", "Preacher curl", "Cable curl", "Concentration curl",
    "Triceps pushdown", "Overhead triceps extension", "Skull crusher", "Close-grip bench press", "Dips (triceps)",
    "Triceps kickback", "Wrist curl"],
  Core: ["Plank", "Crunch", "Cable crunch", "Hanging leg raise", "Lying leg raise", "Russian twist", "Ab wheel",
    "Sit-up", "Side plank", "Mountain climber", "Dead bug"],
  "Full body": ["Clean and press", "Power clean", "Snatch", "Thruster", "Kettlebell swing", "Burpee",
    "Farmer's walk", "Sled push", "Battle ropes", "Rowing machine", "Treadmill", "Stationary bike",
    "Elliptical", "Stair climber", "Jump rope"],
};
const GROUP_OF = Object.fromEntries(
  Object.entries(EXERCISES).flatMap(([group, list]) => list.map((ex) => [ex, group]))
);

function buildExerciseSelect() {
  const select = $("exercise-select");
  select.insertAdjacentHTML(
    "beforeend",
    Object.entries(EXERCISES)
      .map(([group, list]) =>
        `<optgroup label="${esc(group)}">${list.map((ex) => `<option>${esc(ex)}</option>`).join("")}</optgroup>`)
      .join("") + `<option value="${OTHER}">Other (type it)…</option>`
  );
}

function onExerciseChange() {
  const form = $("workout-form");
  const value = form.exercise.value;
  const isOther = value === OTHER;
  $("other-exercise-label").hidden = !isOther;
  form.exercise_other.required = isOther;
  if (isOther) form.exercise_other.focus();
  if (GROUP_OF[value]) form.muscle_group.value = GROUP_OF[value]; // fill muscle group for you
}

$("exercise-select").addEventListener("change", onExerciseChange);

$("workout-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target;
  const data = Object.fromEntries(new FormData(form));
  const exercise = data.exercise === OTHER ? data.exercise_other : data.exercise;
  const row = {
    workout_date: data.workout_date,
    exercise: exercise.trim(),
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
    const editing = editingId !== null;
    const res = await fetch(editing ? `${API}?id=eq.${editingId}` : API, {
      method: editing ? "PATCH" : "POST",
      headers: { ...HEADERS, Authorization: `Bearer ${token}`, Prefer: "return=representation" },
      body: JSON.stringify(row),
    });
    if (res.status === 401 || res.status === 403) throw new Error("not-owner");
    if (!res.ok) throw new Error(await res.text());
    const [saved] = await res.json();
    // An edit the database refused (not an owner) comes back empty.
    if (!saved) throw new Error("not-owner");
    if (editing) workouts = workouts.map((x) => (x.id === saved.id ? saved : x));
    else workouts.unshift(saved);
    workouts.sort((a, b) => b.workout_date.localeCompare(a.workout_date) || b.id - a.id);
    render();
    stopEdit();
    msg.classList.add("ok");
    msg.textContent = `${editing ? "Updated" : "Saved"}: ${saved.exercise}, ${saved.sets} × ${saved.reps} at ${kg(saved.weight_kg)}.`;
  } catch (err) {
    console.error(err);
    msg.classList.add("error");
    msg.textContent =
      err.message === "signed-out" ? "Your sign-in expired. Please sign in again."
      : err.message === "not-owner" ? "This account isn't allowed to change workouts."
      : "Couldn't save. Check every field and try again.";
  } finally {
    btn.disabled = false;
  }
});

$("filter-group").addEventListener("change", renderHistory);
$("sort").addEventListener("change", renderHistory);

$("workout-form").workout_date.value = today();
buildExerciseSelect();
renderAuth();
finishEmailLink();
loadWorkouts();
