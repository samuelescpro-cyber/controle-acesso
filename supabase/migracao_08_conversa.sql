-- Atender a chamada com vídeo e voz pelo navegador
alter table public.chamadas add column if not exists oferta_sdp text;    -- pedido de conexão do navegador
alter table public.chamadas add column if not exists resposta_sdp text;  -- resposta do agente
alter table public.chamadas add column if not exists porta_aberta boolean not null default false;
