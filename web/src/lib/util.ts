import type { Dispositivo } from "./tipos";

/** Considera online se o agente falou com o aparelho nos últimos 2 minutos. */
export function estaOnline(d: Dispositivo, agora = Date.now()): boolean {
  if (d.status !== "online" || !d.ultimo_contato) return false;
  return agora - new Date(d.ultimo_contato).getTime() < 120_000;
}

export function dataHora(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("pt-BR", {
    day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
}

export function hora(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR");
}

export function tempoDesde(iso: string | null): string {
  if (!iso) return "nunca";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "agora";
  if (s < 3600) return `há ${Math.floor(s / 60)} min`;
  if (s < 86400) return `há ${Math.floor(s / 3600)} h`;
  return `há ${Math.floor(s / 86400)} dias`;
}

/** Início do dia local em ISO, para filtros "hoje". */
export function inicioDoDia(data = new Date()): string {
  const d = new Date(data);
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

const METODOS: Record<number, string> = {
  0: "Senha", 1: "Cartão", 4: "Remoto", 5: "Botoeira", 6: "Digital",
  14: "QR Code", 15: "Face", 44: "Face (remoto)",
};
export const nomeMetodo = (m: number | null) =>
  m === null ? "—" : METODOS[m] ?? `Método ${m}`;

const ERROS: Record<number, string> = {
  16: "Sem autorização", 17: "Cadastro bloqueado no aparelho", 18: "Sem permissão nesta porta",
  19: "Modo de abertura incorreto", 20: "Cadastro vencido",
  21: "Antidupla passagem (não registrou a saída)", 22: "Senha de coação",
  23: "Porta travada (modo sempre fechada)", 24: "Intertravamento: outra porta aberta",
  26: "Aparelho em alarme", 32: "Fora do horário de acesso", 33: "Feriado: sem acesso",
  64: "Senha errada", 66: "Digital não confere", 96: "Liberação remota não respondida",
};
export const nomeErro = (c: number | null) =>
  c === null || c === 0 ? "" : ERROS[c] ?? `Código ${c}`;

/** Motivo do acesso negado: o texto que o agente gravou ou, nos antigos, o código do aparelho. */
export function motivoNegado(e: { liberado: boolean; motivo?: string | null; codigo_erro: number | null; codigo_usuario?: string | null }): string {
  if (e.liberado) return "";
  if (e.motivo) return e.motivo;
  if (!e.codigo_usuario) return "Usuário não cadastrado";
  return nomeErro(e.codigo_erro) || "Negado pelo aparelho";
}

/** Reduz a foto para no máximo 800 px e devolve um JPEG. */
export async function prepararFoto(origem: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(origem);
  const escala = Math.min(1, 800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * escala);
  canvas.height = Math.round(bitmap.height * escala);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((ok, falha) =>
    canvas.toBlob((b) => (b ? ok(b) : falha(new Error("Falha ao processar a foto"))), "image/jpeg", 0.88),
  );
}

export function iniciais(nome: string): string {
  const partes = nome.trim().split(/\s+/);
  return ((partes[0]?.[0] ?? "") + (partes.length > 1 ? partes[partes.length - 1][0] : "")).toUpperCase();
}
