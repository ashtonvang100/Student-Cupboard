import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { uploadScan } from "./api";
import { validateImages } from "./domain.mjs";
import { ShelfCamera } from "./ShelfCamera";

function PhotoPreview({ file, number }: { file: File; number: number }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const previewUrl = URL.createObjectURL(file);
    setUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [file]);
  return url ? <img src={url} alt={`Shelf photo ${number}`} /> : null;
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
  const [area, setArea] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const selectedFiles = useRef<File[]>([]);
  const uploadKey = useRef<string | null>(null);
  const submitting = useRef(false);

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

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (
      submitting.current ||
      demo ||
      !token ||
      !area.trim() ||
      validateImages(files)
    )
      return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      uploadKey.current ??= crypto.randomUUID();
      const scan = await uploadScan(
        files,
        area.trim(),
        uploadKey.current,
        token,
      );
      if (scan.status === "failed") {
        setError(
          "The server could not process this upload. Contact the app administrator.",
        );
        return;
      }
      setReceipt(scan.id);
      changeFiles([]);
    } catch (err) {
      const failure = err as Error & { code?: string; status?: number };
      setError(
        failure.code?.startsWith("AI_") ||
          failure.code === "INVALID_AI_RESPONSE"
          ? "The server could not process this upload. Contact the app administrator."
          : failure.status
            ? failure.message
            : "Upload could not be confirmed. Retry with the same photos and storage area.",
      );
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
          <p role="status">
            Photos submitted for {area.trim()}. Scan ID {receipt}.
          </p>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              setReceipt("");
              setArea("");
            }}
          >
            Take more photos
          </button>
        </>
      ) : (
        <form onSubmit={submit}>
          {!demo && (
            <label className="field">
              Storage area
              <input
                maxLength={120}
                placeholder="pantry-shelf-a"
                value={area}
                disabled={busy}
                required
                onChange={(event) => {
                  setArea(event.currentTarget.value);
                  uploadKey.current = null;
                  setError("");
                }}
              />
            </label>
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
                  <PhotoPreview file={file} number={index + 1} />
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
            <button
              className="primary"
              disabled={busy || !area.trim() || !files.length}
            >
              {busy ? "Submitting photos…" : "Submit photos"}
            </button>
          )}
        </form>
      )}
    </section>
  );
}
