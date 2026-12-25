import type { Horario } from "./tipos";

export const DIAS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DIAS_LONGOS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const min = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");

/** Mesma regra do agente: chegada (antecedência até início + tolerância) e volta do almoço. */
export function janelas(h: Pick<Horario, "entrada" | "antecedencia_min" | "tolerancia_min" | "almoco_inicio" | "almoco_fim">) {
  if (!h.entrada) return [];
  const e = min(h.entrada);
  const lista: [string, string][] = [[fmt(Math.max(0, e - (h.antecedencia_min || 0))), fmt(Math.min(23 * 60 + 59, e + (h.tolerancia_min || 0)))]];
  if (h.almoco_inicio && h.almoco_fim) lista.push([hhmm(h.almoco_inicio), hhmm(h.almoco_fim)]);
  return lista;
}

/** "segunda a sexta", "segunda, quarta e sexta"... */
export function textoDias(dias: number[]) {
  const d = [...dias].sort();
  if (!d.length) return "nenhum dia";
  if (d.length === 7) return "todos os dias";
  const seguidos = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  if (seguidos && d.length > 2) return `${DIAS_LONGOS[d[0]]} a ${DIAS_LONGOS[d[d.length - 1]]}`;
  const nomes = d.map((x) => DIAS_LONGOS[x]);
  return nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}` : nomes[0];
}

export function textoJanelas(h: Parameters<typeof janelas>[0]) {
  const j = janelas(h).map(([a, b]) => `das ${a} às ${b}`);
  return j.length > 1 ? `${j.slice(0, -1).join(", ")} e ${j[j.length - 1]}` : j[0] ?? "";
}
