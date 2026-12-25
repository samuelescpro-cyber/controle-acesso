import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";

interface Contexto {
  sessao: Session | null;
  carregando: boolean;
  nome: string;
}

const Ctx = createContext<Contexto>({ sessao: null, carregando: true, nome: "" });

export function SessaoProvider({ children }: { children: ReactNode }) {
  const [sessao, setSessao] = useState<Session | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [nome, setNome] = useState("");

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSessao(data.session);
      setCarregando(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSessao(s));
    return () => data.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!sessao) return setNome("");
    supabase.from("perfis").select("nome").eq("id", sessao.user.id).maybeSingle()
      .then(({ data }) => setNome(data?.nome || sessao.user.email || ""));
  }, [sessao]);

  return <Ctx.Provider value={{ sessao, carregando, nome }}>{children}</Ctx.Provider>;
}

export const useSessao = () => useContext(Ctx);
