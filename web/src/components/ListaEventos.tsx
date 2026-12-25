import type { Dispositivo, Evento, Local } from "../lib/tipos";
import { nomePorta } from "../lib/dados";
import { dataHora, nomeErro, nomeMetodo } from "../lib/util";
import { Vazio } from "./Ui";

export function ListaEventos({ eventos, dispositivos, locais, novos, vazio }: {
  eventos: Evento[]; dispositivos: Dispositivo[]; locais: Local[];
  novos?: Set<number>; vazio?: string;
}) {
  if (!eventos.length) return <Vazio>{vazio ?? "Nenhum acesso por aqui ainda."}</Vazio>;
  return (
    <div className="tabela-envolve">
      <table className="tabela">
        <thead>
          <tr><th>Quando</th><th>Pessoa</th><th>Porta</th><th>Método</th><th>Resultado</th></tr>
        </thead>
        <tbody>
          {eventos.map((e) => (
            <tr key={e.id} className={novos?.has(e.id) ? "linha-nova" : undefined}>
              <td className="num">{dataHora(e.ocorrido_em)}</td>
              <td>
                {e.nome_usuario || (e.codigo_usuario ? `ID ${e.codigo_usuario}` : <span className="sutil">Desconhecido</span>)}
                {e.codigo_usuario && e.nome_usuario && <span className="sutil"> · {e.codigo_usuario}</span>}
              </td>
              <td>{nomePorta(dispositivos, locais, e.dispositivo_id)}</td>
              <td>{nomeMetodo(e.metodo)}</td>
              <td>
                <span className={"selo " + (e.liberado ? "selo-ok" : "selo-erro")}>
                  {e.liberado ? "Liberado" : "Negado"}
                </span>
                {!e.liberado && nomeErro(e.codigo_erro) && <span className="sutil"> {nomeErro(e.codigo_erro)}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
