import { useCallback, useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";
import { buscarTodos } from "../lib/dados";
import type { Horario, Pessoa } from "../lib/tipos";
import { DIAS, hhmm, janelas, textoDias, textoJanelas } from "../lib/horarios";
import { Carregando, Modal, useAvisos, Vazio } from "../components/Ui";

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

export function Horarios() {
  const avisar = useAvisos();
  const [horarios, setHorarios] = useState<Horario[]>([]);
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [editando, setEditando] = useState<Horario | "novo" | null>(null);

  const recarregar = useCallback(async () => {
    try {
      const [h, p] = await Promise.all([
        buscarTodos<Horario>("horarios"),
        buscarTodos<Pessoa>("pessoas", "id,ativo,horario_id"),
      ]);
      setHorarios(h.sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")));
      setPessoas(p.filter((x) => x.ativo));
    } catch (e) {
      avisar("Erro ao carregar: " + (e as Error).message, "erro");
    }
    setCarregando(false);
  }, [avisar]);

  useEffect(() => { recarregar(); }, [recarregar]);

  const qtd = (id: string | null) => pessoas.filter((p) => (p.horario_id ?? null) === id).length;

  return (
    <>
      <div className="topo">
        <div>
          <h1>Horários</h1>
          <p className="data-hoje">Em que momentos o rosto de cada pessoa abre a porta</p>
        </div>
        <button className="btn btn-primario" onClick={() => setEditando("novo")}>Novo horário</button>
      </div>

      <p className="resumo">
        O aparelho só libera a entrada nas <b>janelas de entrada</b>: chegada até o início do expediente
        e volta do almoço. Fora delas, o acesso é negado. A saída continua livre pelo botão.
      </p>

      <section className="folha">
        {carregando ? <Carregando /> : (
          <div className="tabela-envolve">
            <table className="livro clicavel">
              <thead>
                <tr><th>Horário</th><th>Dias</th><th>Expediente</th><th>Almoço</th><th>O rosto abre a porta</th><th>Pessoas</th></tr>
              </thead>
              <tbody>
                {horarios.map((h) => (
                  <tr key={h.id} onClick={() => setEditando(h)}>
                    <td><b>{h.nome}</b></td>
                    <td>{h.dias.length === 5 && [1, 2, 3, 4, 5].every((d) => h.dias.includes(d)) ? "Seg a sex" : [...h.dias].sort().map((d) => DIAS[d]).join(", ")}</td>
                    <td className="num">{hhmm(h.entrada)}{h.saida ? ` às ${hhmm(h.saida)}` : ""}</td>
                    <td className="num">{h.almoco_inicio && h.almoco_fim ? `${hhmm(h.almoco_inicio)} às ${hhmm(h.almoco_fim)}` : <span className="sutil">Sem almoço</span>}</td>
                    <td className="num">{janelas(h).map(([a, b]) => `${a} às ${b}`).join(" e ")}</td>
                    <td className="num">{qtd(h.id)}</td>
                  </tr>
                ))}
                <tr className="linha-fixa">
                  <td><span className="acesso-total">Acesso total</span></td>
                  <td>Todos os dias</td>
                  <td colSpan={3} className="sutil">Sem restrição de horário. Para gerência, diretoria e motoristas.</td>
                  <td className="num">{qtd(null)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {!carregando && !horarios.length && (
          <Vazio>Crie o primeiro horário, por exemplo "Administrativo: 07:30 às 17:00, almoço das 11:30 às 13:00".
            Depois escolha o horário de cada pessoa no cadastro de funcionários.</Vazio>
        )}
      </section>

      {editando && (
        <FormHorario horario={editando === "novo" ? null : editando} pessoasNele={editando === "novo" ? 0 : qtd(editando.id)}
          aoFechar={() => setEditando(null)} aoSalvar={() => { setEditando(null); recarregar(); }} />
      )}
    </>
  );
}

function FormHorario({ horario, pessoasNele, aoFechar, aoSalvar }: {
  horario: Horario | null; pessoasNele: number; aoFechar: () => void; aoSalvar: () => void;
}) {
  const avisar = useAvisos();
  const [nome, setNome] = useState(horario?.nome ?? "");
  const [dias, setDias] = useState<number[]>(horario?.dias ?? [1, 2, 3, 4, 5]);
  const [entrada, setEntrada] = useState(hhmm(horario?.entrada ?? "07:30"));
  const [saida, setSaida] = useState(hhmm(horario?.saida ?? "17:00"));
  const [temAlmoco, setTemAlmoco] = useState(horario ? !!horario.almoco_inicio : true);
  const [almocoIni, setAlmocoIni] = useState(hhmm(horario?.almoco_inicio ?? "11:30"));
  const [almocoFim, setAlmocoFim] = useState(hhmm(horario?.almoco_fim ?? "13:00"));
  const [antecedencia, setAntecedencia] = useState(horario?.antecedencia_min ?? 60);
  const [tolerancia, setTolerancia] = useState(horario?.tolerancia_min ?? 0);
  const [salvando, setSalvando] = useState(false);

  const previa = {
    entrada, antecedencia_min: antecedencia, tolerancia_min: tolerancia,
    almoco_inicio: temAlmoco ? almocoIni : null, almoco_fim: temAlmoco ? almocoFim : null,
  };
  const alterna = (d: number) => setDias((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!dias.length) return avisar("Escolha pelo menos um dia da semana.", "erro");
    if (temAlmoco && almocoIni >= almocoFim) return avisar("A volta do almoço precisa ser depois da saída para o almoço.", "erro");
    setSalvando(true);
    const dados = {
      nome: nome.trim(), dias: [...dias].sort(), entrada, saida: saida || null,
      antecedencia_min: antecedencia, tolerancia_min: tolerancia,
      almoco_inicio: temAlmoco ? almocoIni : null, almoco_fim: temAlmoco ? almocoFim : null,
    };
    const { error } = horario
      ? await supabase.from("horarios").update(dados).eq("id", horario.id)
      : await supabase.from("horarios").insert(dados);
    setSalvando(false);
    if (error) return avisar(error.code === "23505" ? "Já existe um horário com esse nome." : error.message, "erro");
    avisar(horario ? "Horário salvo. Os aparelhos são atualizados em até 30 segundos." : "Horário criado.");
    aoSalvar();
  }

  async function excluir() {
    if (!horario) return;
    const aviso = pessoasNele
      ? `Excluir "${horario.nome}"? ${plural(pessoasNele, "pessoa passa", "pessoas passam")} para ACESSO TOTAL, sem restrição de horário.`
      : `Excluir "${horario.nome}"?`;
    if (!confirm(aviso)) return;
    const { error } = await supabase.from("horarios").delete().eq("id", horario.id);
    if (error) return avisar(error.message, "erro");
    avisar("Horário excluído.");
    aoSalvar();
  }

  return (
    <Modal titulo={horario ? `Horário ${horario.nome}` : "Novo horário"} aoFechar={aoFechar} largo>
      <form className="form" onSubmit={salvar}>
        <label>Nome
          <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Administrativo, Produção 1º turno" required autoFocus maxLength={60} />
        </label>

        <fieldset className="dias-escolha">
          <legend>Dias da semana</legend>
          {DIAS.map((d, i) => (
            <label key={d} className={"dia" + (dias.includes(i) ? " marcado" : "")}>
              <input type="checkbox" checked={dias.includes(i)} onChange={() => alterna(i)} />{d}
            </label>
          ))}
        </fieldset>

        <div className="campos campos-4">
          <label>Início do expediente<input type="time" value={entrada} onChange={(e) => setEntrada(e.target.value)} required /></label>
          <label>Fim do expediente<input type="time" value={saida} onChange={(e) => setSaida(e.target.value)} /></label>
          <label><span>Pode chegar antes <span className="sutil">(min)</span></span>
            <input type="number" min={0} max={240} step={5} value={antecedencia} onChange={(e) => setAntecedencia(Number(e.target.value))} />
          </label>
          <label><span>Tolerância de atraso <span className="sutil">(min)</span></span>
            <input type="number" min={0} max={60} value={tolerancia} onChange={(e) => setTolerancia(Number(e.target.value))} />
          </label>
        </div>

        <label className="check">
          <input type="checkbox" checked={temAlmoco} onChange={(e) => setTemAlmoco(e.target.checked)} />
          Tem horário de almoço (libera a volta)
        </label>
        {temAlmoco && (
          <div className="campos campos-4">
            <label>Saída para o almoço<input type="time" value={almocoIni} onChange={(e) => setAlmocoIni(e.target.value)} required /></label>
            <label>Volta do almoço até<input type="time" value={almocoFim} onChange={(e) => setAlmocoFim(e.target.value)} required /></label>
          </div>
        )}

        <div className="previa-horario">
          <b>Como vai funcionar:</b> o rosto abre a porta de {textoDias(dias)} {textoJanelas(previa)}.
          {tolerancia === 0 && entrada && <> Quem chegar às {janelas(previa)[0]?.[1].replace(/(\d\d):(\d\d)/, (_, h, m) => {
            const t = Number(h) * 60 + Number(m) + 1; return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
          })} não entra.</>}
          {" "}Nos outros dias e horários, a entrada é negada. A saída continua livre pelo botão.
        </div>

        <div className="acoes fim">
          {horario && <button type="button" className="btn perigo" onClick={excluir}>Excluir</button>}
          <span className="cresce" />
          <button type="button" className="btn" onClick={aoFechar}>Cancelar</button>
          <button className="btn btn-primario" disabled={salvando}>{horario ? "Salvar horário" : "Criar horário"}</button>
        </div>
      </form>
    </Modal>
  );
}
