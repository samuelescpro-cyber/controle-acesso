import { NavLink, Outlet, useLocation } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSessao } from "./Sessao";

const MENU = [
  { para: "/", rotulo: "Painel", icone: "M3 12l9-8 9 8M5 10v10h14V10" },
  { para: "/funcionarios", rotulo: "Funcionários", icone: "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6M22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8" },
  { para: "/portas", rotulo: "Portas", icone: "M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18M15 12h.01" },
  { para: "/acessos", rotulo: "Acessos", icone: "M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0" },
];

export function Icone({ d, tamanho = 18 }: { d: string; tamanho?: number }) {
  return (
    <svg width={tamanho} height={tamanho} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
  );
}

export function Layout() {
  const { nome } = useSessao();
  const local = useLocation();
  return (
    <div className="app">
      <aside className="lateral">
        <div className="marca">
          <img src="/icone.svg" alt="" width={30} height={30} />
          <span>Controle de Acesso</span>
        </div>
        <nav>
          {MENU.map((m) => (
            <NavLink key={m.para} to={m.para} end={m.para === "/"}>
              <Icone d={m.icone} /> <span>{m.rotulo}</span>
            </NavLink>
          ))}
        </nav>
        <div className="usuario">
          <span title={nome}>{nome}</span>
          <button className="btn-link" onClick={() => supabase.auth.signOut()}>Sair</button>
        </div>
      </aside>
      <main className="conteudo" key={local.pathname}>
        <Outlet />
      </main>
    </div>
  );
}
