-- =====================================================================
-- Controle de Acesso Facial (Intelbras SS 3530) - banco de dados
-- Cole tudo no Supabase: SQL Editor > New query > Run.
-- Pode rodar de novo sem problema (usa "if not exists").
-- =====================================================================

-- ---------- Operadores do painel ----------
create table if not exists public.perfis (
  id uuid primary key references auth.users (id) on delete cascade,
  nome text not null default '',
  email text,
  criado_em timestamptz not null default now()
);

-- Todo usuário criado em Authentication > Users vira operador do painel.
create or replace function public.criar_perfil()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.perfis (id, nome, email)
  values (new.id, coalesce(new.raw_user_meta_data->>'nome', split_part(new.email, '@', 1)), new.email)
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists ao_criar_usuario on auth.users;
create trigger ao_criar_usuario after insert on auth.users
  for each row execute function public.criar_perfil();

-- Perfis de usuários que já existiam antes deste script
insert into public.perfis (id, nome, email)
select id, split_part(email, '@', 1), email from auth.users
on conflict (id) do nothing;

create or replace function public.eh_operador()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.perfis where id = auth.uid());
$$;

-- ---------- Locais e aparelhos (portas) ----------
create table if not exists public.locais (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  criado_em timestamptz not null default now()
);

create table if not exists public.dispositivos (
  id uuid primary key default gen_random_uuid(),
  local_id uuid not null references public.locais (id) on delete restrict,
  nome text not null,                 -- ex.: "Recepção", "Estoque"
  ip text,                            -- só informativo; a senha fica no agente
  ativo boolean not null default true,
  status text not null default 'desconhecido',  -- online | offline | desconhecido
  firmware text,
  ultimo_contato timestamptz,
  lista_usuarios_em timestamptz,
  criado_em timestamptz not null default now()
);

-- ---------- Departamentos ----------
create table if not exists public.departamentos (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  criado_em timestamptz not null default now()
);

