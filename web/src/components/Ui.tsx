import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase } from "../lib/supabase";
import { iniciais } from "../lib/util";

/* ---------- Modal ---------- */
export function Modal({ titulo, aoFechar, children, largo }: {
  titulo: string; aoFechar: () => void; children: ReactNode; largo?: boolean;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && aoFechar();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aoFechar]);
  return (
    <div className="modal-fundo" onMouseDown={(e) => e.target === e.currentTarget && aoFechar()}>
      <div className={"modal" + (largo ? " modal-largo" : "")} role="dialog" aria-label={titulo}>
        <header>
          <h2>{titulo}</h2>
          <button className="btn-icone" onClick={aoFechar} aria-label="Fechar">✕</button>
        </header>
        {children}
      </div>
    </div>
  );
}

/* ---------- Avisos ---------- */
type Aviso = { id: number; texto: string; tipo: "ok" | "erro" };
const AvisoCtx = createContext<(texto: string, tipo?: "ok" | "erro") => void>(() => {});

export function AvisosProvider({ children }: { children: ReactNode }) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const avisar = useCallback((texto: string, tipo: "ok" | "erro" = "ok") => {
    const id = Date.now() + Math.random();
    setAvisos((a) => [...a, { id, texto, tipo }]);
    setTimeout(() => setAvisos((a) => a.filter((x) => x.id !== id)), tipo === "erro" ? 6000 : 3500);
  }, []);
  return (
    <AvisoCtx.Provider value={avisar}>
      {children}
      <div className="avisos" aria-live="polite">
        {avisos.map((a) => <div key={a.id} className={"aviso aviso-" + a.tipo}>{a.texto}</div>)}
      </div>
    </AvisoCtx.Provider>
  );
}
export const useAvisos = () => useContext(AvisoCtx);

/* ---------- Foto da pessoa (link temporário do bucket privado) ---------- */
const cacheFotos = new Map<string, { url: string; expira: number }>();

/** Link temporário de uma foto do bucket privado. */
export function useFotoUrl(caminho: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setUrl(null);
    if (!caminho) return;
    const c = cacheFotos.get(caminho);
    if (c && c.expira > Date.now()) return setUrl(c.url);
    supabase.storage.from("fotos").createSignedUrl(caminho, 3600).then(({ data }) => {
      if (!data || !vivo) return;
      cacheFotos.set(caminho, { url: data.signedUrl, expira: Date.now() + 3_300_000 });
      setUrl(data.signedUrl);
    });
    return () => { vivo = false; };
  }, [caminho]);
  return url;
}

export function Avatar({ caminho, nome, tamanho = 40 }: { caminho: string | null; nome: string; tamanho?: number }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setUrl(null);
    if (!caminho) return;
    const c = cacheFotos.get(caminho);
    if (c && c.expira > Date.now()) return setUrl(c.url);
    supabase.storage.from("fotos").createSignedUrl(caminho, 3600).then(({ data }) => {
      if (!data || !vivo) return;
      cacheFotos.set(caminho, { url: data.signedUrl, expira: Date.now() + 3_300_000 });
      setUrl(data.signedUrl);
    });
    return () => { vivo = false; };
  }, [caminho]);
  const estilo = { width: tamanho, height: Math.round(tamanho * 1.25), fontSize: tamanho * 0.36 };
  return url
    ? <img className="avatar" src={url} alt={nome} style={estilo} />
    : <span className="avatar avatar-vazio" style={estilo}>{iniciais(nome)}</span>;
}

export function Vazio({ children }: { children: ReactNode }) {
  return <div className="vazio">{children}</div>;
}

export function Carregando() {
  return <div className="carregando"><span /><span /><span /></div>;
}
