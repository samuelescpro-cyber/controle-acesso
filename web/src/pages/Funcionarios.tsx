import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { buscarTodos, usePortas } from "../lib/dados";
import { useSessao } from "../components/Sessao";
import type { Departamento, Dispositivo, Horario, Local, Pessoa, Permissao, Sincronizacao } from "../lib/tipos";
import { textoDias, textoJanelas } from "../lib/horarios";
import { prepararFoto, tempoDesde } from "../lib/util";
import { Avatar, Carregando, Modal, useAvisos, Vazio } from "../components/Ui";
import { Camera } from "../components/Camera";


const vencido = (p: Pessoa) => !!p.valido_ate && p.valido_ate < new Date().toLocaleDateString("sv-SE");

type Resumo = { texto: string; classe: string; titulo?: string };

function resumoSync(p: Pessoa, portas: string[], sync: Map<string, Sincronizacao>, disp: Dispositivo[]): Resumo {
  if (!p.ativo) return { texto: "Inativo", classe: "selo-neutro" };
  if (vencido(p)) return { texto: "Vencido", classe: "selo-alerta" };
  if (!p.foto_path) return { texto: "Sem foto", classe: "selo-alerta" };
  const alvo = portas.filter((id) => disp.find((d) => d.id === id)?.ativo);
  if (!alvo.length) return { texto: "Sem portas", classe: "selo-neutro" };
  const erros = alvo.filter((id) => sync.get(p.codigo + id)?.estado === "erro");
  if (erros.length) {
    return { texto: `Erro em ${erros.length}`, classe: "selo-erro",
      titulo: erros.map((id) => sync.get(p.codigo + id)?.mensagem).join("\n") };
  }
  const ok = alvo.filter((id) => {
    const s = sync.get(p.codigo + id);
    return s?.estado === "ok" && s.atualizado_em >= p.atualizado_em;
  }).length;
  return ok === alvo.length
    ? { texto: alvo.length === 1 ? "Gravado" : `Gravado em ${ok} de ${alvo.length}`, classe: "selo-ok" }
    : { texto: `Enviando (${ok} de ${alvo.length})`, classe: "selo-info" };
}

