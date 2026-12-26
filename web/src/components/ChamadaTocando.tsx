import { useEffect, useRef, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Chamada } from "../lib/tipos";
import { nomePorta, usePortas } from "../lib/dados";
import { abrirPelaChamada, recusarChamada, tocarCampainha } from "../lib/chamadas";
import { useSessao } from "./Sessao";
import { useAvisos, useFotoUrl } from "./Ui";
import { Conversa } from "./Conversa";

const TOCA_MS = 65_000;

/** Aviso que aparece em qualquer tela quando alguém aperta o botão de ligar do facial. */
export function ChamadaTocando() {
  const [chamadas, setChamadas] = useState<Chamada[]>([]);
  const [conversa, setConversa] = useState<Chamada | null>(null);
  const [, setRelogio] = useState(0);
  const { locais, dispositivos } = usePortas();

  useEffect(() => {
    const desde = new Date(Date.now() - TOCA_MS).toISOString();
    supabase.from("chamadas").select("*").eq("status", "tocando").gte("iniciada_em", desde)
      .order("iniciada_em").then(({ data }) => data && setChamadas(data as Chamada[]));
    const canal = supabase.channel("chamadas-tocando")
      .on("postgres_changes", { event: "*", schema: "public", table: "chamadas" }, (p) => {
        const c = p.new as Chamada;
        if (!c?.id) return;
        setChamadas((lista) => {
          const sem = lista.filter((x) => x.id !== c.id);
          return c.status === "tocando" ? [...sem, c] : sem;
        });
        if (p.eventType === "INSERT" && c.status === "tocando") tocarCampainha();
      })
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, []);

  const ativas = chamadas.filter((c) => Date.now() - new Date(c.iniciada_em).getTime() < TOCA_MS);
  const tocando = ativas.length > 0;

  // Repete o toque, pisca o título da aba e atualiza o contador enquanto houver chamada
  useEffect(() => {
    if (!tocando) return;
    const titulo = document.title;
    let n = 0;
    const t = setInterval(() => {
      n++;
      setRelogio((x) => x + 1);
      document.title = n % 2 ? "Chamada na porta" : titulo;
      if (n % 3 === 0) tocarCampainha();
    }, 1000);
    return () => { clearInterval(t); document.title = titulo; };
  }, [tocando]);

  return (
    <>
      {tocando && (
        <div className="chamadas-tocando" aria-live="assertive">
          {ativas.map((c) => (
            <CartaoChamada key={c.id} c={c} porta={nomePorta(dispositivos, locais, c.dispositivo_id)}
              atender={conversa ? undefined : () => { setConversa(c); setChamadas((l) => l.filter((x) => x.id !== c.id)); }}
              sair={() => setChamadas((l) => l.filter((x) => x.id !== c.id))} />
          ))}
        </div>
      )}
      {conversa && <Conversa chamada={conversa} porta={nomePorta(dispositivos, locais, conversa.dispositivo_id)}
        fechar={() => setConversa(null)} />}
    </>
  );
}

function CartaoChamada({ c, porta, sair, atender }: { c: Chamada; porta: string; sair: () => void; atender?: () => void }) {
  const { sessao, nome } = useSessao();
  const avisar = useAvisos();
  const foto = useFotoUrl(c.foto_path);
  const [enviando, setEnviando] = useState(false);
  const botao = useRef<HTMLButtonElement>(null);
  const segundos = Math.max(0, Math.round((Date.now() - new Date(c.iniciada_em).getTime()) / 1000));

  useEffect(() => { botao.current?.focus(); }, []);

  async function agir(acao: "abrir" | "recusar") {
    setEnviando(true);
    try {
      if (acao === "abrir") {
        await abrirPelaChamada(c, sessao?.user.id, nome);
        avisar(`Abrindo a porta ${porta}.`);
      } else {
        await recusarChamada(c, sessao?.user.id, nome);
      }
      sair();
    } catch (e) {
      avisar((e as Error).message, "erro");
      setEnviando(false);
    }
  }

  return (
    <section className="chamada" role="alertdialog" aria-label={`Chamada na porta ${porta}`}>
      <div className="chamada-foto">
        {foto ? <img src={foto} alt={`Quem está chamando na porta ${porta}`} />
          : <span>{c.foto_path ? "Carregando a foto…" : "Buscando a foto da câmera…"}</span>}
      </div>
      <div className="chamada-corpo">
        <p className="chamada-titulo"><span className="chamada-sinal" aria-hidden="true" />Chamada na porta</p>
        <h2>{porta}</h2>
        <p className="sutil">Tocando há {segundos} s</p>
        <div className="chamada-acoes">
          {atender && <button ref={botao} className="btn btn-primario" disabled={enviando} onClick={atender}>Atender</button>}
          <button className="btn btn-abrir" disabled={enviando} onClick={() => agir("abrir")}>Abrir porta</button>
          <button className="btn" disabled={enviando} onClick={() => agir("recusar")}>Recusar</button>
        </div>
      </div>
    </section>
  );
}
