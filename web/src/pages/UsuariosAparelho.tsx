import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { usePortas } from "../lib/dados";
import { useSessao } from "../components/Sessao";
import type { Comando, UsuarioAparelho } from "../lib/tipos";
import { estaOnline, tempoDesde } from "../lib/util";
import { Carregando, useAvisos, Vazio } from "../components/Ui";

async function lerLista(dispositivo: string): Promise<UsuarioAparelho[]> {
  const tudo: UsuarioAparelho[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase.from("usuarios_aparelho").select("*")
      .eq("dispositivo_id", dispositivo).order("user_id").range(de, de + 999);
    if (error) throw error;
    tudo.push(...(data ?? []));
    if (!data || data.length < 1000) return tudo;
  }
}

/** "2037-12-31 23:59:59" -> Date local, ou null */
function data(v: string | null): Date | null {
  if (!v) return null;
  const d = new Date(v.replace(" ", "T"));
  return isNaN(d.getTime()) ? null : d;
}
const fmtData = (d: Date) => d.toLocaleDateString("pt-BR");
const fmtDataHora = (d: Date) => d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

const SEM_LIMITE = new Date("2035-01-01");

export function UsuariosAparelho() {
  const { locais, dispositivos, carregando: carregandoPortas } = usePortas();
  const { sessao, nome: operador } = useSessao();
  const avisar = useAvisos();
  const [params, setParams] = useSearchParams();
  const [usuarios, setUsuarios] = useState<UsuarioAparelho[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [busca, setBusca] = useState("");
  const [origem, setOrigem] = useState("");
  const [lendo, setLendo] = useState<number | null>(null); // id do comando em andamento

  const portaId = params.get("porta") ?? dispositivos[0]?.id ?? "";
  const porta = dispositivos.find((d) => d.id === portaId);
  const local = locais.find((l) => l.id === porta?.local_id);

  const recarregar = useCallback(async () => {
    if (!portaId) return setCarregando(false);
    setCarregando(true);
    try {
      setUsuarios(await lerLista(portaId));
    } catch (e) {
      avisar("Erro ao carregar a lista: " + (e as Error).message, "erro");
    }
    setCarregando(false);
  }, [portaId, avisar]);

  useEffect(() => { recarregar(); }, [recarregar]);

  // Resultado do pedido de leitura feito ao agente
  useEffect(() => {
    if (lendo === null) return;
    const canal = supabase.channel("lista-" + lendo)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "comandos", filter: `id=eq.${lendo}` }, (p) => {
        const c = p.new as Comando;
        if (c.status === "executado") { avisar("Lista atualizada: " + (c.resposta ?? "")); recarregar(); }
        if (c.status === "erro") avisar("Não foi possível ler o aparelho: " + (c.resposta ?? ""), "erro");
        if (c.status !== "pendente") setLendo(null);
      })
      .subscribe();
    const limite = setTimeout(() => {
      setLendo(null);
      avisar("O agente não respondeu. Verifique se ele está rodando no computador do local.", "erro");
    }, 60_000);
    return () => { supabase.removeChannel(canal); clearTimeout(limite); };
  }, [lendo, avisar, recarregar]);

  async function atualizarAgora() {
    const { data: c, error } = await supabase.from("comandos")
      .insert({ dispositivo_id: portaId, tipo: "listar_usuarios", criado_por: sessao?.user.id, criado_por_nome: operador })
      .select().single();
    if (error) return avisar("Erro ao pedir a leitura: " + error.message, "erro");
    setLendo(c.id);
  }

  const hoje = new Date();
  const visiveis = usuarios.filter((u) => {
    if (origem === "sistema" && !u.do_sistema) return false;
    if (origem === "aparelho" && u.do_sistema) return false;
    if (origem === "vencidos") { const v = data(u.valido_ate); if (!v || v >= hoje) return false; }
    const b = busca.trim().toLowerCase();
    return !b || `${u.user_id} ${u.nome ?? ""}`.toLowerCase().includes(b);
  });
  const lidaEm = porta?.lista_usuarios_em ? new Date(porta.lista_usuarios_em) : null;
  const filtrado = !!(busca.trim() || origem);
  const nomeFiltro = { sistema: "só cadastrados pelo painel", aparelho: "só cadastrados no aparelho", vencidos: "só com validade vencida" }[origem];

  return (
    <>
      {/* Cabeçalho que só aparece na impressão */}
      <header className="impressao-cabecalho">
        <img src="/logo-grupo-mc-impressao.png" alt="Grupo MC Empreendimentos e Participações" />
        <div>
          <h1>Lista de usuários do aparelho</h1>
          <p><b>{porta?.nome}</b>{local ? ` (${local.nome})` : ""}{porta?.ip ? `, IP ${porta.ip}` : ""}</p>
          <p>
            {visiveis.length} {visiveis.length === 1 ? "usuário" : "usuários"}
            {filtrado && ` (filtro: ${[nomeFiltro, busca.trim() && `"${busca.trim()}"`].filter(Boolean).join(", ")})`}.
            {lidaEm && ` Lista lida do aparelho em ${fmtDataHora(lidaEm)}.`}
          </p>
          <p>Impresso em {fmtDataHora(new Date())}{operador ? ` por ${operador}` : ""}.</p>
        </div>
      </header>

      <div className="topo nao-imprimir">
        <div>
          <h1>Usuários do aparelho</h1>
          <p className="data-hoje">Quem está gravado na memória de cada leitor, inclusive os cadastros feitos na tela dele</p>
        </div>
        <div className="acoes">
          <button className="btn" onClick={atualizarAgora} disabled={!porta || lendo !== null}>
            {lendo !== null ? "Lendo o aparelho…" : "Atualizar agora"}
          </button>
          <button className="btn btn-primario" onClick={() => window.print()} disabled={!visiveis.length}>Imprimir lista</button>
        </div>
      </div>

      {carregandoPortas ? <Carregando /> : !dispositivos.length ? (
        <section className="folha"><Vazio>Cadastre uma porta na tela Portas para ver os usuários do aparelho dela.</Vazio></section>
      ) : (
        <>
          <div className="filtros nao-imprimir">
            <label>Aparelho
              <select value={portaId} onChange={(e) => setParams({ porta: e.target.value })}>
                {dispositivos.map((d) => {
                  const l = locais.find((x) => x.id === d.local_id);
                  return <option key={d.id} value={d.id}>{d.nome}{l && locais.length > 1 ? ` (${l.nome})` : ""}</option>;
                })}
              </select>
            </label>
            <label>Mostrar
              <select value={origem} onChange={(e) => setOrigem(e.target.value)}>
                <option value="">Todos os usuários</option>
                <option value="sistema">Cadastrados pelo painel</option>
                <option value="aparelho">Cadastrados no aparelho</option>
                <option value="vencidos">Com validade vencida</option>
              </select>
            </label>
            <label className="cresce">Buscar
              <input placeholder="Nome ou ID" value={busca} onChange={(e) => setBusca(e.target.value)} />
            </label>
          </div>

          <section className="folha lista-aparelho">
            <p className="sutil nao-imprimir lista-info">
              {lidaEm
                ? <>Lista lida do aparelho {tempoDesde(lidaEm.toISOString())} ({fmtDataHora(lidaEm)}). O agente relê a cada 30 minutos.</>
                : <>Esta lista ainda não foi lida. Clique em <b>Atualizar agora</b> com o agente rodando.</>}
              {porta && !estaOnline(porta) && " O aparelho não está respondendo agora."}
              {" "}{visiveis.length} de {usuarios.length} {usuarios.length === 1 ? "usuário" : "usuários"}.
            </p>
            {carregando ? <Carregando /> : !usuarios.length ? (
              <Vazio>Nenhum usuário nesta lista ainda.</Vazio>
            ) : !visiveis.length ? (
              <Vazio>Ninguém com esse filtro.</Vazio>
            ) : (
              <div className="tabela-envolve">
                <table className="livro">
                  <thead>
                    <tr><th className="col-n">Nº</th><th>ID</th><th>Nome</th><th>Perfil</th><th>Validade</th><th>Origem</th></tr>
                  </thead>
                  <tbody>
                    {visiveis.map((u, i) => {
                      const ate = data(u.valido_ate);
                      const vencido = !!ate && ate < hoje;
                      return (
                        <tr key={u.user_id} className={vencido ? "negado" : undefined}>
                          <td className="num sutil">{i + 1}</td>
                          <td className="num">{u.user_id}</td>
                          <td><b>{u.nome || <span className="sutil">Sem nome</span>}</b></td>
                          <td>{u.autoridade === 1 ? "Administrador" : u.tipo === 2 ? "Visitante" : u.tipo === 1 ? "Bloqueado" : "Usuário"}
                            {u.situacao === 1 && <span className="motivo">Congelado</span>}</td>
                          <td className={vencido ? "cor-erro" : undefined}>
                            {!ate || ate >= SEM_LIMITE ? "Sem limite" : vencido ? `Venceu em ${fmtData(ate)}` : `Até ${fmtData(ate)}`}
                          </td>
                          <td>{u.do_sistema ? "Painel" : <span className="sutil">Cadastrado no aparelho</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <footer className="impressao-rodape">
            Grupo MC Empreendimentos e Participações. Controle de acesso.
          </footer>
        </>
      )}
    </>
  );
}
