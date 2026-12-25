import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useNovosEventos, usePortas } from "../lib/dados";
import type { Evento } from "../lib/tipos";
import { estaOnline, inicioDoDia } from "../lib/util";
import { ListaEventos } from "../components/ListaEventos";
import { Carregando } from "../components/Ui";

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
      supabase.from("eventos").select("*").order("ocorrido_em", { ascending: false }).limit(12),
    ]).then(([p, l, n, e]) => {
      setCont({ pessoas: p.count ?? 0, liberados: l.count ?? 0, negados: n.count ?? 0 });
      setEventos(e.data ?? []);
    });
  }, []);

  useNovosEventos(useCallback((e: Evento) => {
    setEventos((lista) => [e, ...lista].slice(0, 12));
    setNovos((s) => new Set(s).add(e.id));
    setCont((c) => e.liberado ? { ...c, liberados: c.liberados + 1 } : { ...c, negados: c.negados + 1 });
  }, []));

  const online = dispositivos.filter((d) => d.ativo && estaOnline(d)).length;
  const ativos = dispositivos.filter((d) => d.ativo).length;

  return (
    <>
      <div className="topo"><h1>Painel</h1></div>
      <div className="indicadores">
        <Link to="/funcionarios" className="indicador">
          <span>Funcionários ativos</span><strong>{cont.pessoas}</strong>
        </Link>
        <Link to="/portas" className="indicador">
          <span>Portas online</span>
          <strong className={ativos && online < ativos ? "cor-alerta" : undefined}>
            {carregando ? "…" : `${online}/${ativos}`}
          </strong>
        </Link>
        <Link to="/acessos" className="indicador">
          <span>Liberados hoje</span><strong className="cor-ok">{cont.liberados}</strong>
        </Link>
        <Link to="/acessos?resultado=negado" className="indicador">
          <span>Negados hoje</span><strong className={cont.negados ? "cor-erro" : undefined}>{cont.negados}</strong>
        </Link>
      </div>

      <section className="cartao">
        <div className="cartao-topo">
          <h2><span className="ao-vivo" /> Últimos acessos</h2>
          <Link to="/acessos" className="btn-link">Ver todos</Link>
        </div>
        {carregando ? <Carregando /> :
          <ListaEventos eventos={eventos} dispositivos={dispositivos} locais={locais} novos={novos}
            vazio="Assim que alguém passar por uma porta, aparece aqui." />}
      </section>
    </>
  );
}
