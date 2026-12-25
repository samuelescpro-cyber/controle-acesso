import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { Dispositivo, Evento, Local } from "./tipos";

/** O Supabase devolve no máximo 1.000 linhas por vez; isto busca tudo em partes. */
export async function buscarTodos<T>(tabela: string, colunas = "*"): Promise<T[]> {
  const tudo: T[] = [];
  for (let de = 0; ; de += 1000) {
    const { data, error } = await supabase.from(tabela).select(colunas).range(de, de + 999);
    if (error) throw error;
    tudo.push(...((data ?? []) as T[]));
    if (!data || data.length < 1000) return tudo;
  }
}

/** Locais e aparelhos, atualizados em tempo real quando o agente muda o status. */
export function usePortas() {
  const [locais, setLocais] = useState<Local[]>([]);
  const [dispositivos, setDispositivos] = useState<Dispositivo[]>([]);
  const [carregando, setCarregando] = useState(true);
  const [, setRelogio] = useState(0);

  const recarregar = useCallback(async () => {
    const [l, d] = await Promise.all([
      supabase.from("locais").select("*").order("nome"),
      supabase.from("dispositivos").select("*").order("nome"),
    ]);
    setLocais(l.data ?? []);
    setDispositivos(d.data ?? []);
    setCarregando(false);
  }, []);

  useEffect(() => {
    recarregar();
    const canal = supabase.channel("dispositivos-" + Math.random())
      .on("postgres_changes", { event: "*", schema: "public", table: "dispositivos" }, (p) => {
        if (p.eventType === "DELETE") {
          setDispositivos((ds) => ds.filter((d) => d.id !== (p.old as Dispositivo).id));
        } else {
          const novo = p.new as Dispositivo;
          setDispositivos((ds) => {
            const i = ds.findIndex((d) => d.id === novo.id);
            return i < 0 ? [...ds, novo] : ds.map((d) => (d.id === novo.id ? novo : d));
          });
        }
      })
      .subscribe();
    // redesenha a cada 30 s para o status "offline" aparecer mesmo sem novidades
    const t = setInterval(() => setRelogio((n) => n + 1), 30_000);
    return () => { supabase.removeChannel(canal); clearInterval(t); };
  }, [recarregar]);

  return { locais, dispositivos, carregando, recarregar };
}

/** Chama a função a cada evento de acesso novo. */
export function useNovosEventos(aoChegar: (e: Evento) => void) {
  useEffect(() => {
    const canal = supabase.channel("eventos-" + Math.random())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "eventos" },
        (p) => aoChegar(p.new as Evento))
      .subscribe();
    return () => { supabase.removeChannel(canal); };
  }, [aoChegar]);
}

export function nomePorta(dispositivos: Dispositivo[], locais: Local[], id: string | null): string {
  const d = dispositivos.find((x) => x.id === id);
  if (!d) return "Porta removida";
  const l = locais.find((x) => x.id === d.local_id);
  return l && locais.length > 1 ? `${d.nome} (${l.nome})` : d.nome;
}
