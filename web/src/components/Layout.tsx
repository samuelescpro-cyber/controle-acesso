import { NavLink, Outlet } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useSessao } from "./Sessao";

const MENU = [
  { para: "/", rotulo: "Hoje" },
  { para: "/acessos", rotulo: "Livro de acessos" },
  { para: "/funcionarios", rotulo: "Funcionários" },
  { para: "/departamentos", rotulo: "Departamentos" },
  { para: "/portas", rotulo: "Portas" },
];

export function Layout() {
  const { nome } = useSessao();
  return (
    <div className="app">
      <aside className="lateral">
        <span className="marca">
          <img src="/icone.svg" alt="" width={24} height={24} />
          Controle de acesso
        </span>
        <nav aria-label="Seções">
          {MENU.map((m) => (
            <NavLink key={m.para} to={m.para} end={m.para === "/"}>{m.rotulo}</NavLink>
          ))}
        </nav>
        <div className="usuario">
          <span title={nome}>{nome}</span>
          <button className="btn-link" onClick={() => supabase.auth.signOut()}>Sair</button>
        </div>
      </aside>
      <main className="conteudo">
        <Outlet />
      </main>
    </div>
  );
}
