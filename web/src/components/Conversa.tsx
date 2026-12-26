import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Chamada } from "../lib/tipos";
import { useSessao } from "./Sessao";
import { useAvisos } from "./Ui";

type Estado = "conectando" | "conversando" | "encerrada" | "erro";
const ICE = [{ urls: "stun:stun.l.google.com:19302" }];

/** Atende a chamada: vídeo da câmera do facial e conversa por voz nos dois sentidos. */
export function Conversa({ chamada, porta, fechar }: { chamada: Chamada; porta: string; fechar: () => void }) {
  const { sessao, nome } = useSessao();
  const avisar = useAvisos();
  const video = useRef<HTMLVideoElement>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const micRef = useRef<MediaStream | null>(null);
  const [estado, setEstado] = useState<Estado>("conectando");
  const [mensagem, setMensagem] = useState("Conectando com o aparelho…");
  const [mudo, setMudo] = useState(false);
  const [semMic, setSemMic] = useState(false);
  const [somBloqueado, setSomBloqueado] = useState(false);
  const [portaAberta, setPortaAberta] = useState(false);
  const [inicio, setInicio] = useState<number | null>(null);
  const [, setRelogio] = useState(0);

  function limpar() {
    pcRef.current?.close();
    pcRef.current = null;
    micRef.current?.getTracks().forEach((t) => t.stop());
    micRef.current = null;
  }

  useEffect(() => {
    let vivo = true;
    let canal: ReturnType<typeof supabase.channel> | null = null;
    let espera: ReturnType<typeof setInterval> | null = null;

    async function conectar() {
      const pc = new RTCPeerConnection({ iceServers: ICE });
      pcRef.current = pc;
      const remoto = new MediaStream();
      pc.ontrack = (e) => {
        remoto.addTrack(e.track);
        const v = video.current;
        if (!v) return;
        v.srcObject = remoto;
        v.play().catch(() => {           // navegador bloqueou o som sem clique: toca mudo e pede um clique
          v.muted = true;
          v.play().catch(() => {});
          if (vivo) setSomBloqueado(true);
        });
      };
      pc.onconnectionstatechange = () => {
        if (pc.connectionState === "connected" && vivo) {
          setEstado("conversando");
          setInicio(Date.now());
        }
        if (pc.connectionState === "failed" && vivo) {
          setEstado("erro");
          setMensagem("A conexão de vídeo caiu. Se você está fora da rede da empresa, a sua internet pode estar bloqueando.");
        }
      };
      try {
        const mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        micRef.current = mic;
        mic.getTracks().forEach((t) => pc.addTrack(t, mic));
      } catch {
        setSemMic(true);
        pc.addTransceiver("audio", { direction: "recvonly" });
      }
      pc.addTransceiver("video", { direction: "recvonly" });
      await pc.setLocalDescription(await pc.createOffer());
      await new Promise<void>((pronto) => {           // junta os caminhos de rede antes de enviar
        if (pc.iceGatheringState === "complete") return pronto();
        const t = setTimeout(pronto, 2500);
        pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === "complete") { clearTimeout(t); pronto(); } };
      });
      if (!vivo) return;

      const { data, error } = await supabase.from("chamadas")
        .update({ status: "atendida", oferta_sdp: pc.localDescription?.sdp, atendida_por: sessao?.user.id, atendida_por_nome: nome })
        .eq("id", chamada.id).eq("status", "tocando").select();
      if (error || !data?.length) {
        setEstado("erro");
        setMensagem(error ? error.message : "Essa chamada já foi encerrada ou atendida por outra pessoa.");
        return;
      }

      let respondido = false;
      const receber = async (c: Partial<Chamada>) => {
        if (!vivo) return;
        if (c.encerrada_em) {
          setEstado("encerrada");
          setMensagem("A chamada foi encerrada no aparelho.");
          limpar();
          return;
        }
        if (respondido || !c.resposta_sdp) return;
        respondido = true;
        if (c.resposta_sdp.startsWith("erro:")) {
          setEstado("erro");
          setMensagem("O agente não conseguiu atender: " + c.resposta_sdp.slice(5).trim());
          return;
        }
        await pc.setRemoteDescription({ type: "answer", sdp: c.resposta_sdp });
        setMensagem("Abrindo o vídeo…");
      };
      canal = supabase.channel("conversa-" + chamada.id)
        .on("postgres_changes", { event: "UPDATE", schema: "public", table: "chamadas", filter: `id=eq.${chamada.id}` },
          (p) => receber(p.new as Chamada))
        .subscribe();
      let tentativas = 0;
      espera = setInterval(async () => {          // garante a resposta mesmo se o tempo real atrasar
        tentativas++;
        const { data: c } = await supabase.from("chamadas").select("resposta_sdp,encerrada_em").eq("id", chamada.id).single();
        if (c) receber(c);
        if (!respondido && tentativas > 25 && vivo) {
          setEstado("erro");
          setMensagem("O agente não respondeu. Confira se ele está rodando no computador da empresa.");
        }
      }, 1000);
    }

    conectar().catch((e) => { if (vivo) { setEstado("erro"); setMensagem(String(e?.message ?? e)); } });
    return () => {
      vivo = false;
      if (espera) clearInterval(espera);
      if (canal) supabase.removeChannel(canal);
      limpar();
    };
  }, [chamada.id, nome, sessao?.user.id]);

  useEffect(() => {
    if (estado !== "conversando") return;
    const t = setInterval(() => setRelogio((x) => x + 1), 1000);
    return () => clearInterval(t);
  }, [estado]);

  async function abrirPorta() {
    const { error } = await supabase.from("comandos").insert({
      dispositivo_id: chamada.dispositivo_id, tipo: "abrir_porta", criado_por: sessao?.user.id, criado_por_nome: nome,
    });
    if (error) return avisar("Erro ao abrir: " + error.message, "erro");
    await supabase.from("chamadas").update({ porta_aberta: true }).eq("id", chamada.id);
    setPortaAberta(true);
    avisar(`Abrindo a porta ${porta}.`);
  }

  function alternarMudo() {
    micRef.current?.getAudioTracks().forEach((t) => { t.enabled = mudo; });
    setMudo(!mudo);
  }

  async function desligar() {
    limpar();
    await supabase.from("chamadas").update({ encerrada_em: new Date().toISOString() })
      .eq("id", chamada.id).is("encerrada_em", null);
    fechar();
  }

  const tempo = inicio ? Math.floor((Date.now() - inicio) / 1000) : 0;
  const relogio = `${Math.floor(tempo / 60)}:${String(tempo % 60).padStart(2, "0")}`;
  const ativa = estado === "conectando" || estado === "conversando";

  return (
    <div className="modal-fundo conversa-fundo">
      <section className="conversa" role="dialog" aria-label={`Conversa com a porta ${porta}`}>
        <div className="conversa-video">
          <video ref={video} autoPlay playsInline />
          {somBloqueado && estado === "conversando" && (
            <button className="btn btn-primario conversa-som" onClick={() => {
              if (video.current) { video.current.muted = false; video.current.play(); }
              setSomBloqueado(false);
            }}>Clique para ouvir o visitante</button>
          )}
          {estado !== "conversando" && <p className={"conversa-estado" + (estado === "erro" ? " erro" : "")}>{mensagem}</p>}
        </div>
        <div className="conversa-barra">
          <div>
            <h2>{porta}</h2>
            <p className="sutil">
              {estado === "conversando" ? `Em conversa · ${relogio}` : estado === "conectando" ? "Conectando" : "Chamada encerrada"}
              {semMic && ativa && " · sem microfone: você ouve e vê, mas o visitante não te ouve"}
            </p>
          </div>
          <div className="conversa-acoes">
            <button className="btn btn-abrir" onClick={abrirPorta} disabled={!chamada.dispositivo_id}>
              {portaAberta ? "Abrir de novo" : "Abrir porta"}
            </button>
            {!semMic && <button className="btn" onClick={alternarMudo} disabled={!ativa} aria-pressed={mudo}>
              {mudo ? "Ativar microfone" : "Mudo"}
            </button>}
            {ativa
              ? <button className="btn btn-desligar" onClick={desligar}>Desligar</button>
              : <button className="btn" onClick={fechar}>Fechar</button>}
          </div>
        </div>
      </section>
    </div>
  );
}
