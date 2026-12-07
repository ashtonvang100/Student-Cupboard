import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import {
  allPages,
  findPhotoReceipt,
  getCaptureSession,
  getReceiptPhoto,
  sendPhotoReceipt,
  startCaptureSession,
  type CaptureSession,
  type InventoryArea,
  type PhotoReceipt,
} from "./api";
import { validateImages } from "./domain.mjs";
import { ShelfCamera } from "./ShelfCamera";

function PhotoPreview({ image, label }: { image: Blob; label: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const previewUrl = URL.createObjectURL(image);
    setUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [image]);
  return url ? <img src={url} alt={label} /> : null;
}

function SavedReceipt({
  receipt,
  token,
}: {
  receipt: PhotoReceipt;
  token: string;
}) {
  const [photo, setPhoto] = useState<{ image: Blob; position: number }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <>
      <p role="status">
        {receipt.photos.length}{" "}
        {receipt.photos.length === 1 ? "photo saved" : "photos saved"}. Receipt{" "}
        {receipt.id}.
      </p>
      <div className="camera-tools">
        {receipt.photos.map(({ position }) => (
          <button
            key={position}
            type="button"
            className="secondary"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError("");
              try {
                const image = await getReceiptPhoto(
                  receipt.id,
                  position,
                  token,
                );
                setPhoto({ image, position });
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            View saved photo {position}
          </button>
        ))}
      </div>
      {busy && <p role="status">Loading saved photo…</p>}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {photo && (
        <div className="upload">
          <PhotoPreview
            image={photo.image}
            label={`Saved photo ${photo.position}`}
          />
        </div>
      )}
    </>
  );
}

