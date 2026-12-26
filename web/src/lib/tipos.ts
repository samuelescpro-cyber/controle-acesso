export interface Local {
  id: string;
  nome: string;
}

export interface Dispositivo {
  id: string;
  local_id: string;
  nome: string;
  ip: string | null;
  ativo: boolean;
  status: string;
  firmware: string | null;
  ultimo_contato: string | null;
  lista_usuarios_em?: string | null;
}

export interface UsuarioAparelho {
  dispositivo_id: string;
  user_id: string;
  nome: string | null;
  tipo: number | null;
  situacao: number | null;
  autoridade: number | null;
  valido_de: string | null;
  valido_ate: string | null;
  do_sistema: boolean;
  atualizado_em: string;
}

export interface Departamento {
  id: string;
  nome: string;
}

export interface Horario {
  id: string;
  nome: string;
  indice: number;
  dias: number[];
  entrada: string;
  saida: string | null;
  antecedencia_min: number;
  tolerancia_min: number;
  almoco_inicio: string | null;
  almoco_fim: string | null;
}

export interface Pessoa {
  id: string;
  codigo: string;
  nome: string;
  documento: string | null;
  setor: string | null;
  departamento_id: string | null;
  horario_id?: string | null;
  ativo: boolean;
  valido_ate: string | null;
  foto_path: string | null;
  criado_em: string;
  atualizado_em: string;
}

export interface Permissao {
  pessoa_id: string;
  dispositivo_id: string;
}

export interface Sincronizacao {
  pessoa_codigo: string;
  dispositivo_id: string;
  estado: "ok" | "erro" | "removido";
  mensagem: string | null;
  atualizado_em: string;
}

export interface Evento {
  id: number;
  dispositivo_id: string | null;
  pessoa_id: string | null;
  codigo_usuario: string | null;
  nome_usuario: string | null;
  liberado: boolean;
  metodo: number | null;
  codigo_erro: number | null;
  motivo?: string | null;
  ocorrido_em: string;
}

export interface Comando {
  id: number;
  dispositivo_id: string;
  tipo: string;
  status: "pendente" | "executado" | "erro";
  resposta: string | null;
  criado_por_nome: string | null;
  criado_em: string;
  executado_em: string | null;
}

export type StatusChamada = "tocando" | "aberta" | "recusada" | "perdida" | "atendida";
export interface Chamada {
  id: string;
  dispositivo_id: string | null;
  status: StatusChamada;
  iniciada_em: string;
  encerrada_em: string | null;
  foto_path: string | null;
  atendida_por: string | null;
  atendida_por_nome: string | null;
  oferta_sdp?: string | null;
  resposta_sdp?: string | null;
  porta_aberta?: boolean;
}
