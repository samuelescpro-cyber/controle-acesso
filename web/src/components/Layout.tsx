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
      <header className="barra">
        <div className="barra-dentro">
          <span className="marca">
            <img src="/icone.svg" alt="" width={22} height={22} />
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
        </div>
      </header>
      <main className="conteudo">
        <Outlet />
      </main>
    </div>
  );
}
