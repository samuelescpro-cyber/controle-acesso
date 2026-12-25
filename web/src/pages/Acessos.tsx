import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { nomePorta, useNovosEventos, usePortas } from "../lib/dados";
import type { Evento } from "../lib/tipos";
import { dataHora, nomeErro, nomeMetodo } from "../lib/util";
import { ListaEventos } from "../components/ListaEventos";
import { Carregando } from "../components/Ui";

const POR_PAGINA = 100;
const hojeISO = () => new Date().toLocaleDateString("sv-SE"); // aaaa-mm-dd local

interface Filtro { de: string; ate: string; porta: string; resultado: string; busca: string }

export function Acessos() {
  const { locais, dispositivos } = usePortas();
  const [params] = useSearchParams();
  const [filtro, setFiltro] = useState<Filtro>({
    de: hojeISO(), ate: hojeISO(), porta: "", resultado: params.get("resultado") ?? "", busca: "",
  });
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [novos, setNovos] = useState<Set<number>>(new Set());
  const [carregando, setCarregando] = useState(true);
  const [temMais, setTemMais] = useState(false);
  const filtroAtual = useRef(filtro);
  filtroAtual.current = filtro;

  const buscar = useCallback(async (f: Filtro, depoisDe?: string) => {
    let q = supabase.from("eventos").select("*")
      .gte("ocorrido_em", new Date(f.de + "T00:00:00").toISOString())
      .lte("ocorrido_em", new Date(f.ate + "T23:59:59.999").toISOString())
      .order("ocorrido_em", { ascending: false }).limit(POR_PAGINA);
    if (f.porta) q = q.eq("dispositivo_id", f.porta);
    if (f.resultado) q = q.eq("liberado", f.resultado === "liberado");
    if (f.busca.trim()) {
      const b = f.busca.trim().replace(/[%,()]/g, "");
      q = q.or(`nome_usuario.ilike.%${b}%,codigo_usuario.ilike.%${b}%`);
    }
    if (depoisDe) q = q.lt("ocorrido_em", depoisDe);
    const { data } = await q;
    return data ?? [];
  }, []);

  useEffect(() => {
    setCarregando(true);
    const t = setTimeout(async () => {
      const lista = await buscar(filtro);
      setEventos(lista);
      setTemMais(lista.length === POR_PAGINA);
      setCarregando(false);
    }, 250);
    return () => clearTimeout(t);
  }, [filtro, buscar]);

  async function carregarMais() {
    const ultimo = eventos[eventos.length - 1];
    const mais = await buscar(filtro, ultimo.ocorrido_em);
    setEventos((e) => [...e, ...mais]);
    setTemMais(mais.length === POR_PAGINA);
  }

  useNovosEventos(useCallback((e: Evento) => {
    const f = filtroAtual.current;
    const dia = new Date(e.ocorrido_em).toLocaleDateString("sv-SE");
    const b = f.busca.trim().toLowerCase();
    if (dia < f.de || dia > f.ate) return;
    if (f.porta && e.dispositivo_id !== f.porta) return;
    if (f.resultado && e.liberado !== (f.resultado === "liberado")) return;
    if (b && !`${e.nome_usuario ?? ""} ${e.codigo_usuario ?? ""}`.toLowerCase().includes(b)) return;
    // acessos recuperados do aparelho chegam atrasados: mantém a lista em ordem de horário
    setEventos((lista) => [e, ...lista].sort((a, b) => b.ocorrido_em.localeCompare(a.ocorrido_em)));
    setNovos((s) => new Set(s).add(e.id));
  }, []));

  function exportar() {
    const linhas = [["Data/hora", "Pessoa", "ID", "Porta", "Método", "Resultado", "Motivo"]];
    for (const e of eventos) {
      linhas.push([dataHora(e.ocorrido_em), e.nome_usuario ?? "", e.codigo_usuario ?? "",
        nomePorta(dispositivos, locais, e.dispositivo_id), nomeMetodo(e.metodo),
        e.liberado ? "Liberado" : "Negado", nomeErro(e.codigo_erro)]);
    }
    const csv = linhas.map((l) => l.map((c) => `"${c.replace(/"/g, '""')}"`).join(";")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    a.download = `acessos_${filtro.de}_a_${filtro.ate}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const muda = (campo: keyof Filtro) => (e: { target: { value: string } }) =>
    setFiltro((f) => ({ ...f, [campo]: e.target.value }));

  return (
    <>
      <div className="topo">
        <h1>Lista de acessos</h1>
        <button className="btn" onClick={exportar} disabled={!eventos.length}>Exportar planilha</button>
      </div>
      <div className="filtros">
        <label>De<input type="date" value={filtro.de} onChange={muda("de")} max={filtro.ate} /></label>
        <label>Até<input type="date" value={filtro.ate} onChange={muda("ate")} min={filtro.de} /></label>
        <label>Porta
          <select value={filtro.porta} onChange={muda("porta")}>
            <option value="">Todas</option>
            {dispositivos.map((d) => <option key={d.id} value={d.id}>{nomePorta(dispositivos, locais, d.id)}</option>)}
          </select>
        </label>
        <label>Resultado
          <select value={filtro.resultado} onChange={muda("resultado")}>
            <option value="">Todos</option>
            <option value="liberado">Liberados</option>
            <option value="negado">Negados</option>
          </select>
        </label>
        <label className="cresce">Pessoa<input placeholder="Nome ou ID" value={filtro.busca} onChange={muda("busca")} /></label>
      </div>
      <section className="folha">
        {carregando ? <Carregando /> : (
          <>
            <ListaEventos eventos={eventos} dispositivos={dispositivos} locais={locais} novos={novos}
              vazio="Nenhuma passagem nesse período. Ajuste as datas ou os filtros acima." />
            {temMais && <div className="centro"><button className="btn" onClick={carregarMais}>Carregar mais</button></div>}
          </>
        )}
      </section>
    </>
  );
}
