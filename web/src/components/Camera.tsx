import { useEffect, useRef, useState } from "react";

/** Mostra a webcam e devolve um JPEG quando a pessoa clica em capturar. */
export function Camera({ aoCapturar, aoCancelar }: {
  aoCapturar: (foto: Blob) => void; aoCancelar: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [erro, setErro] = useState("");

  useEffect(() => {
    let fluxo: MediaStream | null = null;
    navigator.mediaDevices?.getUserMedia({ video: { width: 1280, height: 720, facingMode: "user" } })
      .then((s) => {
        fluxo = s;
        if (video.current) video.current.srcObject = s;
      })
      .catch(() => setErro("Não consegui abrir a câmera. Verifique a permissão do navegador."));
    return () => fluxo?.getTracks().forEach((t) => t.stop());
  }, []);

  function capturar() {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth;
    c.height = v.videoHeight;
    const ctx = c.getContext("2d")!;
    ctx.translate(c.width, 0); // a prévia é espelhada; a foto sai igual à prévia
    ctx.scale(-1, 1);
    ctx.drawImage(v, 0, 0);
    c.toBlob((b) => b && aoCapturar(b), "image/jpeg", 0.92);
  }

  return (
    <div className="camera">
      {erro ? <p className="erro-texto">{erro}</p> : (
        <div className="camera-video">
          <video ref={video} autoPlay playsInline muted />
          <div className="camera-guia" />
        </div>
      )}
      <p className="dica">Rosto de frente, bem iluminado, sem boné nem óculos escuros.</p>
      <div className="acoes">
        <button className="btn" onClick={aoCancelar}>Cancelar</button>
        <button className="btn btn-primario" onClick={capturar} disabled={!!erro}>Capturar</button>
      </div>
    </div>
  );
}
