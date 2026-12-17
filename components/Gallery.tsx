"use client";

// Members' photo gallery. Every signed-in member can look; photographers (chosen at
// sign-up) can upload photos and edit or delete their own. The database and the
// private "gallery" bucket enforce all of this (sql/15_photographers.sql).
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/lib/supabase";
import { niceDate } from "@/lib/format";

const BUCKET = "gallery";
const TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_MB = 10;

type Photo = { id: number; created_at: string; user_id: string; path: string; caption: string | null; url?: string };

const safeName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(-80) || "photo.jpg";

export default function Gallery({ userId, isPhotographer }: { userId: string; isPhotographer: boolean }) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [msg, setMsg] = useState<{ text: string; error?: boolean }>({ text: "" });
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);
  const [open, setOpen] = useState<Photo | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("gallery_photos")
      .select("id, created_at, user_id, path, caption")
      .order("created_at", { ascending: false })
      .limit(60);
    if (error) {
      console.error(error);
      setLoaded(true);
      return;
    }
    const rows = (data ?? []) as Photo[];
    // The bucket is private: get short-lived links for the photos on screen.
    const { data: links } = rows.length
      ? await supabase.storage.from(BUCKET).createSignedUrls(rows.map((r) => r.path), 3600)
      : { data: [] };
    const byPath = new Map((links ?? []).map((l) => [l.path, l.signedUrl]));
    setPhotos(rows.map((r) => ({ ...r, url: byPath.get(r.path) ?? undefined })));
    setLoaded(true);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function upload(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const file = fileInput.current?.files?.[0];
    const caption = (form.elements.namedItem("caption") as HTMLInputElement).value.trim().slice(0, 200);
    if (!file) return setMsg({ text: "Choose a photo first.", error: true });
    if (!TYPES.includes(file.type)) return setMsg({ text: "Please choose a JPG, PNG or WEBP photo.", error: true });
    if (file.size > MAX_MB * 1024 * 1024) return setMsg({ text: `That photo is over ${MAX_MB} MB.`, error: true });

    setBusy(true);
    setMsg({ text: "Uploading…" });
    const path = `${userId}/${Date.now()}-${safeName(file.name)}`;
    const { error: upError } = await supabase.storage.from(BUCKET).upload(path, file, { contentType: file.type });
    if (upError) {
      console.error(upError);
      setBusy(false);
      return setMsg({ text: "Couldn't upload the photo. Please try again.", error: true });
    }
    const { error } = await supabase.from("gallery_photos").insert({ path, caption: caption || null });
    if (error) {
      console.error(error);
      await supabase.storage.from(BUCKET).remove([path]);
      setBusy(false);
      return setMsg({ text: "Couldn't save the photo. Please try again.", error: true });
    }
    form.reset();
    setBusy(false);
    setMsg({ text: "Uploaded! Members can see it in the gallery now." });
    load();
  }

  async function saveCaption(p: Photo, caption: string) {
    const { error } = await supabase
      .from("gallery_photos")
      .update({ caption: caption.trim().slice(0, 200) || null })
      .eq("id", p.id);
    if (error) return alert("Couldn't save the caption. Please try again.");
    setPhotos((list) => list.map((x) => (x.id === p.id ? { ...x, caption: caption.trim() || null } : x)));
    setEditing(null);
  }

  async function remove(p: Photo) {
    if (!confirm("Delete this photo from the gallery? This can't be undone.")) return;
    const { data, error } = await supabase.from("gallery_photos").delete().eq("id", p.id).select();
    if (error || !data?.length) return alert("Couldn't delete the photo. Please try again.");
    await supabase.storage.from(BUCKET).remove([p.path]);
    setPhotos((list) => list.filter((x) => x.id !== p.id));
    if (open?.id === p.id) setOpen(null);
  }

  return (
    <section id="gallery" className="section">
      <h2 className="section-title">Gallery</h2>
      <p className="gallery-intro">
        Gym photos from our photographers. Only signed-in members can see them.
        {isPhotographer && <span className="tag">You&apos;re a photographer</span>}
      </p>

      {isPhotographer && (
        <form className="card form gallery-upload" onSubmit={upload}>
          <label>
            Photo
            <input ref={fileInput} type="file" name="photo" accept={TYPES.join(",")} required />
          </label>
          <label className="gallery-caption">
            Caption (optional)
            <input type="text" name="caption" maxLength={200} placeholder="e.g. Morning deadlift session" />
          </label>
          <button type="submit" className="btn" disabled={busy}>
            {busy ? "Uploading…" : "Upload photo"}
          </button>
          {msg.text && (
            <p className={`form-msg wide ${msg.error ? "error" : "ok"}`} role="status">
              {msg.text}
            </p>
          )}
        </form>
      )}

      {loaded && !photos.length && (
        <p className="empty">
          No photos yet.{isPhotographer ? " Upload the first one above." : " Our photographers will add some soon."}
        </p>
      )}

      <div className="gallery-grid">
        {photos.map((p) => {
          const mine = p.user_id === userId;
          return (
            <figure key={p.id} className="gallery-item">
              <button type="button" className="gallery-thumb" onClick={() => setOpen(p)} aria-label="Open photo">
                {p.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.url} alt={p.caption || "Gym photo"} loading="lazy" />
                ) : (
                  <span className="empty">Photo unavailable</span>
                )}
              </button>
              <figcaption>
                {editing === p.id ? (
                  <form
                    className="caption-edit"
                    onSubmit={(e) => {
                      e.preventDefault();
                      saveCaption(p, (e.currentTarget.elements.namedItem("c") as HTMLInputElement).value);
                    }}
                  >
                    <input name="c" defaultValue={p.caption ?? ""} maxLength={200} autoFocus aria-label="Caption" />
                    <button type="submit" className="link-btn">
                      Save
                    </button>
                    <button type="button" className="link-btn" onClick={() => setEditing(null)}>
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <span>{p.caption || " "}</span>
                    <small>
                      {niceDate(p.created_at.slice(0, 10))}
                      {mine && " · yours"}
                    </small>
                    {mine && (
                      <span className="gallery-actions">
                        <button type="button" className="link-btn" onClick={() => setEditing(p.id)}>
                          Edit caption
                        </button>
                        <button type="button" className="link-btn danger" onClick={() => remove(p)}>
                          Delete
                        </button>
                      </span>
                    )}
                  </>
                )}
              </figcaption>
            </figure>
          );
        })}
      </div>

      {open?.url && (
        <div className="lightbox" role="dialog" aria-label="Photo" onClick={() => setOpen(null)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={open.url} alt={open.caption || "Gym photo"} />
          {open.caption && <p>{open.caption}</p>}
          <button type="button" className="btn btn-ghost" onClick={() => setOpen(null)}>
            Close
          </button>
        </div>
      )}
    </section>
  );
}