-- ---------- Horários de acesso (viram faixas de horário nos aparelhos) ----------
create sequence if not exists public.horario_indice_seq start 1 maxvalue 120;
create table if not exists public.horarios (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique,
  indice int not null unique default nextval('public.horario_indice_seq'),
  dias int[] not null default '{1,2,3,4,5}',
  entrada time not null,
  saida time,
  antecedencia_min int not null default 60,
  tolerancia_min int not null default 0,
  almoco_inicio time,
  almoco_fim time,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

-- ---------- Funcionários ----------
create sequence if not exists public.codigo_pessoa_seq start 100001;

create table if not exists public.pessoas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique default nextval('public.codigo_pessoa_seq')::text, -- ID gravado no aparelho
  nome text not null,
  documento text,
  setor text,
  departamento_id uuid references public.departamentos (id) on delete set null,
  horario_id uuid references public.horarios (id) on delete set null,   -- vazio = acesso total
  ativo boolean not null default true,
  valido_ate date,
  foto_path text,
  criado_por uuid references auth.users (id) on delete set null,
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create or replace function public.marcar_atualizado()
returns trigger language plpgsql as $$
begin new.atualizado_em = now(); return new; end $$;

drop trigger if exists pessoas_atualizado on public.pessoas;
create trigger pessoas_atualizado
  before update of codigo, nome, ativo, valido_ate, foto_path, horario_id on public.pessoas
  for each row execute function public.marcar_atualizado();

drop trigger if exists horarios_atualizado on public.horarios;
create trigger horarios_atualizado before update on public.horarios
  for each row execute function public.marcar_atualizado();

-- Quais portas cada pessoa pode abrir
create table if not exists public.permissoes (
  pessoa_id uuid not null references public.pessoas (id) on delete cascade,
  dispositivo_id uuid not null references public.dispositivos (id) on delete cascade,
  criado_em timestamptz not null default now(),
  primary key (pessoa_id, dispositivo_id)
);

-- Situação do cadastro de cada pessoa em cada aparelho (preenchido pelo agente)
create table if not exists public.sincronizacao (
  pessoa_codigo text not null,
  dispositivo_id uuid not null references public.dispositivos (id) on delete cascade,
  estado text not null,        -- ok | erro | removido
  mensagem text,
  atualizado_em timestamptz not null default now(),
  primary key (pessoa_codigo, dispositivo_id)
);

-- ---------- Acessos ----------
create table if not exists public.eventos (
  id bigint generated always as identity primary key,
  dispositivo_id uuid references public.dispositivos (id) on delete set null,
  pessoa_id uuid references public.pessoas (id) on delete set null,
  codigo_usuario text,
  nome_usuario text,
  liberado boolean not null,
  metodo int,
  codigo_erro int,
  motivo text,              -- por que foi negado, em palavras
  ocorrido_em timestamptz not null default now(),
  recebido_em timestamptz not null default now(),
  rec_no bigint            -- número do registro no aparelho (evita duplicar ao recuperar)
);
create unique index if not exists eventos_aparelho_registro_idx on public.eventos (dispositivo_id, rec_no);
create index if not exists eventos_ocorrido_idx on public.eventos (ocorrido_em desc);
create index if not exists eventos_dispositivo_idx on public.eventos (dispositivo_id, ocorrido_em desc);

-- ---------- Cópia da lista de usuários de cada aparelho (preenchida pelo agente) ----------
create table if not exists public.usuarios_aparelho (
  dispositivo_id uuid not null references public.dispositivos (id) on delete cascade,
  user_id text not null,
  nome text,
  tipo int,
  situacao int,
  autoridade int,
  valido_de text,
  valido_ate text,
  do_sistema boolean not null default false,
  atualizado_em timestamptz not null default now(),
  primary key (dispositivo_id, user_id)
);

-- ---------- Comandos (abrir porta, ler lista de usuários) ----------
create table if not exists public.comandos (
  id bigint generated always as identity primary key,
  dispositivo_id uuid not null references public.dispositivos (id) on delete cascade,
  tipo text not null default 'abrir_porta',
  status text not null default 'pendente',   -- pendente | executado | erro
  resposta text,
  criado_por uuid references auth.users (id) on delete set null,
  criado_por_nome text,
  criado_em timestamptz not null default now(),
  executado_em timestamptz
);
create index if not exists comandos_pendentes_idx on public.comandos (status, criado_em);

-- Chamadas do botão de ligar do facial (o agente é o ramal SIP da portaria)
create table if not exists public.chamadas (
  id uuid primary key default gen_random_uuid(),
  dispositivo_id uuid references public.dispositivos (id) on delete set null,
  status text not null default 'tocando'
    check (status in ('tocando', 'aberta', 'recusada', 'perdida', 'atendida')),
  iniciada_em timestamptz not null default now(),
  encerrada_em timestamptz,
  foto_path text,
  atendida_por uuid references auth.users (id) on delete set null,
  atendida_por_nome text,
  sip_call_id text,
  oferta_sdp text,                 -- pedido de conexão de vídeo do navegador
  resposta_sdp text,               -- resposta do agente
  porta_aberta boolean not null default false
);
create index if not exists chamadas_iniciada_idx on public.chamadas (iniciada_em desc);


-- =====================================================================
-- Segurança (RLS): só operadores logados enxergam e alteram dados.
-- O agente local usa a chave service_role, que ignora o RLS.
-- =====================================================================
do $$
declare t text;
begin
  foreach t in array array['perfis','locais','dispositivos','departamentos','horarios','pessoas','permissoes',
                           'sincronizacao','eventos','comandos','usuarios_aparelho','chamadas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists operadores_tudo on public.%I', t);
    execute format('create policy operadores_tudo on public.%I for all to authenticated
                    using (public.eh_operador()) with check (public.eh_operador())', t);
  end loop;
end $$;

-- ---------- Fotos (privadas) ----------
insert into storage.buckets (id, name, public)
values ('fotos', 'fotos', false)
on conflict (id) do update set public = false;

drop policy if exists fotos_operadores on storage.objects;
create policy fotos_operadores on storage.objects for all to authenticated
  using (bucket_id = 'fotos' and public.eh_operador())
  with check (bucket_id = 'fotos' and public.eh_operador());

-- ---------- Tempo real no painel ----------
do $$
declare t text;
begin
  foreach t in array array['eventos','dispositivos','comandos','sincronizacao','chamadas'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
