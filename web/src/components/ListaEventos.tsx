import type { Dispositivo, Evento, Local } from "../lib/tipos";
import { nomePorta } from "../lib/dados";
import { dataHora, hora, nomeErro, nomeMetodo } from "../lib/util";
import { Vazio } from "./Ui";

/** Registro no estilo do livro da portaria: uma linha pautada por passagem. */
export function ListaEventos({ eventos, dispositivos, locais, novos, vazio, soHora }: {
  eventos: Evento[]; dispositivos: Dispositivo[]; locais: Local[];
  novos?: Set<number>; vazio?: string; soHora?: boolean;
}) {
  if (!eventos.length) return <Vazio>{vazio ?? "Nenhuma passagem registrada."}</Vazio>;
  return (
    <div className="tabela-envolve">
      <table className="livro">
        <thead>
          <tr><th className="col-hora">{soHora ? "Hora" : "Data e hora"}</th><th>Pessoa</th><th>Porta</th><th>Como</th><th>Resultado</th></tr>
        </thead>
        <tbody>
          {eventos.map((e) => (
            <tr key={e.id} className={(e.liberado ? "" : "negado ") + (novos?.has(e.id) ? "linha-nova" : "")}>
              <td className="num">{soHora ? hora(e.ocorrido_em) : dataHora(e.ocorrido_em)}</td>
              <td>
                {e.nome_usuario
                  ? <span className="pessoa">{e.nome_usuario}</span>
                  : <span className="sutil">{e.codigo_usuario ? `ID ${e.codigo_usuario}` : "Rosto não cadastrado"}</span>}
                {e.codigo_usuario && e.nome_usuario && <span className="codigo-pessoa">{e.codigo_usuario}</span>}
              </td>
              <td>{nomePorta(dispositivos, locais, e.dispositivo_id)}</td>
              <td className="sutil">{nomeMetodo(e.metodo)}</td>
              <td>
                <span className={"carimbo " + (e.liberado ? "carimbo-ok" : "carimbo-erro")}>
                  {e.liberado ? "Liberado" : "Negado"}
                </span>
                {!e.liberado && nomeErro(e.codigo_erro) && <span className="motivo">{nomeErro(e.codigo_erro)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
