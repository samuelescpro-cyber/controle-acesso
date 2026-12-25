import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { buscarTodos, usePortas } from "../lib/dados";
import type { Departamento, Evento, Pessoa } from "../lib/tipos";
import { ListaEventos } from "../components/ListaEventos";
import { Avatar, Carregando, Modal, useAvisos, Vazio } from "../components/Ui";

const SEM = "sem"; // pseudo-departamento para quem ainda não tem um
const POR_PAGINA = 150;
const hojeISO = () => new Date().toLocaleDateString("sv-SE");
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function Departamentos() {
  const avisar = useAvisos();
  const [params, setParams] = useSearchParams();
  const [departamentos, setDepartamentos] = useState<Departamento[]>([]);
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [editando, setEditando] = useState<Departamento | "novo" | null>(null);

  const recarregar = useCallback(async () => {
    try {
      const [d, p] = await Promise.all([
        buscarTodos<Departamento>("departamentos", "id,nome"),
        buscarTodos<Pessoa>("pessoas", "id,codigo,nome,ativo,foto_path,departamento_id"),
      ]);
      d.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      p.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      setDepartamentos(d);
      setPessoas(p);
    } catch (e) {
      avisar("Erro ao carregar: " + (e as Error).message, "erro");
    }
    setCarregando(false);
  }, [avisar]);

  useEffect(() => { recarregar(); }, [recarregar]);

  const porDep = useMemo(() => {
    const m = new Map<string, Pessoa[]>();
    for (const p of pessoas) {
      const k = p.departamento_id ?? SEM;
      m.set(k, [...(m.get(k) ?? []), p]);
    }
    return m;
  }, [pessoas]);

  const semDep = porDep.get(SEM)?.length ?? 0;
  const selecionado = params.get("d") ?? departamentos[0]?.id ?? (semDep ? SEM : null);
  const atual = departamentos.find((d) => d.id === selecionado);
  const escolher = (id: string) => setParams({ d: id });

  return (
    <>
      <div className="topo">
        <div>
          <h1>Departamentos</h1>
          <p className="data-hoje">Quem trabalha em cada área e por onde passou</p>
        </div>
        <button className="btn btn-primario" onClick={() => setEditando("novo")}>Novo departamento</button>
      </div>

      {carregando ? <Carregando /> : !departamentos.length && !semDep ? (
        <section className="folha">
          <Vazio>
            Crie os departamentos da empresa (Administrativo, Produção, Logística…) e depois escolha o
            departamento de cada pessoa no cadastro de funcionários.
          </Vazio>
        </section>
      ) : (
        <div className="dep-grade">
          <nav className="dep-lista" aria-label="Departamentos">
            {departamentos.map((d) => (
              <button key={d.id} className={d.id === selecionado ? "ativo" : undefined}
                aria-current={d.id === selecionado ? "true" : undefined} onClick={() => escolher(d.id)}>
                <span>{d.nome}</span>
                <span className="dep-qtd">{porDep.get(d.id)?.filter((p) => p.ativo).length ?? 0}</span>
              </button>
            ))}
            {semDep > 0 && (
              <button className={"dep-sem" + (selecionado === SEM ? " ativo" : "")}
                aria-current={selecionado === SEM ? "true" : undefined} onClick={() => escolher(SEM)}>
                <span>Sem departamento</span>
                <span className="dep-qtd">{semDep}</span>
              </button>
            )}
          </nav>

          {selecionado && (
            <DetalheDepartamento key={selecionado} id={selecionado}
              nome={selecionado === SEM ? "Sem departamento" : atual?.nome ?? ""}
              pessoas={porDep.get(selecionado) ?? []}
              aoEditar={atual ? () => setEditando(atual) : undefined} />
          )}
        </div>
      )}

      {editando && (
        <FormDepartamento dep={editando === "novo" ? null : editando} qtd={editando === "novo" ? 0 : porDep.get(editando.id)?.length ?? 0}
          aoFechar={() => setEditando(null)}
          aoSalvar={(id) => { setEditando(null); recarregar().then(() => id ? escolher(id) : setParams({})); }} />
      )}
    </>
  );
}

