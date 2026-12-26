import { useState, type FormEvent } from "react";
import { supabase } from "../lib/supabase";

export function Login() {
  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);

  async function entrar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    setEnviando(true);
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha });
    setEnviando(false);
    if (error) setErro(error.message === "Invalid login credentials" ? "E-mail ou senha incorretos." : error.message);
  }

  return (
    <div className="tela-cheia login-fundo">
      <div>
      <img className="login-logo" src="/logo-grupo-mc.png?v=2" alt="Grupo MC Empreendimentos e Participações" />
      <form className="login-cartao" onSubmit={entrar}>
        
        <h1>Controle de acesso</h1>
        <p className="sutil">Entre com seu usuário do painel</p>
        <label>E-mail
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="email" />
        </label>
        <label>Senha
          <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} required autoComplete="current-password" />
        </label>
        {erro && <p className="erro-texto">{erro}</p>}
        <button className="btn btn-primario btn-bloco" disabled={enviando}>
          {enviando ? "Entrando..." : "Entrar"}
        </button>
      </form>
      </div>
    </div>
  );
}
