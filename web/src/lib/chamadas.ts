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
export const podeNotificar = () => typeof Notification !== "undefined";
let registro: ServiceWorkerRegistration | null = null;

/** Registra o service worker que faz os botões da notificação funcionarem. */
export async function prepararNotificacoes() {
  if (!("serviceWorker" in navigator)) return;
  try {
    registro = await navigator.serviceWorker.register("/sw.js");
    registro.update();
  } catch { /* sem service worker: a notificação simples continua funcionando */ }
}

const mostradas = new Set<string>();

/** Notificação com a foto de quem está na porta e os botões Atender e Abrir porta. */
export async function notificarChamada(c: Chamada, porta: string, fotoUrl?: string | null) {
  if (!podeNotificar() || Notification.permission !== "granted") return;
  if (!fotoUrl && document.visibilityState === "visible" && document.hasFocus()) return; // já está vendo o aviso
  if (fotoUrl && !mostradas.has(c.id)) return;          // só completa com a foto a que já apareceu
  const titulo = `Chamada na porta ${porta}`;
  const opcoes: NotificationOptions & { image?: string; actions?: { action: string; title: string }[]; renotify?: boolean } = {
    body: "Alguém está chamando no facial.",
    icon: "/favicon-180.png?v=4",
    tag: c.id,
    requireInteraction: true,      // fica na tela até alguém clicar
    renotify: false,
    data: { id: c.id },
  };
  if (fotoUrl) opcoes.image = fotoUrl;
  try {
    if (registro) {
      opcoes.actions = [{ action: "atender", title: "Atender" }, { action: "abrir", title: "Abrir porta" }];
      await registro.showNotification(titulo, opcoes);
    } else {
      const n = new Notification(titulo, opcoes);
      n.onclick = () => { window.focus(); n.close(); };
    }
    mostradas.add(c.id);
  } catch { /* navegador sem suporte */ }
}

export async function fecharNotificacao(id: string) {
  mostradas.delete(id);
  try {
    const lista = registro ? await registro.getNotifications({ tag: id }) : [];
    lista.forEach((n) => n.close());
  } catch { /* nada a fechar */ }
}

/** Teste: mostra uma notificação depois de alguns segundos (dá tempo de ir para outro programa). */
export async function testarNotificacao(segundos = 5): Promise<string> {
  if (!podeNotificar()) return "Este navegador não mostra notificações.";
  let permissao = Notification.permission;
  if (permissao === "default") permissao = await Notification.requestPermission();
  if (permissao !== "granted") return "As notificações estão bloqueadas para o painel no Chrome.";
  setTimeout(() => {
    const opcoes = {
      body: "Assim vai aparecer quando alguém chamar no facial.",
      icon: "/favicon-180.png?v=4",
      image: "/logo-grupo-mc-impressao.png",
      tag: "teste",
      requireInteraction: true,
      data: { id: "teste" },
      actions: [{ action: "atender", title: "Atender" }, { action: "abrir", title: "Abrir porta" }],
    };
    if (registro) registro.showNotification("Teste: chamada na porta", opcoes);
    else new Notification("Teste: chamada na porta", opcoes).onclick = () => window.focus();
  }, segundos * 1000);
  return `Agora clique em outro programa. A notificação aparece em ${segundos} segundos.`;
}
