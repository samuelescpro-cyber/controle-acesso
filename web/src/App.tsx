import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { configurado } from "./lib/supabase";
import { SessaoProvider, useSessao } from "./components/Sessao";
import { AvisosProvider, Carregando } from "./components/Ui";
import { Layout } from "./components/Layout";
import { Login } from "./pages/Login";
import { Painel } from "./pages/Painel";
import { Funcionarios } from "./pages/Funcionarios";
import { Portas } from "./pages/Portas";
import { Acessos } from "./pages/Acessos";
import { Departamentos } from "./pages/Departamentos";
import { Horarios } from "./pages/Horarios";
import { UsuariosAparelho } from "./pages/UsuariosAparelho";
import { Chamadas } from "./pages/Chamadas";

function Rotas() {
  const { sessao, carregando } = useSessao();
  if (carregando) return <div className="tela-cheia"><Carregando /></div>;
  if (!sessao) return <Login />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Painel />} />
        <Route path="funcionarios" element={<Funcionarios />} />
        <Route path="portas" element={<Portas />} />
        <Route path="chamadas" element={<Chamadas />} />
        <Route path="acessos" element={<Acessos />} />
        <Route path="departamentos" element={<Departamentos />} />
        <Route path="horarios" element={<Horarios />} />
        <Route path="usuarios-aparelho" element={<UsuariosAparelho />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  if (!configurado) {
    return (
      <div className="tela-cheia">
        <div className="login-cartao">
          <h1>Falta configurar</h1>
          <p>Crie o arquivo <code>.env</code> com <code>VITE_SUPABASE_URL</code> e{" "}
            <code>VITE_SUPABASE_ANON_KEY</code> (veja o <code>.env.example</code>). Na Vercel,
            cadastre essas duas variáveis em Settings → Environment Variables.</p>
        </div>
      </div>
    );
  }
  return (
    <BrowserRouter>
      <AvisosProvider>
        <SessaoProvider>
          <Rotas />
        </SessaoProvider>
      </AvisosProvider>
    </BrowserRouter>
  );
}