function DetalheDepartamento({ id, nome, pessoas, aoEditar }: {
  id: string; nome: string; pessoas: Pessoa[]; aoEditar?: () => void;
}) {
  const [aba, setAba] = useState<"pessoas" | "acessos">("pessoas");
  const ativos = pessoas.filter((p) => p.ativo).length;
  const navegar = useNavigate();

  return (
    <section className="folha dep-detalhe">
      <div className="folha-topo">
        <div>
          <h2 className="dep-nome">{nome}</h2>
          <p className="sutil">
            {plural(ativos, "funcionário ativo", "funcionários ativos")}
            {pessoas.length > ativos && `, ${plural(pessoas.length - ativos, "inativo", "inativos")}`}
          </p>
        </div>
        {aoEditar && <button className="btn" onClick={aoEditar}>Renomear ou excluir</button>}
      </div>

      <div className="abas" role="tablist">
        <button role="tab" aria-selected={aba === "pessoas"} onClick={() => setAba("pessoas")}>Funcionários</button>
        <button role="tab" aria-selected={aba === "acessos"} onClick={() => setAba("acessos")}>Histórico de acessos</button>
      </div>

      {aba === "pessoas" ? (
        !pessoas.length ? (
          <Vazio>Ninguém neste departamento ainda. Escolha o departamento no cadastro de cada funcionário.</Vazio>
        ) : (
          <div className="tabela-envolve">
            <table className="livro clicavel">
              <thead><tr><th></th><th>Nome</th><th>ID</th><th>Situação</th></tr></thead>
              <tbody>
                {pessoas.map((p) => (
                  <tr key={p.id} onClick={() => navegar(`/funcionarios?pessoa=${p.id}`)} title="Abrir cadastro">
                    <td className="col-avatar"><Avatar caminho={p.foto_path} nome={p.nome} tamanho={30} /></td>
                    <td><b>{p.nome}</b></td>
                    <td className="num">{p.codigo}</td>
                    <td>{p.ativo ? "Ativo" : <span className="sutil">Inativo</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : (
        <HistoricoDepartamento id={id} />
      )}
    </section>
  );
}

function HistoricoDepartamento({ id }: { id: string }) {
  const { locais, dispositivos } = usePortas();
  const [de, setDe] = useState(hojeISO());
  const [ate, setAte] = useState(hojeISO());
  const [resultado, setResultado] = useState("");
  const [eventos, setEventos] = useState<Evento[]>([]);
  const [cont, setCont] = useState({ liberados: 0, negados: 0 });
  const [carregando, setCarregando] = useState(true);
  const [temMais, setTemMais] = useState(false);

  // Acessos das pessoas deste departamento (junta eventos com pessoas pelo pessoa_id)
  const consulta = useCallback((colunas: string, opcoes?: { count: "exact"; head: true }) => {
    let q = supabase.from("eventos").select(colunas, opcoes)
      .gte("ocorrido_em", new Date(de + "T00:00:00").toISOString())
      .lte("ocorrido_em", new Date(ate + "T23:59:59.999").toISOString());
    q = id === SEM ? q.is("pessoas.departamento_id", null) : q.eq("pessoas.departamento_id", id);
    return q;
  }, [id, de, ate]);

  const buscar = useCallback(async (antesDe?: string) => {
    let q = consulta("*, pessoas!inner(departamento_id)").order("ocorrido_em", { ascending: false }).limit(POR_PAGINA);
    if (resultado) q = q.eq("liberado", resultado === "liberado");
    if (antesDe) q = q.lt("ocorrido_em", antesDe);
    const { data } = await q;
    return (data ?? []) as unknown as Evento[];
  }, [consulta, resultado]);

  useEffect(() => {
    let vivo = true;
    setCarregando(true);
    Promise.all([
      buscar(),
      consulta("id, pessoas!inner(departamento_id)", { count: "exact", head: true }).eq("liberado", true),
      consulta("id, pessoas!inner(departamento_id)", { count: "exact", head: true }).eq("liberado", false),
    ]).then(([lista, l, n]) => {
      if (!vivo) return;
      setEventos(lista);
      setTemMais(lista.length === POR_PAGINA);
      setCont({ liberados: l.count ?? 0, negados: n.count ?? 0 });
      setCarregando(false);
    });
    return () => { vivo = false; };
  }, [buscar, consulta]);

  async function carregarMais() {
    const mais = await buscar(eventos[eventos.length - 1].ocorrido_em);
    setEventos((e) => [...e, ...mais]);
    setTemMais(mais.length === POR_PAGINA);
  }

  return (
    <>
      <div className="filtros filtros-dentro">
        <label>De<input type="date" value={de} max={ate} onChange={(e) => setDe(e.target.value)} /></label>
        <label>Até<input type="date" value={ate} min={de} onChange={(e) => setAte(e.target.value)} /></label>
        <label>Resultado
          <select value={resultado} onChange={(e) => setResultado(e.target.value)}>
            <option value="">Liberados e negados</option>
            <option value="liberado">Só liberados</option>
            <option value="negado">Só negados</option>
          </select>
        </label>
      </div>
      <p className="dep-contagem">
        No período: <b className="cor-verde">{plural(cont.liberados, "passagem liberada", "passagens liberadas")}</b> e{" "}
        <b className={cont.negados ? "cor-erro" : undefined}>{plural(cont.negados, "negada", "negadas")}</b>.
      </p>
      {carregando ? <Carregando /> : (
        <>
          <ListaEventos eventos={eventos} dispositivos={dispositivos} locais={locais}
            vazio="Nenhuma passagem deste departamento no período escolhido." />
          {temMais && <div className="centro"><button className="btn" onClick={carregarMais}>Carregar mais</button></div>}
        </>
      )}
    </>
  );
}

function FormDepartamento({ dep, qtd, aoFechar, aoSalvar }: {
  dep: Departamento | null; qtd: number; aoFechar: () => void; aoSalvar: (id?: string) => void;
}) {
  const avisar = useAvisos();
  const [nome, setNome] = useState(dep?.nome ?? "");
  const [salvando, setSalvando] = useState(false);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    const { data, error } = dep
      ? await supabase.from("departamentos").update({ nome: nome.trim() }).eq("id", dep.id).select().single()
      : await supabase.from("departamentos").insert({ nome: nome.trim() }).select().single();
    setSalvando(false);
    if (error) return avisar(error.code === "23505" ? "Já existe um departamento com esse nome." : error.message, "erro");
    avisar(dep ? "Departamento renomeado." : "Departamento criado.");
    aoSalvar(data?.id);
  }

  async function excluir() {
    if (!dep) return;
    const aviso = qtd
      ? `Excluir "${dep.nome}"? As ${qtd} pessoa(s) dele ficam sem departamento. Ninguém perde acesso às portas.`
      : `Excluir "${dep.nome}"?`;
    if (!confirm(aviso)) return;
    const { error } = await supabase.from("departamentos").delete().eq("id", dep.id);
    if (error) return avisar(error.message, "erro");
    avisar("Departamento excluído.");
    aoSalvar();
  }

  return (
    <Modal titulo={dep ? "Renomear departamento" : "Novo departamento"} aoFechar={aoFechar}>
      <form className="form" onSubmit={salvar}>
        <label>Nome
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Produção" required autoFocus maxLength={60} />
        </label>
        <div className="acoes fim">
          {dep && <button type="button" className="btn perigo" onClick={excluir}>Excluir</button>}
          <span className="cresce" />
          <button type="button" className="btn" onClick={aoFechar}>Cancelar</button>
          <button className="btn btn-primario" disabled={salvando}>{dep ? "Salvar nome" : "Criar departamento"}</button>
        </div>
      </form>
    </Modal>
  );
}
