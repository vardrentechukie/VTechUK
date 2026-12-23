"use client";
import jsQR from "jsqr";
import { useEffect, useRef, useState } from "react";
/** Reads a printed code with the camera. Pictures are looked at on the phone and never kept or sent. */
export function Scanner({ onText, onClose }: { onText: (text: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null), told = useRef(onText), [bad, setBad] = useState("");
  useEffect(() => { told.current = onText; });
  useEffect(() => {
    let stream: MediaStream | undefined, timer: ReturnType<typeof setInterval> | undefined, over = false;
    const canvas = document.createElement("canvas"), g = canvas.getContext("2d", { willReadFrequently: true })!;
    const look = () => {
      const v = video.current;
      if (!v?.videoWidth || over) return;
      const scale = Math.min(1, 640 / v.videoWidth); canvas.width = v.videoWidth * scale; canvas.height = v.videoHeight * scale;
      g.drawImage(v, 0, 0, canvas.width, canvas.height);
      const found = jsQR(g.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: "dontInvert" });
      if (found?.data) { over = true; navigator.vibrate?.(80); told.current(found.data); }
    };
    const start = navigator.mediaDevices?.getUserMedia({ video: { facingMode: "environment" } }) ?? Promise.reject(new Error("no camera"));
    start.then((s) => { stream = s; if (over) return s.getTracks().forEach((t) => t.stop()); video.current!.srcObject = s; void video.current!.play(); timer = setInterval(look, 200); }).catch(() => setBad("The camera is not available. Allow it in your browser settings, or type the code instead."));
    return () => { over = true; clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return <div className="stack">{bad ? <p className="note bad" role="alert">{bad}</p> : <video ref={video} muted playsInline aria-label="Camera. Point it at the code on the checkpoint." style={{ width: "100%", borderRadius: 14, background: "#000", aspectRatio: "3 / 4", objectFit: "cover" }} />}<button type="button" className="btn quiet" onClick={onClose}>Close the camera</button></div>;
}