export function Funcionarios() {
  const { locais, dispositivos } = usePortas();
  const avisar = useAvisos();
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [permissoes, setPermissoes] = useState<Permissao[]>([]);
  const [sync, setSync] = useState<Map<string, Sincronizacao>>(new Map());
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [situacao, setSituacao] = useState("ativos");
  const [editando, setEditando] = useState<Pessoa | "nova" | null>(null);
  const [departamentos, setDepartamentos] = useState<Departamento[]>([]);
  const [horarios, setHorarios] = useState<Horario[]>([]);
  const [filtroDep, setFiltroDep] = useState("");
  const [params, setParams] = useSearchParams();

  const recarregar = useCallback(async () => {
    try {
      const [p, pe, s, d, h] = await Promise.all([
        buscarTodos<Pessoa>("pessoas"),
        buscarTodos<Permissao>("permissoes", "pessoa_id,dispositivo_id"),
        buscarTodos<Sincronizacao>("sincronizacao"),
        buscarTodos<Departamento>("departamentos", "id,nome"),
        buscarTodos<Horario>("horarios"),
      ]);
      setHorarios(h.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")));
      d.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      setDepartamentos(d);
      p.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
      setPessoas(p);
      setPermissoes(pe);
      setSync(new Map(s.map((x) => [x.pessoa_codigo + x.dispositivo_id, x])));
    } catch (e) {
      avisar("Erro ao carregar: " + (e as Error).message, "erro");
    }
    setCarregando(false);
  }, [avisar]);

  useEffect(() => { recarregar(); }, [recarregar]);

  // Vindo da tela de Departamentos: abre direto o cadastro da pessoa
  useEffect(() => {
    const id = params.get("pessoa");
    if (!id || !pessoas.length) return;
    const p = pessoas.find((x) => x.id === id);
    if (p) setEditando(p);
    setParams({}, { replace: true });
  }, [params, pessoas, setParams]);

  const nomeDep = useMemo(() => new Map(departamentos.map((d) => [d.id, d.nome])), [departamentos]);

  // O agente atualiza a sincronização; o painel acompanha ao vivo.
  useEffect(() => {
    const canal = supabase.channel("sync-" + Math.random())
      .on("postgres_changes", { event: "*", schema: "public", table: "sincronizacao" }, (p) => {
        const s = p.new as Sincronizacao;
        if (s?.pessoa_codigo) setSync((m) => new Map(m).set(s.pessoa_codigo + s.dispositivo_id, s));
      })
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, []);

  const portasDe = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const p of permissoes) m.set(p.pessoa_id, [...(m.get(p.pessoa_id) ?? []), p.dispositivo_id]);
    return m;
  }, [permissoes]);

  const visiveis = pessoas.filter((p) => {
    if (situacao === "ativos" && !p.ativo) return false;
    if (situacao === "inativos" && p.ativo) return false;
    if (filtroDep === "sem" && p.departamento_id) return false;
    if (filtroDep && filtroDep !== "sem" && p.departamento_id !== filtroDep) return false;
    const b = busca.trim().toLowerCase();
    const dep = p.departamento_id ? nomeDep.get(p.departamento_id) ?? "" : "";
    return !b || `${p.nome} ${p.codigo} ${dep} ${p.documento ?? ""}`.toLowerCase().includes(b);
  });

  return (
    <>
      <div className="topo">
        <div>
        <h1>Funcionários</h1>
          <p className="data-hoje">{pessoas.filter((p) => p.ativo).length} ativos, {pessoas.length} no total</p>
        </div>
        <button className="btn btn-primario" onClick={() => setEditando("nova")}>Novo funcionário</button>
      </div>
      <div className="filtros">
        <label className="cresce">Buscar
          <input placeholder="Nome, ID, departamento ou documento" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </label>
        <label>Departamento
          <select value={filtroDep} onChange={(e) => setFiltroDep(e.target.value)}>
            <option value="">Todos</option>
            {departamentos.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
            <option value="sem">Sem departamento</option>
          </select>
        </label>
        <label>Situação
          <select value={situacao} onChange={(e) => setSituacao(e.target.value)}>
            <option value="ativos">Ativos</option>
            <option value="inativos">Inativos</option>
            <option value="todos">Todos</option>
          </select>
        </label>
      </div>

      <section className="folha">
        {carregando ? <Carregando /> : !visiveis.length ? (
          <Vazio>{pessoas.length ? "Ninguém encontrado com esse filtro." : "Cadastre o primeiro funcionário."}</Vazio>
        ) : (
          <div className="tabela-envolve">
            <table className="livro clicavel">
              <thead><tr><th></th><th>Nome</th><th>ID</th><th>Departamento</th><th>Horário</th><th>Acesso até</th><th>Nos aparelhos</th></tr></thead>
              <tbody>
                {visiveis.map((p) => {
                  const r = resumoSync(p, portasDe.get(p.id) ?? [], sync, dispositivos);
                  return (
                    <tr key={p.id} onClick={() => setEditando(p)}>
                      <td className="col-avatar"><Avatar caminho={p.foto_path} nome={p.nome} tamanho={34} /></td>
                      <td><b>{p.nome}</b></td>
                      <td className="num">{p.codigo}</td>
                      <td>{p.departamento_id ? nomeDep.get(p.departamento_id) : <span className="sutil">Sem departamento</span>}</td>
                      <td>{p.horario_id ? horarios.find((h) => h.id === p.horario_id)?.nome : <span className="acesso-total">Acesso total</span>}</td>
                      <td>{p.valido_ate ? new Date(p.valido_ate + "T12:00").toLocaleDateString("pt-BR") : "Sem limite"}</td>
                      <td><span className={"selo " + r.classe} title={r.titulo}>{r.texto}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {editando && (
        <FormPessoa pessoa={editando === "nova" ? null : editando} locais={locais} dispositivos={dispositivos}
          portasAtuais={editando === "nova" ? [] : portasDe.get(editando.id) ?? []} sync={sync}
          departamentos={departamentos} horarios={horarios}
          aoFechar={() => setEditando(null)} aoSalvar={() => { setEditando(null); recarregar(); }} />
      )}
    </>
  );
}

function FormPessoa({ pessoa, locais, dispositivos, portasAtuais, sync, departamentos, horarios, aoFechar, aoSalvar }: {
  pessoa: Pessoa | null; locais: Local[]; dispositivos: Dispositivo[]; portasAtuais: string[];
  departamentos: Departamento[]; horarios: Horario[];
  sync: Map<string, Sincronizacao>; aoFechar: () => void; aoSalvar: () => void;
}) {
  const avisar = useAvisos();
  const { sessao } = useSessao();
  const [nome, setNome] = useState(pessoa?.nome ?? "");
  const [documento, setDocumento] = useState(pessoa?.documento ?? "");
  const [departamentoId, setDepartamentoId] = useState(pessoa?.departamento_id ?? "");
  const [horarioId, setHorarioId] = useState(pessoa?.horario_id ?? "");
  const horarioEscolhido = horarios.find((h) => h.id === horarioId);
  const [validoAte, setValidoAte] = useState(pessoa?.valido_ate ?? "");
  const [ativo, setAtivo] = useState(pessoa?.ativo ?? true);
  const [portas, setPortas] = useState<Set<string>>(new Set(portasAtuais));
  const [foto, setFoto] = useState<Blob | null>(null);
  const [previa, setPrevia] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);

  useEffect(() => () => { if (previa) URL.revokeObjectURL(previa); }, [previa]);

  async function usarFoto(b: Blob) {
    setCamera(false);
    try {
      const pronta = await prepararFoto(b);
      setFoto(pronta);
      setPrevia(URL.createObjectURL(pronta));
    } catch {
      avisar("Não consegui ler essa imagem. Use JPG ou PNG.", "erro");
    }
  }

  const alterna = (id: string) => setPortas((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!pessoa && !foto && !confirm("Salvar sem foto? A pessoa só entra pelo rosto depois que tiver foto.")) return;
    setSalvando(true);
    try {
      const dados = {
        nome: nome.trim(), documento: documento.trim() || null, departamento_id: departamentoId || null, horario_id: horarioId || null,
        valido_ate: validoAte || null, ativo,
      };
      let atual: Pessoa;
      if (pessoa) {
        const { data, error } = await supabase.from("pessoas").update(dados).eq("id", pessoa.id).select().single();
        if (error) throw error;
        atual = data;
      } else {
        const { data, error } = await supabase.from("pessoas").insert({ ...dados, criado_por: sessao?.user.id }).select().single();
        if (error) throw error;
        atual = data;
      }

      if (foto) {
        const caminho = `${atual.id}/${Date.now()}.jpg`;
        const up = await supabase.storage.from("fotos").upload(caminho, foto, { contentType: "image/jpeg" });
        if (up.error) throw up.error;
        const { error } = await supabase.from("pessoas").update({ foto_path: caminho }).eq("id", atual.id);
        if (error) throw error;
        if (atual.foto_path) await supabase.storage.from("fotos").remove([atual.foto_path]);
      }

      const antes = new Set(portasAtuais);
      const remover = [...antes].filter((id) => !portas.has(id));
      const incluir = [...portas].filter((id) => !antes.has(id));
      if (remover.length) {
        const { error } = await supabase.from("permissoes").delete().eq("pessoa_id", atual.id).in("dispositivo_id", remover);
        if (error) throw error;
      }
      if (incluir.length) {
        const { error } = await supabase.from("permissoes").insert(incluir.map((d) => ({ pessoa_id: atual.id, dispositivo_id: d })));
        if (error) throw error;
      }
      avisar(pessoa ? "Cadastro atualizado." : `Funcionário cadastrado com o ID ${atual.codigo}.`);
      aoSalvar();
    } catch (err) {
      avisar("Erro ao salvar: " + (err as Error).message, "erro");
      setSalvando(false);
    }
  }

  async function excluir() {
    if (!pessoa) return;
    if (!confirm(`Excluir ${pessoa.nome} de vez? A foto é apagada e o rosto sai de todos os aparelhos. O histórico de acessos continua.`)) return;
    setSalvando(true);
    if (pessoa.foto_path) await supabase.storage.from("fotos").remove([pessoa.foto_path]);
    const { error } = await supabase.from("pessoas").delete().eq("id", pessoa.id);
    if (error) { setSalvando(false); return avisar(error.message, "erro"); }
    avisar("Funcionário excluído.");
    aoSalvar();
  }

  const fotoAtual = previa
    ? <img className="avatar" src={previa} alt="Nova foto" style={{ width: 132, height: 132 }} />
    : <Avatar caminho={pessoa?.foto_path ?? null} nome={nome || "?"} tamanho={132} />;

  return (
    <Modal titulo={pessoa ? `Funcionário ${pessoa.codigo}` : "Novo funcionário"} aoFechar={aoFechar} largo>
      {camera ? <Camera aoCapturar={usarFoto} aoCancelar={() => setCamera(false)} /> : (
        <form onSubmit={salvar} className="form form-pessoa">
          <div className="foto-bloco">
            {fotoAtual}
            <div className="acoes coluna">
              <button type="button" className="btn" onClick={() => setCamera(true)}>Tirar foto</button>
              <button type="button" className="btn" onClick={() => arquivo.current?.click()}>Enviar arquivo</button>
              <input ref={arquivo} type="file" accept="image/*" hidden
                onChange={(e) => { const f = e.target.files?.[0]; if (f) usarFoto(f); e.target.value = ""; }} />
            </div>
          </div>

          <div className="campos">
            <label className="largura-total">Nome completo
              <input value={nome} onChange={(e) => setNome(e.target.value)} required autoFocus maxLength={60} />
            </label>
            <label>Departamento
              <select value={departamentoId} onChange={(e) => setDepartamentoId(e.target.value)}>
                <option value="">Sem departamento</option>
                {departamentos.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
              </select>
            </label>
            <label className="largura-total">Horário de acesso
              <select value={horarioId} onChange={(e) => setHorarioId(e.target.value)}>
                <option value="">Acesso total (sem restrição de horário)</option>
                {horarios.map((h) => <option key={h.id} value={h.id}>{h.nome}</option>)}
              </select>
              <span className="explica-horario">
                {horarioEscolhido
                  ? <>O rosto abre a porta de {textoDias(horarioEscolhido.dias)} {textoJanelas(horarioEscolhido)}. Fora disso, a entrada é negada.</>
                  : <>Entra a qualquer hora, todos os dias. Indicado para gerência, diretoria e motoristas.</>}
              </span>
            </label>
            <label>Matrícula / documento<input value={documento} onChange={(e) => setDocumento(e.target.value)} /></label>
            <label><span>Válido até <span className="sutil">(vazio = sem limite)</span></span>
              <input type="date" value={validoAte} onChange={(e) => setValidoAte(e.target.value)} />
            </label>
            <label className="check">
              <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
              Ativo (desmarque para bloquear sem excluir)
            </label>
          </div>

          <fieldset className="portas-escolha largura-total">
            <legend>Portas que pode abrir</legend>
            {!dispositivos.length && <p className="sutil">Cadastre as portas na tela Portas.</p>}
            {locais.map((l) => {
              const ds = dispositivos.filter((d) => d.local_id === l.id);
              if (!ds.length) return null;
              const todas = ds.every((d) => portas.has(d.id));
              return (
                <div key={l.id} className="portas-local">
                  <div className="portas-local-topo">
                    <b>{l.nome}</b>
                    <button type="button" className="btn-link" onClick={() => setPortas((s) => {
                      const n = new Set(s);
                      ds.forEach((d) => (todas ? n.delete(d.id) : n.add(d.id)));
                      return n;
                    })}>{todas ? "Desmarcar todas" : "Marcar todas"}</button>
                  </div>
                  <div className="portas-lista">
                    {ds.map((d) => {
                      const s = pessoa ? sync.get(pessoa.codigo + d.id) : undefined;
                      return (
                        <label key={d.id} className={"porta-opcao" + (portas.has(d.id) ? " marcada" : "")}>
                          <input type="checkbox" checked={portas.has(d.id)} onChange={() => alterna(d.id)} />
                          <span>{d.nome}</span>
                          {s && portas.has(d.id) && (
                            <small className={s.estado === "erro" ? "cor-erro" : "sutil"} title={s.mensagem ?? ""}>
                              {s.estado === "ok" ? `no aparelho ${tempoDesde(s.atualizado_em)}` : s.estado === "erro" ? "erro" : ""}
                            </small>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </fieldset>

          <div className="acoes fim largura-total">
            {pessoa && <button type="button" className="btn perigo" onClick={excluir} disabled={salvando}>Excluir</button>}
            <span className="cresce" />
            <button type="button" className="btn" onClick={aoFechar}>Cancelar</button>
            <button className="btn btn-primario" disabled={salvando}>{salvando ? "Salvando..." : "Salvar"}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