function ReceiptLookup({ token }: { token: string }) {
  const [id, setId] = useState("");
  const [receipt, setReceipt] = useState<PhotoReceipt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  return (
    <details>
      <summary>Find a saved photo receipt</summary>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          if (busy || !id.trim()) return;
          setBusy(true);
          setError("");
          setReceipt(undefined);
          try {
            setReceipt(await findPhotoReceipt(id.trim(), token));
          } catch (err) {
            setError((err as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <label className="field">
          Receipt ID
          <input
            required
            value={id}
            disabled={busy}
            onChange={(event) => setId(event.currentTarget.value)}
          />
        </label>
        <button
          type="submit"
          className="secondary"
          disabled={busy || !id.trim()}
        >
          {busy ? "Finding receipt…" : "Find receipt"}
        </button>
      </form>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {receipt && (
        <SavedReceipt key={receipt.id} receipt={receipt} token={token} />
      )}
    </details>
  );
}

export function StaffPhotos({
  token,
  visible,
  demo,
}: {
  token: string;
  visible: boolean;
  demo: boolean;
}) {
  const [areaId, setAreaId] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [locations, setLocations] = useState<{
    areas: InventoryArea[];
    sessions: CaptureSession[];
  }>();
  const [membership, setMembership] = useState<{
    id: string;
    areaIds: string[];
  }>();
  const [locationsError, setLocationsError] = useState("");
  const [sessionError, setSessionError] = useState("");
  const [reload, setReload] = useState(0);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<PhotoReceipt>();
  const selectedFiles = useRef<File[]>([]);
  const uploadKey = useRef<string | null>(null);
  const newSession = useRef<{ key: string; id?: string } | null>(null);
  const submitting = useRef(false);

  useEffect(() => {
    if (!visible || demo) return;
    const controller = new AbortController();
    setLocationsError("");
    Promise.all([
      allPages(
        "/inventory/areas?includeArchived=true",
        token,
        controller.signal,
      ),
      allPages(
        "/inventory/scan-sessions?status=open",
        token,
        controller.signal,
      ),
    ])
      .then(([areas, sessions]) => {
        if (!controller.signal.aborted) {
          setLocations({
            areas,
            sessions: sessions.filter(
              (session: CaptureSession) => session.isOwner,
            ),
          });
        }
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setLocationsError(err.message);
      });
    return () => controller.abort();
  }, [demo, reload, token, visible]);

  useEffect(() => {
    if (demo || !sessionId) return;
    const controller = new AbortController();
    getCaptureSession(sessionId, token, controller.signal)
      .then((session) => {
        if (controller.signal.aborted) return;
        if (!session.isOwner || session.closedAt) {
          setSessionError(
            "This session is no longer available. Select another session.",
          );
          return;
        }
        setMembership({ id: session.id, areaIds: session.areaIds });
      })
      .catch((err: Error) => {
        if (!controller.signal.aborted) setSessionError(err.message);
      });
    return () => controller.abort();
  }, [demo, sessionId, token]);

  const availableAreas = locations?.areas.filter((area) =>
    sessionId
      ? membership?.id === sessionId && membership.areaIds.includes(area.id)
      : !area.archivedAt,
  );
  const area = availableAreas?.find((candidate) => candidate.id === areaId);
  const imageError = files.length ? validateImages(files) : "";
  const canSubmit =
    !demo &&
    !!token &&
    !!area &&
    !locationsError &&
    !sessionError &&
    files.length > 0 &&
    !imageError &&
    !busy;

  const changeFiles = (next: File[]) => {
    selectedFiles.current = next;
    setFiles(next);
    uploadKey.current = null;
    setError("");
  };
  const addFiles = (incoming: File[]) => {
    if (!incoming.length || submitting.current) return;
    const next = [...selectedFiles.current, ...incoming];
    const problem = validateImages(next);
    if (problem) {
      setError(problem);
      return;
    }
    changeFiles(next);
  };
  const resetSelection = (nextSession: string) => {
    setSessionId(nextSession);
    setAreaId("");
    setMembership(undefined);
    setSessionError("");
    setError("");
    newSession.current = null;
    uploadKey.current = null;
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!canSubmit || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      let submissionSession = sessionId;
      if (!submissionSession) {
        const draft = (newSession.current ??= { key: crypto.randomUUID() });
        draft.id ??= (await startCaptureSession(areaId, draft.key, token)).id;
        submissionSession = draft.id;
      }
      uploadKey.current ??= crypto.randomUUID();
      const saved = await sendPhotoReceipt(
        files,
        areaId,
        submissionSession,
        uploadKey.current,
        token,
      );
      setReceipt(saved);
      changeFiles([]);
    } catch (err) {
      const failure = err as Error & { code?: string; status?: number };
      setError(
        failure.status && failure.status < 500
          ? failure.message
          : "Photo saving could not be confirmed. Retry with the same photos and area.",
      );
      if (failure.code === "SESSION_CLOSED" && !sessionId) {
        // A confirmed rejection can safely start a new individual session.
        newSession.current = null;
        uploadKey.current = null;
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  if (!visible) return null;

  return (
    <section className="panel">
      <Camera aria-hidden="true" />
      <h2>Take shelf photos</h2>
      {demo && <p>Demo mode. Photos stay in this browser.</p>}
      {receipt ? (
        <>
          <SavedReceipt key={receipt.id} receipt={receipt} token={token} />
          <button
            type="button"
            className="secondary"
            onClick={() => setReceipt(undefined)}
          >
            Take more photos
          </button>
        </>
      ) : (
        <form onSubmit={submit}>
          {!demo && (
            <>
              {!locations && !locationsError && (
                <p role="status">Loading storage areas and sessions…</p>
              )}
              {locationsError && (
                <p className="error" role="alert">
                  {locationsError}
                </p>
              )}
              {locationsError && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setReload((n) => n + 1)}
                >
                  Reload storage areas
                </button>
              )}
              {locations && (
                <label className="field">
                  Scan session
                  <select
                    value={sessionId}
                    disabled={busy}
                    onChange={(event) =>
                      resetSelection(event.currentTarget.value)
                    }
                  >
                    <option value="">Start an individual session</option>
                    {sessionId &&
                      !locations.sessions.some(
                        (session) => session.id === sessionId,
                      ) && (
                        <option value={sessionId}>
                          Previously selected session
                        </option>
                      )}
                    {locations.sessions.map((session) => (
                      <option key={session.id} value={session.id}>
                        {session.mode === "full" ? "Full" : "Individual"}{" "}
                        session · {new Date(session.createdAt).toLocaleString()}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {sessionId && !membership && !sessionError && (
                <p role="status">Loading areas in this session…</p>
              )}
              {sessionError && (
                <p className="error" role="alert">
                  {sessionError}
                </p>
              )}
              <label className="field">
                Storage area
                <select
                  required
                  value={areaId}
                  disabled={busy || !availableAreas?.length}
                  onChange={(event) => {
                    setAreaId(event.currentTarget.value);
                    uploadKey.current = null;
                    newSession.current = null;
                    setError("");
                  }}
                >
                  <option value="">Select a storage area</option>
                  {availableAreas?.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
                </select>
              </label>
              {locations &&
                !locationsError &&
                !sessionError &&
                (!sessionId || membership) &&
                !availableAreas?.length && (
                  <p>
                    {sessionId
                      ? "This session has no available storage areas."
                      : "No active storage areas. Ask the demo coordinator to register one."}
                  </p>
                )}
            </>
          )}
          {!busy && files.length < 5 && (
            <ShelfCamera onPhoto={(file) => addFiles([file])} />
          )}
          <label className="field">
            Choose shelf photos
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              disabled={busy || files.length >= 5}
              onChange={(event) => {
                addFiles(Array.from(event.currentTarget.files || []));
                event.currentTarget.value = "";
              }}
            />
          </label>
          <p>1–5 photos · JPEG, PNG, or WebP · 8 MiB each · 24 MiB total</p>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {files.length > 0 && (
            <ol className="camera-photos" aria-label="Selected shelf photos">
              {files.map((file, index) => (
                <li key={`${file.name}:${file.lastModified}:${index}`}>
                  <PhotoPreview
                    image={file}
                    label={`Shelf photo ${index + 1}`}
                  />
                  <button
                    type="button"
                    className="secondary"
                    disabled={busy}
                    onClick={() =>
                      changeFiles(files.filter((_, i) => i !== index))
                    }
                    aria-label={`Remove photo ${index + 1}`}
                  >
                    Remove
                  </button>
                </li>
              ))}
            </ol>
          )}
          {!demo && (
            <>
              {!busy && !canSubmit && (
                <p id="photo-submit-help" role="status">
                  Select a storage area and add at least one accepted photo to
                  submit.
                </p>
              )}
              <button
                type="submit"
                className="primary"
                disabled={!canSubmit}
                aria-describedby={
                  !busy && !canSubmit ? "photo-submit-help" : undefined
                }
              >
                {busy ? "Saving photos…" : "Submit photos"}
              </button>
              {busy && <p role="status">Saving photos. Keep this page open.</p>}
            </>
          )}
        </form>
      )}
      {!demo && <ReceiptLookup token={token} />}
    </section>
  );
}
