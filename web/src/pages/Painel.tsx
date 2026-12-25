import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useNovosEventos, usePortas } from "../lib/dados";
import type { Evento } from "../lib/tipos";
import { estaOnline, inicioDoDia, tempoDesde } from "../lib/util";
import { ListaEventos } from "../components/ListaEventos";
import { Carregando } from "../components/Ui";

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function Painel() {
  const { locais, dispositivos, carregando } = usePortas();
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [novos, setNovos] = useState<Set<number>>(new Set());
  const [cont, setCont] = useState({ pessoas: 0, liberados: 0, negados: 0 });

  useEffect(() => {
    const hoje = inicioDoDia();
    Promise.all([
      supabase.from("pessoas").select("id", { count: "exact", head: true }).eq("ativo", true),
      supabase.from("eventos").select("id", { count: "exact", head: true }).gte("ocorrido_em", hoje).eq("liberado", true),
      supabase.from("eventos").select("id", { count: "exact", head: true }).gte("ocorrido_em", hoje).eq("liberado", false),
      supabase.from("eventos").select("*").gte("ocorrido_em", hoje).order("ocorrido_em", { ascending: false }).limit(25),
    ]).then(([p, l, n, e]) => {
      setCont({ pessoas: p.count ?? 0, liberados: l.count ?? 0, negados: n.count ?? 0 });
      setEventos(e.data ?? []);
    });
  }, []);

  useNovosEventos(useCallback((e: Evento) => {
    setEventos((lista) => [e, ...lista].slice(0, 25));
    setNovos((s) => new Set(s).add(e.id));
    setCont((c) => e.liberado ? { ...c, liberados: c.liberados + 1 } : { ...c, negados: c.negados + 1 });
  }, []));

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
        <Link to="/acessos?resultado=liberado"><b>{plural(cont.liberados, "entrada liberada", "entradas liberadas")}</b></Link>
        {", "}
        <Link to="/acessos?resultado=negado" className={cont.negados ? "tem-negado" : undefined}>
          <b>{plural(cont.negados, "negada", "negadas")}</b>
        </Link>
        {". "}
        {carregando ? "…" : <><b>{online} de {ativas.length}</b> portas respondendo. </>}
        <Link to="/funcionarios"><b>{plural(cont.pessoas, "funcionário ativo", "funcionários ativos")}</b></Link>.
      </p>

      <div className="painel-grade">
        <section className="folha">
          <div className="folha-topo">
            <h2>Passagens de hoje</h2>
            <Link to="/acessos" className="btn-link">Abrir livro completo</Link>
          </div>
          {carregando ? <Carregando /> :
            <ListaEventos eventos={eventos} dispositivos={dispositivos} locais={locais} novos={novos} soHora
              vazio="Ninguém passou pelas portas hoje ainda. Cada passagem aparece aqui no momento em que acontece." />}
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
