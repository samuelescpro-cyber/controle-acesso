# Controle de Acesso Facial — Intelbras SS 3530

O sistema tem três partes:

| Pasta | O que é | Onde roda |
|---|---|---|
| `supabase/schema.sql` | Banco de dados | Supabase (nuvem) |
| `web/` | Painel em React + TypeScript | Vercel (nuvem) ou no seu PC |
| `agente/` | Programa que conversa com os aparelhos | Um PC em cada local, na rede dos aparelhos |

```
Aparelhos SS 3530  <->  Agente (PC do local)  <->  Supabase  <->  Painel (navegador)
```

---

## Passo 1 — Banco de dados (Supabase)

1. Crie um projeto em https://supabase.com.
2. Abra **SQL Editor → New query**, cole todo o conteúdo de `supabase/schema.sql` e clique em **Run**.
3. Em **Authentication → Sign In / Providers**, **desligue** a opção *Allow new users to sign up*.
   Assim ninguém consegue criar conta sozinho.
4. Em **Authentication → Users → Add user**, crie o seu usuário (e-mail e senha), marcando
   *Auto Confirm User*. Cada pessoa que for operar o painel precisa de um usuário criado aqui.
5. Em **Project Settings → API**, anote:
   - **Project URL**
   - chave **anon public** (vai no painel)
   - chave **service_role** (vai **só** no agente; nunca coloque no painel nem no GitHub)

## Passo 2 — Painel

No seu computador (precisa do Node.js 18 ou mais novo):

```
cd web
copy .env.example .env      (no Windows)  |  cp .env.example .env  (Mac/Linux)
```

Abra o `.env` e cole a **Project URL** e a chave **anon public**. Depois:

```
npm install
npm run dev
```

Abra o endereço que aparecer (ex.: http://localhost:5173) e entre com o usuário do Passo 1.

**Publicar na Vercel:** suba a pasta para o GitHub, importe o repositório na Vercel com
*Root Directory* = `web` e cadastre as variáveis `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`
em *Settings → Environment Variables*.

### Primeiros cadastros no painel
1. **Portas → Novo local** (ex.: "Matriz", "Filial").
2. **Nova porta** para cada aparelho (nome, local e IP). Clique no **ID** do cartão da porta para copiá-lo.
3. **Funcionários → Novo funcionário**: foto (câmera ou arquivo), dados e portas permitidas.

## Passo 3 — Agente (em cada local)

Num computador que fique ligado, na mesma rede dos aparelhos daquele local
(precisa do Python 3.10 ou mais novo, com "Add Python to PATH" marcado na instalação):

1. Copie a pasta `agente` para o computador (ex.: `C:\agente`).
2. Dê dois cliques em **`instalar.bat`**.
3. Abra o **`config.json`** no Bloco de Notas e preencha:
   - `supabase_url`: a Project URL
   - `supabase_service_key`: a chave **service_role**
   - em `aparelhos`, um bloco por aparelho **deste local**: o `dispositivo_id` (o ID copiado da tela Portas),
     o `ip` e a `senha` de administrador do aparelho.
4. Dê dois cliques em **`testar.bat`**. Todas as linhas devem começar com `[OK]`.
5. Dê dois cliques em **`iniciar_agente.bat`**. Deixe a janela aberta: o agente está rodando.

Exemplo com dois aparelhos no mesmo local:

```json
"aparelhos": [
  { "dispositivo_id": "3f2a...", "ip": "192.168.1.9",  "usuario": "admin", "senha": "..." },
  { "dispositivo_id": "8c71...", "ip": "192.168.1.10", "usuario": "admin", "senha": "..." }
]
```

### Ligar o agente sozinho quando o PC iniciar
1. Feche a janela do `iniciar_agente.bat`, se estiver aberta.
2. Dê dois cliques em **`instalar_inicio_automatico.bat`** e aceite a permissão de administrador.
3. Pronto: o agente passa a rodar em segundo plano, liga junto com o Windows (mesmo sem ninguém
   fazer login) e se reinicia sozinho se parar. Para acompanhar, abra o **`ver_log.bat`**.

Para desfazer, use o `remover_inicio_automatico.bat`.

**No computador do agente**, entre na BIOS e ative **"Restore on AC Power Loss"** (ou "AC Back",
"Power On after Power Fail"). Assim ele liga sozinho quando a energia volta.

## Quedas de energia e servidor desligado

- **Os faciais decidem sozinhos.** Todo funcionário cadastrado no painel fica gravado na memória do
  aparelho, com foto, portas e horário. Com o computador do agente desligado ou sem internet, quem tem
  permissão continua entrando normalmente.
- **Nenhum acesso se perde.** O aparelho guarda o registro de cada passagem. Quando o agente volta,
  ele busca no aparelho tudo o que aconteceu enquanto estava fora e envia ao painel, sem duplicar.
  Ele também confere isso a cada 5 minutos, o que cobre quedas de internet.
- **Relógio:** quando o aparelho volta de uma queda, o agente confere a hora dele e acerta se estiver errada.
- **Rostos:** se um aparelho perder cadastros ao religar, o agente regrava sozinho.
- **Sem energia nenhuma**, nada funciona: nem o facial nem a fechadura. Para as portas continuarem
  operando durante a queda, ligue facial, fechadura, fonte e switch num **nobreak**.

---

## Como funciona no dia a dia

- **Cadastrou, mudou a foto ou marcou uma porta:** em até 30 segundos o agente grava no aparelho.
  A coluna **Aparelhos** em Funcionários mostra "Enviando", "3/3 portas" ou o erro.
- **Desmarcou uma porta, desativou, venceu a validade ou excluiu:** o agente apaga o rosto do aparelho.
- **Acessos:** aparecem ao vivo no Painel e em Acessos, e podem ser exportados para planilha.
- **Abrir porta:** botão na tela Portas. O comando só vale por 20 segundos, para a porta nunca abrir atrasada.
- **Sem internet:** os aparelhos continuam liberando quem já está cadastrado neles.

### Segurança
- O agente só remove dos aparelhos as pessoas que **ele mesmo** cadastrou. Quem já estava no aparelho
  antes (como os IDs que começam com letra) não é tocado.
- As fotos ficam em uma área **privada** do Supabase; só operadores logados conseguem vê-las.
- Fotos de rosto são dados sensíveis (LGPD): tenha o termo de ciência dos funcionários e exclua
  o cadastro de quem sair da empresa.
- O `config.json` tem a chave service_role e as senhas dos aparelhos: deixe-o só no PC do agente.

### Problemas comuns
| Sintoma | O que fazer |
|---|---|
| Porta aparece **Offline** | Veja se o `iniciar_agente.bat` está rodando e se o IP no `config.json` está certo. |
| Funcionário com **Erro** | Passe o mouse sobre o erro. Foto ruim: tire outra de frente e com boa luz. |
| "ID já existe no aparelho" | Já existe outra pessoa com esse ID no aparelho. Apague-a pelo aparelho. |
| Acessos não aparecem | Confira o `agente.log` na pasta do agente. |

### Recomendado
Atualize o firmware dos 6 aparelhos para a mesma versão mais recente (site da Intelbras).
A versão de 2022 tem uma falha conhecida no rastreamento de rosto, corrigida em novembro de 2022.
