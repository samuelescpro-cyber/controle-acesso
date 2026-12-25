import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { usePortas } from "../lib/dados";
import { useSessao } from "../components/Sessao";
import type { Comando, Dispositivo, Local } from "../lib/tipos";
import { estaOnline, tempoDesde } from "../lib/util";
import { Carregando, Modal, useAvisos, Vazio } from "../components/Ui";

type Edicao = { dispositivo?: Dispositivo; localId?: string } | null;

export function Portas() {
  const { locais, dispositivos, carregando, recarregar } = usePortas();
  const { sessao, nome } = useSessao();
  const avisar = useAvisos();
  const [edicao, setEdicao] = useState<Edicao>(null);
  const [novoLocal, setNovoLocal] = useState<string | null>(null);
  const [abrindo, setAbrindo] = useState<Dispositivo | null>(null);
  const [comandos, setComandos] = useState<Record<string, Comando>>({});

  // Acompanha o resultado dos comandos de abrir porta em tempo real
  useEffect(() => {
    const canal = supabase.channel("comandos-" + Math.random())
      .on("postgres_changes", { event: "*", schema: "public", table: "comandos" }, (p) => {
        const c = p.new as Comando;
        if (!c?.dispositivo_id) return;
        setComandos((m) => {
          const atual = m[c.dispositivo_id];
          if (atual && atual.id > c.id) return m;
          return { ...m, [c.dispositivo_id]: c };
        });
        if (p.eventType === "UPDATE" && c.status === "executado") avisar("Porta aberta.");
        if (p.eventType === "UPDATE" && c.status === "erro") avisar("Não foi possível abrir: " + (c.resposta ?? ""), "erro");
      })
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [avisar]);

  async function abrirPorta(d: Dispositivo) {
    setAbrindo(null);
    const { data, error } = await supabase.from("comandos")
      .insert({ dispositivo_id: d.id, tipo: "abrir_porta", criado_por: sessao?.user.id, criado_por_nome: nome })
      .select().single();
    if (error) return avisar("Erro ao enviar: " + error.message, "erro");
    setComandos((m) => ({ ...m, [d.id]: data as Comando }));
    // Se o agente não pegar o comando em 20 s, ele não executa mais (evita abrir a porta atrasado).
  }

  async function salvarLocal(e: FormEvent) {
    e.preventDefault();
    if (!novoLocal?.trim()) return;
    const { error } = await supabase.from("locais").insert({ nome: novoLocal.trim() });
    if (error) return avisar(error.code === "23505" ? "Já existe um local com esse nome." : error.message, "erro");
    setNovoLocal(null);
    avisar("Local criado.");
    recarregar();
  }

  async function excluirLocal(l: Local) {
    if (dispositivos.some((d) => d.local_id === l.id)) return avisar("Remova as portas deste local primeiro.", "erro");
    if (!confirm(`Excluir o local "${l.nome}"?`)) return;
    const { error } = await supabase.from("locais").delete().eq("id", l.id);
    if (error) return avisar(error.message, "erro");
    recarregar();
  }

  return (
    <>
      <div className="topo">
        <h1>Portas</h1>
        <div className="acoes">
          <button className="btn" onClick={() => setNovoLocal("")}>Novo local</button>
          <button className="btn btn-primario" onClick={() => setEdicao({})} disabled={!locais.length}
            title={locais.length ? "" : "Crie um local primeiro"}>Nova porta</button>
        </div>
      </div>

      {carregando ? <Carregando /> : !locais.length ? (
        <Vazio>Comece criando um <b>local</b> (por exemplo, "Matriz") e depois cadastre as portas dele.</Vazio>
      ) : locais.map((l) => {
        const doLocal = dispositivos.filter((d) => d.local_id === l.id);
        return (
          <section key={l.id} className="grupo">
            <div className="grupo-topo">
              <h2>{l.nome} <span className="sutil">({doLocal.length === 1 ? "1 porta" : `${doLocal.length} portas`})</span></h2>
              <div className="acoes">
                <button className="btn-link" onClick={() => setEdicao({ localId: l.id })}>+ Porta</button>
                <button className="btn-link perigo" onClick={() => excluirLocal(l)}>Excluir local</button>
              </div>
            </div>
            {!doLocal.length ? <Vazio>Nenhuma porta neste local.</Vazio> : (
              <div className="grade">
                {doLocal.map((d) => (
                  <CartaoPorta key={d.id} d={d} comando={comandos[d.id]}
                    aoAbrir={() => setAbrindo(d)} aoEditar={() => setEdicao({ dispositivo: d })} />
                ))}
              </div>
            )}
          </section>
        );
      })}

      {novoLocal !== null && (
        <Modal titulo="Novo local" aoFechar={() => setNovoLocal(null)}>
          <form onSubmit={salvarLocal} className="form">
            <label>Nome do local
              <input value={novoLocal} onChange={(e) => setNovoLocal(e.target.value)} placeholder="Ex.: Matriz, Filial Centro" autoFocus required />
            </label>
            <div className="acoes fim">
              <button type="button" className="btn" onClick={() => setNovoLocal(null)}>Cancelar</button>
              <button className="btn btn-primario">Criar</button>
            </div>
          </form>
        </Modal>
      )}

      {edicao && (
        <FormPorta edicao={edicao} locais={locais} aoFechar={() => setEdicao(null)}
          aoSalvar={() => { setEdicao(null); recarregar(); }} />
      )}

      {abrindo && (
        <Modal titulo="Abrir porta" aoFechar={() => setAbrindo(null)}>
          <p>Destravar <b>{abrindo.nome}</b> agora? A ação fica registrada no seu nome.</p>
          {!estaOnline(abrindo) && <p className="erro-texto">Esta porta não está respondendo agora. O comando pode não chegar até ela.</p>}
          <div className="acoes fim">
            <button className="btn" onClick={() => setAbrindo(null)}>Cancelar</button>
            <button className="btn btn-primario" onClick={() => abrirPorta(abrindo)}>Abrir porta</button>
          </div>
        </Modal>
      )}
    </>
  );
}

function CartaoPorta({ d, comando, aoAbrir, aoEditar }: {
  d: Dispositivo; comando?: Comando; aoAbrir: () => void; aoEditar: () => void;
}) {
  const avisar = useAvisos();
  const online = estaOnline(d);
  const aguardando = comando?.status === "pendente" && Date.now() - new Date(comando.criado_em).getTime() < 25_000;
  return (
    <div className={"porta" + (d.ativo ? "" : " inativa")}>
      <div className="porta-topo">
        <span className={"estado " + (!d.ativo ? "estado-pausa" : online ? "estado-on" : "estado-off")} aria-hidden />
        <h3>{d.nome}</h3>
        <button className="btn-link" onClick={aoEditar}>Editar</button>
      </div>
      <dl>
        <dt>Situação</dt><dd>{!d.ativo ? "Pausada" : online ? "Respondendo" : "Sem resposta"}</dd>
        <dt>IP</dt><dd>{d.ip || "—"}</dd>
        <dt>Último contato</dt><dd>{tempoDesde(d.ultimo_contato)}</dd>
        {d.firmware && <><dt>Firmware</dt><dd className="pequeno">{d.firmware}</dd></>}
        <dt>ID do agente</dt>
        <dd>
          <button className="codigo" title="Copiar" onClick={() => {
            navigator.clipboard.writeText(d.id).then(() => avisar("ID copiado."));
          }}>{d.id.slice(0, 8)}… copiar</button>
        </dd>
      </dl>
      <button className="btn btn-primario btn-bloco" onClick={aoAbrir} disabled={!d.ativo || aguardando}>
        {aguardando ? "Enviando..." : "Abrir porta"}
      </button>
    </div>
  );
}

function FormPorta({ edicao, locais, aoFechar, aoSalvar }: {
  edicao: NonNullable<Edicao>; locais: Local[]; aoFechar: () => void; aoSalvar: () => void;
}) {
  const avisar = useAvisos();
  const d = edicao.dispositivo;
  const [nome, setNome] = useState(d?.nome ?? "");
  const [localId, setLocalId] = useState(d?.local_id ?? edicao.localId ?? locais[0]?.id ?? "");
  const [ip, setIp] = useState(d?.ip ?? "");
  const [ativo, setAtivo] = useState(d?.ativo ?? true);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const dados = { nome: nome.trim(), local_id: localId, ip: ip.trim() || null, ativo };
    const { error } = d
      ? await supabase.from("dispositivos").update(dados).eq("id", d.id)
      : await supabase.from("dispositivos").insert(dados);
    if (error) return avisar(error.message, "erro");
    avisar(d ? "Porta atualizada." : "Porta criada. Copie o ID dela para o agente.");
    aoSalvar();
  }

  async function excluir() {
    if (!d || !confirm(`Excluir a porta "${d.nome}"? As permissões dela serão apagadas. O histórico de acessos é mantido.`)) return;
    const { error } = await supabase.from("dispositivos").delete().eq("id", d.id);
    if (error) return avisar(error.message, "erro");
    avisar("Porta excluída.");
    aoSalvar();
  }

  return (
    <Modal titulo={d ? "Editar porta" : "Nova porta"} aoFechar={aoFechar}>
      <form onSubmit={salvar} className="form">
        <label>Nome da porta
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Recepção, Estoque" required autoFocus />
        </label>
        <label>Local
          <select value={localId} onChange={(e) => setLocalId(e.target.value)} required>
            {locais.map((l) => <option key={l.id} value={l.id}>{l.nome}</option>)}
          </select>
        </label>
        <label><span>IP do aparelho <span className="sutil">(a senha fica só no agente)</span></span>
          <input value={ip} onChange={(e) => setIp(e.target.value)} placeholder="192.168.1.9" />
        </label>
        <label className="check">
          <input type="checkbox" checked={ativo} onChange={(e) => setAtivo(e.target.checked)} />
          Porta ativa (desmarque para pausar a sincronização)
        </label>
        <div className="acoes fim">
          {d && <button type="button" className="btn perigo" onClick={excluir}>Excluir</button>}
          <span className="cresce" />
          <button type="button" className="btn" onClick={aoFechar}>Cancelar</button>
          <button className="btn btn-primario">Salvar</button>
        </div>
      </form>
    </Modal>
  );
}
