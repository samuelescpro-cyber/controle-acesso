import { useCallback, useEffect, useState } from "react";
import { supabase } from "../lib/supabase";
import type { Chamada } from "../lib/tipos";
import { nomePorta, usePortas } from "../lib/dados";
import { nomeResultado, testarNotificacao } from "../lib/chamadas";
import { dataHora } from "../lib/util";
import { Carregando, Vazio, useAvisos, useFotoUrl } from "../components/Ui";

const hojeISO = () => new Date().toLocaleDateString("sv-SE");

export function Chamadas() {
  const { locais, dispositivos } = usePortas();
  const [de, setDe] = useState(hojeISO());
  const [ate, setAte] = useState(hojeISO());
  const [porta, setPorta] = useState("");
  const [lista, setLista] = useState<Chamada[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [ampliada, setAmpliada] = useState<Chamada | null>(null);
  const avisar = useAvisos();

  const buscar = useCallback(async () => {
    setCarregando(true);
    let q = supabase.from("chamadas").select("*")
      .gte("iniciada_em", new Date(de + "T00:00:00").toISOString())
      .lte("iniciada_em", new Date(ate + "T23:59:59.999").toISOString())
      .order("iniciada_em", { ascending: false }).limit(500);
    if (porta) q = q.eq("dispositivo_id", porta);
    const { data } = await q;
    setLista((data ?? []) as Chamada[]);
    setCarregando(false);
  }, [de, ate, porta]);

  useEffect(() => { buscar(); }, [buscar]);

  useEffect(() => {
    const canal = supabase.channel("chamadas-historico")
      .on("postgres_changes", { event: "*", schema: "public", table: "chamadas" }, (p) => {
        const c = p.new as Chamada;
        if (!c?.id) return;
        setLista((l) => {
          const i = l.findIndex((x) => x.id === c.id);
          if (i >= 0) { const n = [...l]; n[i] = c; return n; }
          return p.eventType === "INSERT" ? [c, ...l] : l;
        });
      })
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, []);

  const resumo = {
    total: lista.length,
    abertas: lista.filter((c) => c.status === "aberta" || c.porta_aberta).length,
    perdidas: lista.filter((c) => c.status === "perdida").length,
  };

  return (
    <>
      <div className="topo">
        <h1>Chamadas</h1>
        <div className="acoes">
          <button className="btn" onClick={async () => avisar(await testarNotificacao())}>Testar notificação</button>
        </div>
      </div>
      <p className="resumo">
        {resumo.total === 0 ? "Nenhuma chamada no período." :
          `${resumo.total} chamada${resumo.total > 1 ? "s" : ""}: ${resumo.abertas} com porta aberta e ${resumo.perdidas} não atendida${resumo.perdidas === 1 ? "" : "s"}.`}
      </p>
      <div className="filtros">
        <label>De <input type="date" value={de} onChange={(e) => setDe(e.target.value)} /></label>
        <label>Até <input type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></label>
        <label>Porta
          <select value={porta} onChange={(e) => setPorta(e.target.value)}>
            <option value="">Todas</option>
            {dispositivos.map((d) => <option key={d.id} value={d.id}>{nomePorta(dispositivos, locais, d.id)}</option>)}
          </select>
        </label>
      </div>
      {carregando ? <Carregando /> : !lista.length ? (
        <Vazio>Quando alguém apertar o botão de ligar de um facial, a chamada aparece aqui.</Vazio>
      ) : (
        <div className="tabela-envolve">
          <table className="livro">
            <thead><tr><th className="col-hora">Data e hora</th><th>Quem chamou</th><th>Porta</th><th>Resultado</th><th>Atendida por</th></tr></thead>
            <tbody>
              {lista.map((c) => (
                <tr key={c.id} className={c.status === "perdida" ? "negado" : ""}>
                  <td className="num">{dataHora(c.iniciada_em)}</td>
                  <td><Miniatura c={c} ampliar={() => setAmpliada(c)} /></td>
                  <td>{nomePorta(dispositivos, locais, c.dispositivo_id)}</td>
                  <td>
                    <span className={"carimbo " + (c.status === "aberta" || c.porta_aberta ? "carimbo-ok" : c.status === "perdida" || c.status === "recusada" ? "carimbo-erro" : "")}>
                      {nomeResultado(c)}
                    </span>
                  </td>
                  <td className="sutil">{c.atendida_por_nome ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {ampliada && <FotoAmpliada c={ampliada} titulo={nomePorta(dispositivos, locais, ampliada.dispositivo_id)} fechar={() => setAmpliada(null)} />}
    </>
  );
}

function Miniatura({ c, ampliar }: { c: Chamada; ampliar: () => void }) {
  const url = useFotoUrl(c.foto_path);
  if (!c.foto_path) return <span className="sutil">Sem foto</span>;
  return (
    <button className="miniatura-chamada" onClick={ampliar} aria-label="Ver foto maior">
      {url ? <img src={url} alt="" /> : <span />}
    </button>
  );
}

function FotoAmpliada({ c, titulo, fechar }: { c: Chamada; titulo: string; fechar: () => void }) {
  const url = useFotoUrl(c.foto_path);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && fechar();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [fechar]);
  return (
    <div className="modal-fundo" onMouseDown={(e) => e.target === e.currentTarget && fechar()}>
      <div className="modal" role="dialog" aria-label={`Foto da chamada em ${titulo}`}>
        <header>
          <h2>{titulo} · {dataHora(c.iniciada_em)}</h2>
          <button className="btn-icone" onClick={fechar} aria-label="Fechar">✕</button>
        </header>
        {url ? <img className="foto-chamada-grande" src={url} alt={`Quem chamou na porta ${titulo}`} /> : <Carregando />}
      </div>
    </div>
  );
}
