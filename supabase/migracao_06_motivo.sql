-- Motivo do acesso negado, em palavras (ex.: "Fora do horário de acesso")
alter table public.eventos add column if not exists motivo text;
