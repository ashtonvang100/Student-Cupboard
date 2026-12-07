import { useCallback, useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";

export function ShelfCamera({ onPhoto }: { onPhoto: (file: File) => void }) {
  const [phase, setPhase] = useState<"closed" | "opening" | "live">("closed");
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const video = useRef<HTMLVideoElement>(null);
  const deviceInput = useRef<HTMLInputElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const request = useRef<AbortController | null>(null);
  const capturing = useRef(false);

  const release = useCallback(() => {
    request.current?.abort();
    request.current = null;
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
    if (video.current) video.current.srcObject = null;
    capturing.current = false;
  }, []);

  const close = useCallback(() => {
    release();
    setPhase("closed");
    setReady(false);
  }, [release]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.hidden) close();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", close);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", close);
      release();
    };
  }, [close, release]);

  const open = async () => {
    if (request.current) return;
    setError("");
    if (!navigator.mediaDevices?.getUserMedia) {
      setError(
        "Live camera needs a supported browser and a secure page. Try the device camera or choose a photo.",
      );
      return;
    }
    const attempt = new AbortController();
    request.current = attempt;
    setPhase("opening");
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      const preview = video.current;
      if (attempt.signal.aborted || !preview) {
        media.getTracks().forEach((track) => track.stop());
        return;
      }
      stream.current = media;
      media.getVideoTracks().forEach((track) => {
        track.addEventListener(
          "ended",
          () => {
            if (attempt.signal.aborted) return;
            close();
            setError(
              "Camera disconnected. Open it again or use the device camera.",
            );
          },
          { once: true, signal: attempt.signal },
        );
      });
      preview.srcObject = media;
      setPhase("live");
    } catch {
      if (attempt.signal.aborted) return;
      close();
      setError(
        "Camera access was blocked or unavailable. Check site permissions or use the device camera.",
      );
    }
  };

  const capture = () => {
    const preview = video.current;
    const attempt = request.current;
    if (
      capturing.current ||
      !attempt ||
      !preview ||
      preview.readyState < HTMLMediaElement.HAVE_CURRENT_DATA ||
      !preview.videoWidth ||
      !preview.videoHeight
    )
      return;
    capturing.current = true;
    setReady(false);
    setError("");
    const canvas = document.createElement("canvas");
    // Match the server's maximum output dimension while preserving the frame.
    const scale = Math.min(
      1,
      2400 / Math.max(preview.videoWidth, preview.videoHeight),
    );
    canvas.width = Math.round(preview.videoWidth * scale);
    canvas.height = Math.round(preview.videoHeight * scale);
    const failed = () => {
      capturing.current = false;
      setReady(true);
      setError("Could not capture that photo. Try again.");
    };
    try {
      const context = canvas.getContext("2d");
      if (!context) return failed();
      context.drawImage(preview, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(
        (blob) => {
          if (attempt.signal.aborted) return;
          if (!blob || blob.type !== "image/jpeg") return failed();
          close();
          onPhoto(
            new File([blob], `shelf-${Date.now()}.jpg`, { type: blob.type }),
          );
        },
        "image/jpeg",
        0.9,
      );
    } catch {
      failed();
    }
  };

  return (
    <>
      {phase === "closed" && (
        <div className="camera-tools">
          <button type="button" className="secondary" onClick={open}>
            Open live camera
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => deviceInput.current?.click()}
          >
            Use device camera
          </button>
        </div>
      )}
      <input
        ref={deviceInput}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        hidden
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) {
            setError("");
            onPhoto(file);
          }
          event.currentTarget.value = "";
        }}
      />
      <div className="camera-preview" hidden={phase === "closed"}>
        {phase === "opening" && <p role="status">Opening camera…</p>}
        <video
          ref={video}
          hidden={phase !== "live"}
          autoPlay
          playsInline
          muted
          aria-label="Live shelf preview"
          onPlaying={() => setReady(true)}
          onError={() => {
            if (!request.current) return;
            close();
            setError(
              "The camera preview could not play. Try the device camera.",
            );
          }}
        />
        <div className="camera-tools">
          {phase === "live" && (
            <button
              type="button"
              className="primary"
              disabled={!ready}
              onClick={capture}
            >
              <Camera size={16} />
              Capture photo
            </button>
          )}
          <button type="button" className="secondary" onClick={close}>
            {phase === "opening" ? "Cancel" : "Close camera"}
          </button>
        </div>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
