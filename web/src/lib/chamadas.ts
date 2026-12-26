import { supabase } from "./supabase";
import type { Chamada, StatusChamada } from "./tipos";

export function nomeResultado(c: Chamada) {
  if (c.status === "atendida") return c.porta_aberta ? "Atendida, porta aberta" : "Atendida";
  return NOME_STATUS[c.status];
}

export const NOME_STATUS: Record<StatusChamada, string> = {
  tocando: "Tocando", aberta: "Porta aberta", recusada: "Recusada", perdida: "Não atendida", atendida: "Atendida",
};

/** Abre a porta de quem está chamando e encerra o toque no aparelho. */
export async function abrirPelaChamada(c: Chamada, usuario: string | undefined, nome: string) {
  const { data, error } = await supabase.from("chamadas")
    .update({ status: "aberta", atendida_por: usuario, atendida_por_nome: nome })
    .eq("id", c.id).eq("status", "tocando").select();
  if (error) throw error;
  if (!data?.length) throw new Error("Essa chamada já foi encerrada.");
  const r = await supabase.from("comandos").insert({
    dispositivo_id: c.dispositivo_id, tipo: "abrir_porta", criado_por: usuario, criado_por_nome: nome,
  });
  if (r.error) throw r.error;
}

export async function recusarChamada(c: Chamada, usuario: string | undefined, nome: string) {
  const { error } = await supabase.from("chamadas")
    .update({ status: "recusada", atendida_por: usuario, atendida_por_nome: nome })
    .eq("id", c.id).eq("status", "tocando");
  if (error) throw error;
}

/** Toque curto de interfone, gerado no navegador (sem arquivo de áudio). */
let audio: AudioContext | null = null;
export function tocarCampainha() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") audio.resume();
    const t = audio.currentTime;
    for (const [inicio, freq] of [[0, 880], [0.18, 660], [0.6, 880], [0.78, 660]] as const) {
      const osc = audio.createOscillator();
      const vol = audio.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      vol.gain.setValueAtTime(0, t + inicio);
      vol.gain.linearRampToValueAtTime(0.18, t + inicio + 0.02);
      vol.gain.exponentialRampToValueAtTime(0.001, t + inicio + 0.16);
      osc.connect(vol).connect(audio.destination);
      osc.start(t + inicio);
      osc.stop(t + inicio + 0.17);
    }
  } catch { /* navegador sem áudio: o aviso visual continua */ }
}

/* ---------- Notificação do Windows (aparece por cima de qualquer programa) ---------- */
const notificacoes = new Map<string, Notification>();

export const podeNotificar = () => typeof Notification !== "undefined";

export function notificarChamada(c: Chamada, porta: string) {
  if (!podeNotificar() || Notification.permission !== "granted") return;
  if (document.visibilityState === "visible" && document.hasFocus()) return; // já está vendo o aviso
  try {
    const n = new Notification(`Chamada na porta ${porta}`, {
      body: "Clique para ver quem é e atender.",
      icon: "/favicon-180.png?v=4",
      tag: c.id,
      requireInteraction: true,       // fica na tela até alguém clicar
    });
    n.onclick = () => { window.focus(); n.close(); };
    notificacoes.set(c.id, n);
  } catch { /* navegador sem suporte */ }
}

export function fecharNotificacao(id: string) {
  notificacoes.get(id)?.close();
  notificacoes.delete(id);
}

/** Teste: mostra uma notificação depois de alguns segundos (dá tempo de ir para outro programa). */
export async function testarNotificacao(segundos = 5): Promise<string> {
  if (!podeNotificar()) return "Este navegador não mostra notificações.";
  let permissao = Notification.permission;
  if (permissao === "default") permissao = await Notification.requestPermission();
  if (permissao !== "granted") return "As notificações estão bloqueadas para o painel no Chrome.";
  setTimeout(() => {
    const n = new Notification("Teste: chamada na porta", {
      body: "Se você está vendo isto, as chamadas vão aparecer por cima dos outros programas.",
      icon: "/favicon-180.png?v=4",
      requireInteraction: true,
    });
    n.onclick = () => { window.focus(); n.close(); };
  }, segundos * 1000);
  return `Agora clique em outro programa. A notificação aparece em ${segundos} segundos.`;
}
