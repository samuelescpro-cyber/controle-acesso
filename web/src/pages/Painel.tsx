import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { buscarTodos, nomePorta, useNovosEventos, usePortas } from "../lib/dados";
import type { Departamento, Evento, Pessoa } from "../lib/tipos";
import { estaOnline, inicioDoDia, tempoDesde } from "../lib/util";
import { ListaEventos } from "../components/ListaEventos";
import { Carregando } from "../components/Ui";

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const MOSTRAR = 60;

/** Todas as passagens de hoje, em partes de 1.000. */
async function eventosDeHoje(): Promise<Evento[]> {
  const hoje = inicioDoDia();
  const tudo: Evento[] = [];
  for (let de = 0; de < 10000; de += 1000) {
    const { data } = await supabase.from("eventos").select("*").gte("ocorrido_em", hoje)
      .order("ocorrido_em", { ascending: false }).range(de, de + 999);
    tudo.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return tudo;
}

export function Painel() {
  const { locais, dispositivos, carregando } = usePortas();
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [novos, setNovos] = useState<Set<number>>(new Set());
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [departamentos, setDepartamentos] = useState<Departamento[]>([]);
  const [filtro, setFiltro] = useState({ resultado: "", porta: "", dep: "", busca: "" });
  const [mostrar, setMostrar] = useState(MOSTRAR);

  useEffect(() => {
    Promise.all([
      eventosDeHoje(),
      buscarTodos<Pessoa>("pessoas", "id,ativo,departamento_id"),
      buscarTodos<Departamento>("departamentos", "id,nome"),
    ]).then(([e, p, d]) => {
      setEventos(e);
      setPessoas(p);
      setDepartamentos(d.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")));
    });
  }, []);

  useNovosEventos(useCallback((e: Evento) => {
    if (e.ocorrido_em < inicioDoDia()) return; // acesso recuperado de outro dia
    // acessos recuperados do aparelho chegam atrasados: mantém a lista em ordem de horário
    setEventos((lista) => [e, ...lista].sort((a, b) => b.ocorrido_em.localeCompare(a.ocorrido_em)));
    setNovos((s) => new Set(s).add(e.id));
  }, []));

  const depDaPessoa = useMemo(() => new Map(pessoas.map((p) => [p.id, p.departamento_id])), [pessoas]);
  const liberados = eventos.filter((e) => e.liberado).length;
  const negados = eventos.length - liberados;
  const ativosPessoas = pessoas.filter((p) => p.ativo).length;

  const filtrados = eventos.filter((e) => {
    if (filtro.resultado && e.liberado !== (filtro.resultado === "liberado")) return false;
    if (filtro.porta && e.dispositivo_id !== filtro.porta) return false;
    if (filtro.dep) {
      const dep = e.pessoa_id ? depDaPessoa.get(e.pessoa_id) ?? null : null;
      if (filtro.dep === "sem" ? !!dep || !e.pessoa_id : dep !== filtro.dep) return false;
    }
    const b = filtro.busca.trim().toLowerCase();
    return !b || `${e.nome_usuario ?? ""} ${e.codigo_usuario ?? ""}`.toLowerCase().includes(b);
  });
  const temFiltro = Object.values(filtro).some(Boolean);
  const muda = (campo: keyof typeof filtro) => (ev: { target: { value: string } }) => {
    setFiltro((f) => ({ ...f, [campo]: ev.target.value }));
    setMostrar(MOSTRAR);
  };

  const ativas = dispositivos.filter((d) => d.ativo);
  const online = ativas.filter((d) => estaOnline(d)).length;
  const dataHoje = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });

  return (
    <>
      <div className="topo">
        <div>
          <h1>Hoje</h1>
          <p className="data-hoje">{dataHoje}</p>
        </div>
      </div>

      <p className="resumo">
        <Link to="/acessos?resultado=liberado"><b>{plural(liberados, "entrada liberada", "entradas liberadas")}</b></Link>
        {", "}
        <Link to="/acessos?resultado=negado" className={negados ? "tem-negado" : undefined}>
          <b>{plural(negados, "negada", "negadas")}</b>
        </Link>
        {". "}
        {carregando ? "…" : <><b>{online} de {ativas.length}</b> portas respondendo. </>}
        <Link to="/funcionarios"><b>{plural(ativosPessoas, "funcionário ativo", "funcionários ativos")}</b></Link>.
      </p>

      <div className="painel-grade">
        <section className="folha">
          <div className="folha-topo">
            <h2>Passagens de hoje</h2>
            <Link to="/acessos" className="btn-link">Abrir lista completa</Link>
          </div>
          <div className="filtros filtros-dentro">
            <div className="segmentos" role="group" aria-label="Resultado">
              {[["", "Todas"], ["liberado", "Liberadas"], ["negado", "Negadas"]].map(([v, r]) => (
                <button key={v} type="button" aria-pressed={filtro.resultado === v}
                  onClick={() => muda("resultado")({ target: { value: v } })}>{r}</button>
              ))}
            </div>
            <label>Porta
              <select value={filtro.porta} onChange={muda("porta")}>
                <option value="">Todas</option>
                {dispositivos.map((d) => <option key={d.id} value={d.id}>{nomePorta(dispositivos, locais, d.id)}</option>)}
              </select>
            </label>
            <label>Departamento
              <select value={filtro.dep} onChange={muda("dep")}>
                <option value="">Todos</option>
                {departamentos.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
                <option value="sem">Sem departamento</option>
              </select>
            </label>
            <label className="cresce">Pessoa
              <input placeholder="Nome ou ID" value={filtro.busca} onChange={muda("busca")} />
            </label>
            {temFiltro && (
              <button type="button" className="btn-link limpar"
                onClick={() => { setFiltro({ resultado: "", porta: "", dep: "", busca: "" }); setMostrar(MOSTRAR); }}>
                Limpar filtros
              </button>
            )}
          </div>
          {temFiltro && <p className="dep-contagem">{plural(filtrados.length, "passagem encontrada", "passagens encontradas")} hoje.</p>}
          {carregando ? <Carregando /> : (
            <>
              <ListaEventos eventos={filtrados.slice(0, mostrar)} dispositivos={dispositivos} locais={locais} novos={novos} soHora
                vazio={temFiltro ? "Nenhuma passagem hoje com esses filtros." : "Ninguém passou pelas portas hoje ainda. Cada passagem aparece aqui no momento em que acontece."} />
              {filtrados.length > mostrar && (
                <div className="centro">
                  <button className="btn" onClick={() => setMostrar((m) => m + MOSTRAR)}>
                    Mostrar mais ({filtrados.length - mostrar} restantes)
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        <aside className="folha portas-lado">
          <div className="folha-topo">
            <h2>Portas</h2>
            <Link to="/portas" className="btn-link">Gerenciar</Link>
          </div>
          {!dispositivos.length ? (
            <p className="sutil">Nenhuma porta cadastrada. <Link to="/portas">Cadastrar porta</Link></p>
          ) : (
            <ul className="lista-portas">
              {dispositivos.map((d) => {
                const on = d.ativo && estaOnline(d);
                return (
                  <li key={d.id}>
                    <span className={"estado " + (!d.ativo ? "estado-pausa" : on ? "estado-on" : "estado-off")} aria-hidden />
                    <span className="lp-nome">{d.nome}</span>
                    <span className="lp-info">
                      {!d.ativo ? "Pausada" : on ? "Respondendo" : `Sem resposta ${tempoDesde(d.ultimo_contato) === "nunca" ? "" : tempoDesde(d.ultimo_contato)}`}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </aside>
      </div>
    </>
  );
}
