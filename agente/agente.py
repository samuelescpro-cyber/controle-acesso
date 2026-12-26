"""
Agente local do Controle de Acesso (Intelbras SS 3530 MF FACE).

Roda em um computador de cada local, na mesma rede dos aparelhos. Ele:
  * envia para os aparelhos os funcionários e fotos cadastrados no painel;
  * remove dos aparelhos quem foi desligado, excluído ou perdeu a permissão;
  * manda cada acesso (liberado ou negado) para o painel, em tempo real;
  * executa os comandos de "Abrir porta" do painel;
  * informa se cada aparelho está online.

Ele só remove dos aparelhos pessoas que ele mesmo cadastrou. Quem já estava
no aparelho antes nunca é tocado.

Uso:
  python agente.py            roda o agente
  python agente.py --testar   só confere a configuração e sai
"""
import base64
import io
import re
import socket
import json
import logging
import os
import sys
import threading
import time
import uuid
from datetime import date, datetime, timedelta, timezone
from logging.handlers import RotatingFileHandler

import requests
from PIL import Image, ImageOps
from requests.auth import HTTPDigestAuth

# Vídeo e voz das chamadas (opcional: sem essas bibliotecas a chamada só toca no painel)
try:
    import asyncio
    import fractions
    import struct
    from urllib.parse import quote

    import av
    import numpy as np
    from aiortc import (MediaStreamTrack, RTCConfiguration, RTCIceServer, RTCPeerConnection,
                        RTCSessionDescription, VideoStreamTrack)
    from aiortc.contrib.media import MediaPlayer
    from aiortc.mediastreams import MediaStreamError
    TEM_VIDEO = True
except ImportError:
    TEM_VIDEO = False

PASTA = os.path.dirname(os.path.abspath(__file__))
ARQ_CONFIG = os.path.join(PASTA, "config.json")
ARQ_ESTADO = os.path.join(PASTA, "estado.json")
LIMITE_FOTO = 100 * 1024          # bytes; o manual aceita até 200 KB
VALIDADE_PADRAO = "2037-12-31 23:59:59"
VERIFICAR_A_CADA_S = 6 * 3600
LISTA_A_CADA_S = 30 * 60
RECUPERAR_A_CADA_S = 5 * 60       # busca no aparelho os acessos que não chegaram ao vivo
RECUPERAR_PRIMEIRA_VEZ_S = 24 * 3600
PORTA_TRAVA = 47831               # impede dois agentes rodando no mesmo computador          # relê a lista de usuários de cada aparelho     # confere de tempos em tempos se os rostos continuam no aparelho
CHAMADA_TOCA_S = 60              # chamada do facial não atendida em 60 s vira "perdida"
COMANDO_EXPIRA_S = 20             # comando de abrir porta mais velho que isso é descartado

log = logging.getLogger("agente")


def configurar_log():
    log.setLevel(logging.INFO)
    fmt = logging.Formatter("%(asctime)s %(levelname)-7s %(message)s", "%d/%m %H:%M:%S")
    arquivo = RotatingFileHandler(os.path.join(PASTA, "agente.log"), maxBytes=2_000_000,
                                  backupCount=3, encoding="utf-8")
    arquivo.setFormatter(fmt)
    tela = logging.StreamHandler(sys.stdout)
    tela.setFormatter(fmt)
    log.addHandler(arquivo)
    log.addHandler(tela)


def agora_iso():
    return datetime.now(timezone.utc).isoformat()


# =====================================================================
# Supabase (REST direto, sem bibliotecas extras)
# =====================================================================
class Supabase:
    def __init__(self, url, chave):
        self.url = url.rstrip("/")
        self.cab = {"apikey": chave, "Authorization": f"Bearer {chave}"}

    def _req(self, metodo, caminho, **kw):
        kw.setdefault("timeout", 20)
        headers = {**self.cab, **kw.pop("headers", {})}
        r = requests.request(metodo, self.url + caminho, headers=headers, **kw)
        if r.status_code >= 400:
            raise RuntimeError(f"Supabase {r.status_code}: {r.text[:300]}")
        return r

    def listar(self, tabela, params):
        """Busca todas as linhas, de 1.000 em 1.000."""
        tudo, inicio = [], 0
        while True:
            r = self._req("GET", f"/rest/v1/{tabela}", params=params,
                          headers={"Range": f"{inicio}-{inicio + 999}"})
            parte = r.json()
            tudo += parte
            if len(parte) < 1000:
                return tudo
            inicio += 1000

    def inserir_sem_repetir(self, tabela, dados, conflito):
        """Insere e ignora o que já existe (mesmo registro do aparelho enviado duas vezes)."""
        try:
            self._req("POST", f"/rest/v1/{tabela}", params={"on_conflict": conflito}, json=dados,
                      headers={"Prefer": "resolution=ignore-duplicates,return=minimal"})
        except Exception as e:
            # Banco ainda sem a coluna "motivo" (migração 06 não rodada): envia sem ela
            if "motivo" not in str(e):
                raise
            linhas = dados if isinstance(dados, list) else [dados]
            sem = [{k: v for k, v in d.items() if k != "motivo"} for d in linhas]
            self._req("POST", f"/rest/v1/{tabela}", params={"on_conflict": conflito},
                      json=sem if isinstance(dados, list) else sem[0],
                      headers={"Prefer": "resolution=ignore-duplicates,return=minimal"})

    def inserir(self, tabela, dados):
        self._req("POST", f"/rest/v1/{tabela}", json=dados, headers={"Prefer": "return=minimal"})

    def atualizar(self, tabela, filtros, dados):
        self._req("PATCH", f"/rest/v1/{tabela}", params=filtros, json=dados,
                  headers={"Prefer": "return=minimal"})

    def apagar(self, tabela, filtros):
        self._req("DELETE", f"/rest/v1/{tabela}", params=filtros, headers={"Prefer": "return=minimal"})

    def gravar(self, tabela, dados, conflito):
        self._req("POST", f"/rest/v1/{tabela}", params={"on_conflict": conflito}, json=dados,
                  headers={"Prefer": "resolution=merge-duplicates,return=minimal"})

    def enviar_foto(self, caminho, dados):
        self._req("POST", f"/storage/v1/object/fotos/{caminho}", data=dados, timeout=60,
                  headers={"Content-Type": "image/jpeg", "x-upsert": "true"})

    def baixar_foto(self, caminho):
        return self._req("GET", f"/storage/v1/object/fotos/{caminho}", timeout=60).content


# =====================================================================
# Aparelho Intelbras (API CGI, autenticação Digest)
# =====================================================================
class ErroAparelho(Exception):
    pass


class Facial:
    def __init__(self, ip, usuario, senha):
        base = ip if ip.startswith("http") else "http://" + ip
        self.base = base.rstrip("/") + "/cgi-bin/"
        self.ip = ip
        self.auth = HTTPDigestAuth(usuario, senha)

    def _chamar(self, metodo, caminho, **kw):
        kw.setdefault("timeout", 15)
        try:
            r = requests.request(metodo, self.base + caminho, auth=self.auth, **kw)
        except requests.Timeout:
            raise ErroAparelho("tempo esgotado")
        except requests.ConnectionError:
            raise ErroAparelho("sem conexão com o aparelho")
        if r.status_code == 401:
            raise ErroAparelho("usuário ou senha do aparelho incorretos")
        if r.status_code != 200:
            raise ErroAparelho(f"HTTP {r.status_code}: {r.text.strip()[:200]}")
        return r

    def _comando(self, metodo, caminho, **kw):
        texto = self._chamar(metodo, caminho, **kw).text.strip()
        if "error" in texto.lower():
            raise ErroAparelho(texto[:200])
        return texto

    def foto_camera(self):
        """Foto do momento, da câmera do aparelho (para mostrar quem está chamando)."""
        r = self._chamar("GET", "snapshot.cgi", params={"channel": 1}, timeout=8)
        if not r.content[:3] == b"\xff\xd8\xff":
            raise ErroAparelho("o aparelho não devolveu uma foto")
        return r.content

    def versao(self):
        texto = self._comando("GET", "magicBox.cgi?action=getSoftwareVersion", timeout=8)
        return texto.split("=", 1)[-1]

    def usuario_existe(self, user_id):
        try:
            r = self._chamar("GET", "AccessUser.cgi?action=list", params={"UserIDList[0]": user_id})
        except ErroAparelho as e:
            if str(e).startswith("HTTP 400"):
                return False
            raise
        return any(l.strip().endswith(f"UserID={user_id}") for l in r.text.splitlines())

    def gravar_usuario(self, user_id, nome, valido_ate, faixa=255):
        corpo = {"UserList": [{
            "UserID": user_id, "UserName": nome[:30], "UserType": 0, "UserStatus": 0,
            "Authority": 2, "Doors": [0], "TimeSections": [faixa],   # 255 = sem restrição
            "ValidFrom": "2020-01-01 00:00:00", "ValidTo": valido_ate,
        }]}
        self._comando("POST", "AccessUser.cgi?action=insertMulti", json=corpo)

    def gravar_face(self, user_id, jpeg):
        try:  # remove a face antiga, se houver; erro aqui não importa
            self._chamar("GET", "AccessFace.cgi?action=removeMulti", params={"UserIDList[0]": user_id})
        except ErroAparelho:
            pass
        corpo = {"FaceList": [{"UserID": user_id, "PhotoData": [base64.b64encode(jpeg).decode()]}]}
        self._comando("POST", "AccessFace.cgi?action=insertMulti", json=corpo, timeout=40)

    def gravar_horario(self, indice, nome, janelas):
        """Grava uma faixa de horário (AccessTimeSchedule) no aparelho.
        janelas: {dia 0-6 (domingo=0): [("06:30", "07:30"), ...]}; até 6 por dia."""
        base = f"AccessTimeSchedule[{indice}]"
        params = {f"{base}.Name": nome[:60], f"{base}.Enable": "true"}
        for dia in range(8):   # 0-6 = domingo a sábado, 7 = feriado (sem acesso)
            lista = janelas.get(dia, [])[:6]
            for k in range(6):
                if k < len(lista):
                    ini, fim = lista[k]
                    params[f"{base}.TimeSchedule[{dia}][{k}]"] = f"1 {ini}:00-{fim}:00"
                else:
                    params[f"{base}.TimeSchedule[{dia}][{k}]"] = "0 00:00:00-00:00:00"
        self._comando("GET", "configManager.cgi?action=setConfig", params=params)

    def face_existe(self, user_id):
        """Confere se o aparelho ainda tem o usuário E a face dele."""
        try:
            r = self._chamar("GET", "AccessFace.cgi?action=list", params={"UserIDList[0]": user_id})
        except ErroAparelho as e:
            if str(e).startswith("HTTP 400"):
                return False
            raise
        tem_face = any(l.strip().endswith(f"UserID={user_id}") for l in r.text.splitlines())
        return tem_face and self.usuario_existe(user_id)

    def remover(self, user_id):
        try:
            self._chamar("GET", "AccessFace.cgi?action=removeMulti", params={"UserIDList[0]": user_id})
        except ErroAparelho:
            pass
        try:
            self._comando("GET", "AccessUser.cgi?action=removeMulti", params={"UserIDList[0]": user_id})
        except ErroAparelho:
            if self.usuario_existe(user_id):
                raise

    def hora(self):
        texto = self._comando("GET", "global.cgi?action=getCurrentTime", timeout=8)
        valor = texto.split("=", 1)[-1].strip()
        return datetime.strptime(valor, "%Y-%m-%d %H:%M:%S")

    def acertar_hora(self, quando):
        self._comando("GET", "global.cgi?action=setCurrentTime",
                      params={"time": quando.strftime("%Y-%m-%d %H:%M:%S")}, timeout=8)

    def buscar_registros(self, inicio, fim, quantos=500):
        """Registros de acesso guardados no aparelho entre dois instantes (segundos UTC)."""
        r = self._chamar("GET", "recordFinder.cgi?action=find&name=AccessControlCardRec",
                         params={"StartTime": int(inicio), "EndTime": int(fim), "count": quantos},
                         timeout=40)
        return _ler_lista(r.text)

    def listar_usuarios(self):
        """Lê todos os usuários gravados no aparelho, inclusive os cadastrados pela tela dele."""
        r = self._chamar("GET", "AccessUser.cgi?action=startFind")
        busca = _ler_resposta(r.text)
        token, total = busca.get("Token"), int(busca.get("Total") or 0)
        if token is None:
            raise ErroAparelho("o aparelho não iniciou a busca de usuários")
        usuarios = []
        try:
            while len(usuarios) < total:
                r = self._chamar("GET", "AccessUser.cgi?action=doFind",
                                 params={"Token": token, "Offset": len(usuarios), "Count": 50})
                parte = _ler_lista(r.text)
                if not parte:
                    break
                usuarios += parte
        finally:
            try:
                self._chamar("GET", "AccessUser.cgi?action=stopFind", params={"Token": token})
            except ErroAparelho:
                pass
        return usuarios

    def abrir_porta(self):
        """No firmware antigo o aparelho abre mas pode não responder. Tempo esgotado = enviado."""
        try:
            return self._comando("GET", "accessControl.cgi?action=openDoor&channel=1&Type=Remote",
                                 timeout=8)
        except ErroAparelho as e:
            if str(e) == "tempo esgotado":
                return "enviado (o aparelho não confirmou)"
            raise

    def eventos(self):
        r = self._chamar("GET", "snapManager.cgi?action=attachFileProc&channel=1&heartbeat=5"
                         "&Flags[0]=Event&Events=[AccessControl]", stream=True, timeout=(10, 30))
        atual = {}
        with r:
            for bruta in r.iter_lines(chunk_size=1):
                linha = bruta.decode("utf-8", "ignore").strip()
                if linha.startswith("Events[0]."):
                    chave, _, valor = linha[len("Events[0]."):].partition("=")
                    atual[chave] = valor
                elif atual and linha.startswith("--"):
                    yield atual
                    atual = {}


def _ler_resposta(texto):
    """Respostas do aparelho vêm em JSON ou em linhas chave=valor, conforme o firmware."""
    try:
        return json.loads(texto)
    except ValueError:
        return dict(l.strip().split("=", 1) for l in texto.splitlines() if "=" in l)


def _ler_lista(texto):
    """Lista de usuários do doFind, em JSON ({"Info": [...]}) ou chave=valor (Info[0].UserID=...)."""
    try:
        dados = json.loads(texto)
        for chave in ("Info", "info", "Users", "UserList", "records", "Records"):
            if isinstance(dados.get(chave), list):
                return dados[chave]
        return []
    except ValueError:
        itens = {}
        for l in texto.splitlines():
            m = re.match(r"^\s*\w+\[(\d+)\]\.(\w+)(?:\[\d+\])?=(.*)$", l)
            if m:
                itens.setdefault(int(m.group(1)), {}).setdefault(m.group(2), m.group(3).strip().strip('"'))
        return [itens[i] for i in sorted(itens)]


def janelas_do_horario(h):
    """Janelas em que o rosto abre a porta: chegada (antecedência até início + tolerância)
    e volta do almoço. Devolve {dia: [("HH:MM", "HH:MM"), ...]} com domingo = 0."""
    def minutos(t):
        hh, mm = str(t).split(":")[:2]
        return int(hh) * 60 + int(mm)
    fmt = lambda m: f"{m // 60:02d}:{m % 60:02d}"
    entrada = minutos(h["entrada"])
    lista = [(fmt(max(0, entrada - int(h.get("antecedencia_min") or 0))),
              fmt(min(23 * 60 + 59, entrada + int(h.get("tolerancia_min") or 0))))]
    if h.get("almoco_inicio") and h.get("almoco_fim"):
        lista.append((fmt(minutos(h["almoco_inicio"])), fmt(minutos(h["almoco_fim"]))))
    return {int(d): list(lista) for d in (h.get("dias") or [])}


# Códigos de negação que os faciais Dahua/Intelbras mandam no campo ErrorCode
MOTIVOS_APARELHO = {
    0x10: "Sem autorização", 0x11: "Cadastro bloqueado no aparelho",
    0x12: "Sem permissão nesta porta", 0x13: "Modo de abertura incorreto",
    0x14: "Cadastro vencido", 0x15: "Antidupla passagem (não registrou a saída)",
    0x16: "Senha de coação", 0x17: "Porta travada (modo sempre fechada)",
    0x18: "Intertravamento: outra porta aberta", 0x19: "Cartão de ronda",
    0x1A: "Aparelho em alarme", 0x20: "Fora do horário de acesso",
    0x21: "Feriado: sem acesso", 0x30: "Aguardando o primeiro acesso autorizado",
    0x40: "Senha errada", 0x41: "Tempo esgotado para digitar a senha",
    0x42: "Digital não confere", 0x43: "Tempo esgotado para a digital",
    0x44: "Senha errada", 0x45: "Tempo esgotado para digitar a senha",
    0x50: "Ordem de abertura combinada errada", 0x51: "Abertura combinada: falta outra pessoa",
    0x60: "Liberação remota não respondida", 0x61: "Liberação remota recusada",
}
FACE = {15, 22, 24, 25, 26, 28, 29, 34, 44}


def minuto_do_dia(t):
    hh, mm = str(t).split(":")[:2]
    return int(hh) * 60 + int(mm)


def motivo_da_negacao(ev, pessoa, porta_permitida, horario, quando):
    """Explica em palavras por que o acesso foi negado. Junta o código do aparelho
    com o que o sistema sabe do cadastro (porta, validade, horário)."""
    erro = ev.get("ErrorCode")
    erro = int(erro) if str(erro or "").isdigit() else None
    metodo = ev.get("Method")
    metodo = int(metodo) if str(metodo or "").isdigit() else None
    codigo = str(ev.get("UserID") or "").strip()
    if not codigo:
        return "Rosto não cadastrado" if metodo in FACE or metodo is None else "Usuário não cadastrado"
    if pessoa is None:
        return "Usuário não cadastrado no sistema"
    if pessoa.get("ativo") is False:
        return "Cadastro desativado"
    local = quando.astimezone() if quando.tzinfo else quando
    if pessoa.get("valido_ate") and str(pessoa["valido_ate"]) < local.date().isoformat():
        return "Cadastro vencido"
    if porta_permitida is False:
        return "Sem permissão nesta porta"
    if erro in (0x20, 0x21) or (horario and erro in (None, 0, 0x10)):
        if horario:
            dia = (local.weekday() + 1) % 7          # domingo = 0, como no cadastro
            if dia not in [int(d) for d in (horario.get("dias") or [])]:
                return "Dia sem acesso"
            agora = local.hour * 60 + local.minute
            janelas = janelas_do_horario(horario).get(dia, [])
            if not any(minuto_do_dia(a) <= agora <= minuto_do_dia(b) for a, b in janelas):
                return "Fora do horário de acesso"
        if erro in (0x20, 0x21):
            return MOTIVOS_APARELHO[erro]
    if erro in MOTIVOS_APARELHO:
        return MOTIVOS_APARELHO[erro]
    return "Negado pelo aparelho" + (f" (código {erro})" if erro else "")


def preparar_foto(bruto):
    img = ImageOps.exif_transpose(Image.open(io.BytesIO(bruto))).convert("RGB")
    for lado in (1000, 800, 600):
        img.thumbnail((lado, lado))
        for qualidade in (90, 80, 70, 60):
            buf = io.BytesIO()
            img.save(buf, "JPEG", quality=qualidade)
            if buf.tell() <= LIMITE_FOTO:
                return buf.getvalue()
    raise ErroAparelho("não consegui reduzir a foto")


# =====================================================================
# Chamadas: o agente faz o papel de servidor SIP (ramal da portaria)
# =====================================================================
COMPACTOS = {"v": "via", "f": "from", "t": "to", "i": "call-id", "m": "contact", "l": "content-length"}


class MensagemSip:
    def __init__(self, bruto):
        texto = bruto.decode("utf-8", "replace")
        cabeca, _, self.corpo = texto.partition("\r\n\r\n")
        linhas = cabeca.split("\r\n")
        self.inicio = linhas[0]
        self.cabecalhos = []          # [(nome_minusculo, valor)] na ordem
        for l in linhas[1:]:
            if ":" in l:
                n, v = l.split(":", 1)
                n = n.strip().lower()
                self.cabecalhos.append((COMPACTOS.get(n, n), v.strip()))
        partes = self.inicio.split(" ")
        self.metodo = partes[0] if not self.inicio.startswith("SIP/") else None

    def todos(self, nome):
        return [v for n, v in self.cabecalhos if n == nome]

    def um(self, nome, padrao=""):
        v = self.todos(nome)
        return v[0] if v else padrao


# ---------- vídeo e voz (atender a chamada pelo navegador) ----------
def _tabelas_g711():
    """Tabelas de conversão do áudio de telefone (G.711 μ-law e A-law) para PCM 16 bits."""
    def dec_u(b):
        u = ~b & 0xFF
        s = (((u & 0x0F) << 3) + 0x84) << ((u >> 4) & 7)
        return (0x84 - s) if u & 0x80 else (s - 0x84)

    def dec_a(b):
        a = b ^ 0x55
        e, m = (a >> 4) & 7, a & 0x0F
        s = ((m << 4) + 8) if e == 0 else (((m << 4) + 0x108) << (e - 1))
        return s if a & 0x80 else -s

    def enc_u(s):
        sinal = 0x80 if s < 0 else 0
        s = min(-s if s < 0 else s, 32635) + 0x84
        e = max(0, (s >> 7).bit_length() - 1)
        return ~(sinal | (e << 4) | ((s >> (e + 3)) & 0x0F)) & 0xFF

    def enc_a(s):
        sinal = 0x80 if s >= 0 else 0
        s = min(-s - 1 if s < 0 else s, 32767)
        if s >= 256:
            e = min(7, (s >> 8).bit_length())
            m = (s >> (e + 3)) & 0x0F
        else:
            e, m = 0, s >> 4
        return (sinal | (e << 4) | m) ^ 0x55

    faixa = range(-32768, 32768)
    return {
        0: (np.array([dec_u(b) for b in range(256)], np.int16), np.array([enc_u(x) for x in faixa], np.uint8)),
        8: (np.array([dec_a(b) for b in range(256)], np.int16), np.array([enc_a(x) for x in faixa], np.uint8)),
    }


_G711 = None


def g711():
    global _G711
    if _G711 is None:
        _G711 = _tabelas_g711()
    return _G711


class AudioDoAparelho(MediaStreamTrack if TEM_VIDEO else object):
    """Som do microfone do facial (chega por RTP) entregue ao navegador no ritmo certo."""
    kind = "audio"

    def __init__(self):
        super().__init__()
        self.fila = asyncio.Queue()
        self.inicio = None
        self.pts = 0

    def colocar(self, amostras):
        if self.fila.qsize() > 25:           # atraso acumulado: descarta o mais velho
            self.fila.get_nowait()
        self.fila.put_nowait(amostras)

    async def recv(self):
        if self.readyState != "live":
            raise MediaStreamError
        if self.inicio is None:
            self.inicio = time.time()
        espera = self.inicio + self.pts / 8000 - time.time()
        if espera > 0:
            await asyncio.sleep(espera)
        try:
            amostras = self.fila.get_nowait()
        except asyncio.QueueEmpty:
            amostras = np.zeros(160, np.int16)
        quadro = av.AudioFrame.from_ndarray(amostras.reshape(1, -1), format="s16", layout="mono")
        quadro.sample_rate = 8000
        quadro.pts = self.pts
        quadro.time_base = fractions.Fraction(1, 8000)
        self.pts += amostras.shape[0]
        return quadro


class FotosDaCamera(VideoStreamTrack if TEM_VIDEO else object):
    """Plano B do vídeo: fotos seguidas da câmera do aparelho (quando não há RTSP)."""

    def __init__(self, aparelho):
        super().__init__()
        self.aparelho = aparelho
        self.ultimo = None
        self.pts = 0

    async def recv(self):
        await asyncio.sleep(0.25)
        loop = asyncio.get_running_loop()
        try:
            dados = await loop.run_in_executor(None, self.aparelho.foto_camera)
            img = Image.open(io.BytesIO(dados)).convert("RGB")
            img.thumbnail((800, 800))
            self.ultimo = av.VideoFrame.from_image(img)
        except Exception:
            pass
        quadro = self.ultimo or av.VideoFrame.from_image(Image.new("RGB", (640, 480), (27, 49, 38)))
        quadro = quadro.reformat(format="yuv420p")
        quadro.pts = self.pts
        quadro.time_base = fractions.Fraction(1, 90000)
        self.pts += 22500
        return quadro


class Conversa:
    """Uma chamada atendida: voz por RTP com o facial e WebRTC com o navegador."""

    def __init__(self, ch, aparelho, cfg_aparelho):
        self.ch = ch
        self.aparelho = aparelho
        self.cfg_aparelho = cfg_aparelho
        self.pc = None
        self.player = None
        self.transporte = None
        self.destino = None
        self.pt = 0
        self.seq = int.from_bytes(os.urandom(2), "big")
        self.ts = int.from_bytes(os.urandom(4), "big")
        self.ssrc = int.from_bytes(os.urandom(4), "big")
        self.audio = AudioDoAparelho()

    # -- RTP com o facial --
    def recebido(self, dados, origem):
        if len(dados) < 12 or dados[0] >> 6 != 2:
            return
        if (dados[1] & 0x7F) != self.pt:
            return
        inicio = 12 + 4 * (dados[0] & 0x0F)
        if dados[0] & 0x10 and len(dados) >= inicio + 4:      # extensão
            inicio += 4 + 4 * int.from_bytes(dados[inicio + 2:inicio + 4], "big")
        carga = dados[inicio:]
        if not carga:
            return
        self.destino = origem                                    # RTP simétrico
        self.audio.colocar(g711()[self.pt][0][np.frombuffer(carga, np.uint8)])

    def enviar_rtp(self, amostras):
        if not self.transporte or not self.destino:
            return
        carga = g711()[self.pt][1][amostras.astype(np.int32) + 32768].tobytes()
        cab = struct.pack("!BBHII", 0x80, self.pt, self.seq & 0xFFFF, self.ts & 0xFFFFFFFF, self.ssrc)
        self.transporte.sendto(cab + carga, self.destino)
        self.seq += 1
        self.ts += len(amostras)

    async def microfone_para_aparelho(self, trilha):
        conversor = av.AudioResampler(format="s16", layout="mono", rate=8000)
        sobra = np.zeros(0, np.int16)
        while True:
            try:
                quadro = await trilha.recv()
            except MediaStreamError:
                return
            for q in conversor.resample(quadro):
                sobra = np.concatenate([sobra, q.to_ndarray().reshape(-1).astype(np.int16)])
            while sobra.size >= 160:
                self.enviar_rtp(sobra[:160])
                sobra = sobra[160:]

    def abrir_video(self):
        """Câmera do facial por RTSP; se não der, fotos seguidas."""
        url = self.cfg_aparelho.get("rtsp")
        if not url:
            host = self.aparelho.ip.split("://")[-1].split("/")[0].split(":")[0]
            usuario, senha = self.aparelho.auth.username, self.aparelho.auth.password
            url = f"rtsp://{quote(usuario, safe='')}:{quote(senha, safe='')}@{host}:554/cam/realmonitor?channel=1&subtype=1"
        try:
            player = MediaPlayer(url, format="rtsp", options={"rtsp_transport": "tcp", "timeout": "5000000"})
            if player.video:
                log.info("Vídeo da chamada pela câmera do aparelho (RTSP)")
                return player, player.video
        except Exception as e:
            log.info("Sem RTSP no aparelho (%s); usando fotos da câmera", str(e)[:80])
        return None, FotosDaCamera(self.aparelho)

    async def iniciar(self, oferta_navegador, sdp_aparelho):
        """Prepara o RTP e o WebRTC. Devolve (porta RTP local, SDP de resposta ao navegador)."""
        loop = asyncio.get_running_loop()
        conversa = self

        class Rtp(asyncio.DatagramProtocol):
            def datagram_received(self, dados, origem):
                conversa.recebido(dados, origem)

        ip_ap, porta_ap, codecs = ler_sdp_audio(sdp_aparelho)
        self.pt = next((c for c in codecs if c in (0, 8)), 0)   # o preferido do facial
        if ip_ap and porta_ap:
            self.destino = (ip_ap, porta_ap)
        self.transporte, _ = await loop.create_datagram_endpoint(Rtp, local_addr=("0.0.0.0", 0))
        porta = self.transporte.get_extra_info("sockname")[1]

        self.pc = RTCPeerConnection(RTCConfiguration([RTCIceServer("stun:stun.l.google.com:19302")]))

        @self.pc.on("track")
        def _trilha(trilha):
            if trilha.kind == "audio":
                asyncio.ensure_future(self.microfone_para_aparelho(trilha))

        await self.pc.setRemoteDescription(RTCSessionDescription(oferta_navegador, "offer"))
        self.pc.addTrack(self.audio)
        self.player, video = await asyncio.wait_for(loop.run_in_executor(None, self.abrir_video), 12)
        self.pc.addTrack(video)
        await self.pc.setLocalDescription(await self.pc.createAnswer())
        return porta, self.pc.localDescription.sdp

    async def encerrar(self):
        try:
            self.audio.stop()
            if self.player and self.player.video:
                self.player.video.stop()
            if self.pc:
                await self.pc.close()
        finally:
            if self.transporte:
                self.transporte.close()


def ler_sdp_audio(sdp):
    """IP, porta e codecs de áudio oferecidos pelo facial no INVITE."""
    ip, porta, codecs, ip_midia = None, None, [], None
    secao = None
    for linha in (sdp or "").splitlines():
        linha = linha.strip()
        if linha.startswith("m="):
            partes = linha[2:].split()
            secao = partes[0]
            if secao == "audio":
                porta = int(partes[1])
                codecs = [int(x) for x in partes[3:] if x.isdigit()]
        elif linha.startswith("c=") and linha.split()[-1].count(".") == 3:
            if secao is None:
                ip = linha.split()[-1]
            elif secao == "audio":
                ip_midia = linha.split()[-1]
    return ip_midia or ip, porta, codecs


def video_do_sdp(sdp):
    for linha in (sdp or "").splitlines():
        if linha.startswith("m=video"):
            partes = linha.split()
            return partes[3] if len(partes) > 3 else "96"
    return None


def ip_local_para(destino):
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect((destino, 9))
        return s.getsockname()[0]
    finally:
        s.close()


class ServidorSip:
    """Recebe o REGISTER e o INVITE dos faciais. Não atende a voz (etapa 1): a chamada toca no
    painel, e o operador abre a porta ou recusa. A resposta final encerra o toque no aparelho."""

    def __init__(self, agente, porta):
        self.agente = agente
        self.porta = porta
        self.sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        self.sock.bind(("0.0.0.0", porta))
        self.chamadas = {}            # call-id -> dados da chamada (tocando ou em conversa)
        self.registrados = {}
        self.trava = threading.Lock()
        self.loop = None
        if TEM_VIDEO:
            self.loop = asyncio.new_event_loop()
            threading.Thread(target=self.loop.run_forever, daemon=True).start()

    # ---------- respostas ----------
    def responder(self, msg, endereco, codigo, texto, tag=None, extra=(), corpo=""):
        linhas = [f"SIP/2.0 {codigo} {texto}"]
        for v in msg.todos("via"):
            linhas.append(f"Via: {v}")
        linhas.append(f"From: {msg.um('from')}")
        para = msg.um("to")
        if tag and ";tag=" not in para:
            para += f";tag={tag}"
        linhas += [f"To: {para}", f"Call-ID: {msg.um('call-id')}", f"CSeq: {msg.um('cseq')}"]
        linhas += list(extra)
        if corpo:
            linhas.append("Content-Type: application/sdp")
        corpo_b = corpo.encode()
        linhas += ["Server: Agente Controle de Acesso", f"Content-Length: {len(corpo_b)}", "", ""]
        self.sock.sendto("\r\n".join(linhas).encode() + corpo_b, endereco)

    def disp_do_endereco(self, endereco):
        for disp, ap in self.agente.aparelhos.items():
            if ap.ip.split("://")[-1].split(":")[0].split("/")[0] == endereco[0]:
                return disp
        return None

    # ---------- laço principal ----------
    def rodar(self):
        threading.Thread(target=self.acompanhar, daemon=True).start()
        log.info("Ramal da portaria ativo (SIP na porta %d)", self.porta)
        while True:
            try:
                bruto, endereco = self.sock.recvfrom(65535)
                if not bruto.strip():
                    continue                      # keep-alive
                self.tratar(MensagemSip(bruto), endereco)
            except Exception as e:
                log.warning("Erro no SIP: %s", e)

    def tratar(self, msg, endereco):
        m = msg.metodo
        if m == "REGISTER":
            disp = self.disp_do_endereco(endereco)
            expira = msg.um("expires", "300")
            contato = msg.um("contact")
            extra = [f"Expires: {expira}"]
            if contato:
                extra.insert(0, f"Contact: {contato}" + ("" if "expires=" in contato.lower() else f";expires={expira}"))
            self.responder(msg, endereco, 200, "OK", tag=uuid.uuid4().hex[:10], extra=extra)
            if self.registrados.get(endereco[0]) is None:
                nome = self.agente.nome_porta(disp) if disp else endereco[0]
                log.info("Facial %s registrado no ramal da portaria", nome)
            self.registrados[endereco[0]] = time.time()
        elif m == "INVITE":
            self.chegou_invite(msg, endereco)
        elif m == "CANCEL":
            self.responder(msg, endereco, 200, "OK")
            with self.trava:
                ch = self.chamadas.get(msg.um("call-id"))
            if ch:
                threading.Thread(target=self.finalizar, args=(ch, 487, "Request Terminated", "perdida"),
                                 daemon=True).start()
        elif m == "BYE":
            self.responder(msg, endereco, 200, "OK")
            with self.trava:
                ch = self.chamadas.get(msg.um("call-id"))
            if ch and ch.get("conversa"):
                log.info("Chamada na porta %s: o facial desligou", self.agente.nome_porta(ch["disp"]))
                threading.Thread(target=self.fim_conversa, args=(ch, False), daemon=True).start()
        elif m == "ACK":
            with self.trava:
                ch = self.chamadas.get(msg.um("call-id"))
                if ch:
                    ch["ack"] = True
        elif m in ("OPTIONS", "INFO", "NOTIFY", "SUBSCRIBE", "MESSAGE"):
            self.responder(msg, endereco, 200, "OK")

    def chegou_invite(self, msg, endereco):
        call_id = msg.um("call-id")
        with self.trava:
            ch = self.chamadas.get(call_id)
            if ch:                                # retransmissão
                if not ch.get("final"):
                    self.responder(msg, endereco, 180, "Ringing", tag=ch["tag"])
                return
            disp = self.disp_do_endereco(endereco)
            ch = {"id": str(uuid.uuid4()), "call_id": call_id, "invite": msg, "endereco": endereco,
                  "tag": uuid.uuid4().hex[:10], "disp": disp, "inicio": time.time()}
            self.chamadas[call_id] = ch
        self.responder(msg, endereco, 100, "Trying")
        self.responder(msg, endereco, 180, "Ringing", tag=ch["tag"])
        if not disp:
            log.warning("Chamada de %s, que não está no config.json; recusando", endereco[0])
            threading.Thread(target=self.finalizar, args=(ch, 403, "Forbidden", None), daemon=True).start()
            return
        log.info("Chamada na porta %s", self.agente.nome_porta(disp))
        threading.Thread(target=self.registrar_chamada, args=(ch,), daemon=True).start()

    def registrar_chamada(self, ch):
        sb = self.agente.sb
        try:
            sb.inserir("chamadas", {"id": ch["id"], "dispositivo_id": ch["disp"], "status": "tocando",
                                    "sip_call_id": ch["call_id"][:200]})
            ch["no_banco"] = True
        except Exception as e:
            log.warning("Não consegui avisar o painel da chamada: %s", e)
            return
        try:
            foto = self.agente.aparelhos[ch["disp"]].foto_camera()
            caminho = f"chamadas/{ch['id']}.jpg"
            sb.enviar_foto(caminho, foto)
            sb.atualizar("chamadas", {"id": f"eq.{ch['id']}"}, {"foto_path": caminho})
        except Exception as e:
            log.info("Chamada sem foto da câmera: %s", e)

    def finalizar(self, ch, codigo, texto, status):
        """Manda a resposta final do INVITE (encerra o toque) e grava o resultado."""
        with self.trava:
            if ch.get("final"):
                return
            ch["final"] = True
            ch["ack"] = False
        for espera in (0, 0.5, 1, 2, 4):             # repete até o aparelho confirmar (ACK)
            time.sleep(espera)
            if ch.get("ack"):
                break
            self.responder(ch["invite"], ch["endereco"], codigo, texto, tag=ch["tag"])
        with self.trava:
            self.chamadas.pop(ch["call_id"], None)
        if ch.get("no_banco"):
            try:
                filtro, dados = {"id": f"eq.{ch['id']}"}, {"encerrada_em": agora_iso()}
                if status:
                    filtro["status"] = "eq.tocando"   # não sobrescreve quem já atendeu
                    dados["status"] = status
                self.agente.sb.atualizar("chamadas", filtro, dados)
            except Exception as e:
                log.warning("Não consegui gravar o fim da chamada: %s", e)

    def acompanhar(self):
        """Confere no painel se o operador atendeu, abriu a porta, recusou ou desligou."""
        while True:
            time.sleep(1)
            with self.trava:
                tocando = [c for c in self.chamadas.values() if not c.get("final") and not c.get("atendendo")]
                conversas = [c for c in self.chamadas.values() if c.get("conversa") and not c.get("fim")]
            for ch in tocando:
                if time.time() - ch["inicio"] > CHAMADA_TOCA_S:
                    threading.Thread(target=self.finalizar, args=(ch, 480, "Temporarily Unavailable",
                                                                  "perdida"), daemon=True).start()
            for ch in conversas:
                if time.time() - ch["atendida_em"] > 15 * 60:          # limite de segurança
                    threading.Thread(target=self.fim_conversa, args=(ch, True), daemon=True).start()
            olhar = [c for c in tocando + conversas if c.get("no_banco")]
            if not olhar:
                continue
            try:
                linhas = self.agente.sb.listar("chamadas", {
                    "select": "id,status,oferta_sdp,encerrada_em",
                    "id": "in.(" + ",".join(c["id"] for c in olhar) + ")"})
            except Exception:
                continue
            situacao = {l["id"]: l for l in linhas}
            for ch in olhar:
                l = situacao.get(ch["id"])
                if not l:
                    continue
                if ch.get("conversa"):
                    if l.get("encerrada_em"):
                        log.info("Chamada na porta %s: desligada pelo painel", self.agente.nome_porta(ch["disp"]))
                        threading.Thread(target=self.fim_conversa, args=(ch, True), daemon=True).start()
                elif l["status"] == "atendida" and l.get("oferta_sdp") and not ch.get("atendendo"):
                    ch["atendendo"] = True
                    if self.loop:
                        asyncio.run_coroutine_threadsafe(self.atender(ch, l["oferta_sdp"]), self.loop)
                    else:
                        self.sem_video(ch)
                elif l["status"] not in ("tocando", "atendida"):
                    log.info("Chamada na porta %s: %s pelo painel", self.agente.nome_porta(ch["disp"]), l["status"])
                    threading.Thread(target=self.finalizar, args=(ch, 603, "Decline", None),
                                     daemon=True).start()

    # ---------- conversa com vídeo ----------
    def sem_video(self, ch):
        log.warning("Para atender com vídeo, instale as bibliotecas: rode o instalar.bat de novo")
        try:
            self.agente.sb.atualizar("chamadas", {"id": f"eq.{ch['id']}"}, {
                "resposta_sdp": "erro: o agente ainda não tem o módulo de vídeo. Rode o instalar.bat de novo."})
        except Exception:
            pass
        threading.Thread(target=self.finalizar, args=(ch, 603, "Decline", None), daemon=True).start()

    async def atender(self, ch, oferta):
        disp = ch["disp"]
        nome = self.agente.nome_porta(disp)
        loop = asyncio.get_running_loop()
        cfg_ap = next((a for a in self.agente.cfg["aparelhos"] if a["dispositivo_id"] == disp), {})
        conversa = Conversa(ch, self.agente.aparelhos[disp], cfg_ap)
        try:
            porta_rtp, sdp_navegador = await conversa.iniciar(oferta, ch["invite"].corpo)
        except Exception as e:
            log.warning("Não consegui atender a chamada na porta %s: %s", nome, e)
            await conversa.encerrar()
            await loop.run_in_executor(None, lambda: self.agente.sb.atualizar(
                "chamadas", {"id": f"eq.{ch['id']}"}, {"resposta_sdp": f"erro: {e}"}))
            threading.Thread(target=self.finalizar, args=(ch, 603, "Decline", None), daemon=True).start()
            return
        if ch.get("final"):                       # o facial desistiu enquanto preparávamos
            await conversa.encerrar()
            return
        # Atende o facial (200 OK com o nosso áudio) e devolve a resposta ao navegador
        ip = ip_local_para(ch["endereco"][0])
        video_pt = video_do_sdp(ch["invite"].corpo)
        codec = "PCMU" if conversa.pt == 0 else "PCMA"
        sdp = "\r\n".join([
            "v=0", f"o=agente {int(time.time())} 1 IN IP4 {ip}", "s=Portaria", f"c=IN IP4 {ip}", "t=0 0",
            f"m=audio {porta_rtp} RTP/AVP {conversa.pt}", f"a=rtpmap:{conversa.pt} {codec}/8000",
            "a=ptime:20", "a=sendrecv"] + ([f"m=video 0 RTP/AVP {video_pt}"] if video_pt else []) + [""])
        with self.trava:
            ch["conversa"] = conversa
            ch["final"] = True
            ch["ack"] = False
            ch["atendida_em"] = time.time()
            ch["ip_local"] = ip
        threading.Thread(target=self.enviar_ok, args=(ch, sdp), daemon=True).start()
        await loop.run_in_executor(None, lambda: self.agente.sb.atualizar(
            "chamadas", {"id": f"eq.{ch['id']}"}, {"resposta_sdp": sdp_navegador}))
        log.info("Chamada na porta %s atendida pelo painel (codec %s)", nome, codec)

    def enviar_ok(self, ch, sdp):
        contato = [f"Contact: <sip:888888@{ch['ip_local']}:{self.porta}>"]
        for espera in (0, 0.5, 1, 2, 4):
            time.sleep(espera)
            if ch.get("ack") or ch.get("fim"):
                return
            self.responder(ch["invite"], ch["endereco"], 200, "OK", tag=ch["tag"], extra=contato, corpo=sdp)

    def enviar_bye(self, ch):
        inv = ch["invite"]
        alvo = re.search(r"<([^>]+)>", inv.um("contact")) or re.search(r"(sip:[^;>\s]+)", inv.um("contact"))
        uri = alvo.group(1) if alvo else f"sip:{ch['endereco'][0]}:{ch['endereco'][1]}"
        de = inv.um("to") + ("" if ";tag=" in inv.um("to") else f";tag={ch['tag']}")
        linhas = [f"BYE {uri} SIP/2.0",
                  f"Via: SIP/2.0/UDP {ch.get('ip_local', '0.0.0.0')}:{self.porta};branch=z9hG4bK{uuid.uuid4().hex[:12]};rport",
                  "Max-Forwards: 70", f"From: {de}", f"To: {inv.um('from')}", f"Call-ID: {inv.um('call-id')}",
                  "CSeq: 1 BYE", "Content-Length: 0", "", ""]
        for _ in range(2):
            self.sock.sendto("\r\n".join(linhas).encode(), ch["endereco"])
            time.sleep(0.3)

    def fim_conversa(self, ch, desligar_aparelho):
        with self.trava:
            if ch.get("fim"):
                return
            ch["fim"] = True
            self.chamadas.pop(ch["call_id"], None)
        if desligar_aparelho:
            self.enviar_bye(ch)
        conversa = ch.get("conversa")
        if conversa and self.loop:
            try:
                asyncio.run_coroutine_threadsafe(conversa.encerrar(), self.loop).result(10)
            except Exception as e:
                log.debug("Erro ao encerrar a conversa: %s", e)
        try:
            self.agente.sb.atualizar("chamadas", {"id": f"eq.{ch['id']}", "encerrada_em": "is.null"},
                                     {"encerrada_em": agora_iso()})
        except Exception as e:
            log.warning("Não consegui gravar o fim da chamada: %s", e)


# =====================================================================
# Estado local: o que este agente já gravou em cada aparelho
# =====================================================================
class Estado:
    def __init__(self):
        self.trava = threading.Lock()
        try:
            with open(ARQ_ESTADO, encoding="utf-8") as f:
                self.dados = json.load(f)
        except FileNotFoundError:
            self.dados = {}

    def gravados(self, disp):
        with self.trava:
            return dict(self.dados.get(disp, {}))

    def valor(self, secao, chave):
        with self.trava:
            return self.dados.get(secao, {}).get(chave)

    def definir(self, secao, chave, v):
        with self.trava:
            self.dados.setdefault(secao, {})[chave] = v
            tmp = ARQ_ESTADO + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.dados, f, indent=1)
            os.replace(tmp, ARQ_ESTADO)

    def horario_gravado(self, disp, hid):
        with self.trava:
            return self.dados.get("_horarios", {}).get(disp, {}).get(hid)

    def marcar_horario(self, disp, hid, versao):
        self.marcar("_horarios", disp, None, sub=(hid, versao))

    def esquecer_horarios(self, disp):
        self.marcar("_horarios", disp, None, sub=("*", None))

    def marcar(self, disp, codigo, versao, sub=None):
        with self.trava:
            if sub:   # horários: dados["_horarios"][aparelho][horario] = versão
                aparelho = codigo or ""
                itens = self.dados.setdefault("_horarios", {}).setdefault(aparelho, {})
                hid, v = sub
                if hid == "*":
                    itens.clear()
                elif v is None:
                    itens.pop(hid, None)
                else:
                    itens[hid] = v
            else:
                itens = self.dados.setdefault(disp, {})
                if versao is None:
                    itens.pop(codigo, None)
                else:
                    itens[codigo] = versao
            tmp = ARQ_ESTADO + ".tmp"
            with open(tmp, "w", encoding="utf-8") as f:
                json.dump(self.dados, f, indent=1)
            os.replace(tmp, ARQ_ESTADO)


# =====================================================================
# Agente
# =====================================================================
class Agente:
    def __init__(self, cfg):
        self.cfg = cfg
        self.nomes_portas = {}
        self.sb = Supabase(cfg["supabase_url"], cfg["supabase_service_key"])
        self.intervalo = int(cfg.get("intervalo_sincronizacao", 30))
        self.aparelhos = {
            a["dispositivo_id"]: Facial(a["ip"], a.get("usuario", "admin"), a["senha"])
            for a in cfg["aparelhos"]
        }
        self.estado = Estado()
        self.pessoas_por_codigo = {}
        self.portas_da_pessoa = {}     # pessoa_id -> {dispositivo_id}
        self.horarios = {}              # horario_id -> horário
        self.online = {}
        self.verificar = set()          # aparelhos que precisam conferir os cadastros
        self.ultima_verificacao = {}
        self.ultima_lista = {}
        self.recuperar_agora = set()
        self.ultima_recuperacao = {}

    # ---------- status ----------
    def batimento(self):
        while True:
            for disp, ap in self.aparelhos.items():
                try:
                    versao = ap.versao()
                    dados = {"status": "online", "firmware": versao, "ultimo_contato": agora_iso()}
                    if not self.online.get(disp):
                        log.info("Aparelho %s online (%s)", ap.ip, versao)
                        # voltou (ou o agente acabou de iniciar): o aparelho pode ter
                        # reiniciado, então confere rostos, relógio e acessos perdidos
                        self.verificar.add(disp)
                        self.recuperar_agora.add(disp)
                        self.conferir_relogio(ap)
                    elif time.time() - self.ultima_verificacao.get(disp, 0) > VERIFICAR_A_CADA_S:
                        self.verificar.add(disp)
                    self.online[disp] = True
                except ErroAparelho as e:
                    dados = {"status": "offline"}
                    if self.online.get(disp, True):
                        log.warning("Aparelho %s offline: %s", ap.ip, e)
                    self.online[disp] = False
                try:
                    self.sb.atualizar("dispositivos", {"id": f"eq.{disp}"}, dados)
                except Exception as e:
                    log.warning("Não consegui atualizar o status no Supabase: %s", e)
            time.sleep(30)

    # ---------- sincronização de cadastros ----------
    def sincronizar_sempre(self):
        while True:
            try:
                self.sincronizar()
            except Exception as e:
                log.error("Falha na sincronização: %s", e)
            time.sleep(self.intervalo)

    def sincronizar(self):
        ids = ",".join(self.aparelhos)
        dispositivos = {d["id"]: d for d in self.sb.listar(
            "dispositivos", {"select": "id,nome,ativo", "id": f"in.({ids})"})}
        pessoas = self.sb.listar("pessoas", {
            "select": "id,codigo,nome,ativo,valido_ate,foto_path,horario_id,atualizado_em"})
        horarios = self.sb.listar("horarios", {
            "select": "id,nome,indice,dias,entrada,antecedencia_min,tolerancia_min,"
                      "almoco_inicio,almoco_fim,atualizado_em"})
        faixa_do_horario = {h["id"]: h["indice"] for h in horarios}
        permissoes = self.sb.listar("permissoes", {
            "select": "pessoa_id,dispositivo_id", "dispositivo_id": f"in.({ids})"})

        self.pessoas_por_codigo = {p["codigo"]: p for p in pessoas}
        self.horarios = {h["id"]: h for h in horarios}
        portas = {}
        for perm in permissoes:
            portas.setdefault(perm["pessoa_id"], set()).add(perm["dispositivo_id"])
        self.portas_da_pessoa = portas
        por_id = {p["id"]: p for p in pessoas}
        hoje = date.today().isoformat()
        fotos = {}

        for disp, ap in self.aparelhos.items():
            info = dispositivos.get(disp)
            if not info:
                log.warning("Dispositivo %s do config.json não existe no painel", disp)
                continue
            if not info["ativo"] or not self.online.get(disp):
                continue  # porta pausada ou fora do ar: tenta na próxima rodada

            desejadas = {}
            for perm in permissoes:
                p = por_id.get(perm["pessoa_id"])
                if (perm["dispositivo_id"] == disp and p and p["ativo"] and p["foto_path"]
                        and (not p["valido_ate"] or p["valido_ate"] >= hoje)):
                    desejadas[p["codigo"]] = p

            gravadas = self.estado.gravados(disp)

            # Horários primeiro: a pessoa só pode apontar para uma faixa que já existe no aparelho
            if disp in self.verificar:
                self.estado.esquecer_horarios(disp)
            horario_falhou = set()
            for h in horarios:
                if self.estado.horario_gravado(disp, h["id"]) == h["atualizado_em"]:
                    continue
                try:
                    ap.gravar_horario(h["indice"], h["nome"], janelas_do_horario(h))
                    self.estado.marcar_horario(disp, h["id"], h["atualizado_em"])
                    log.info("[%s] horário gravado: %s", info["nome"], h["nome"])
                except Exception as e:
                    horario_falhou.add(h["id"])
                    log.warning("[%s] erro ao gravar o horário %s: %s", info["nome"], h["nome"], e)

            if disp in self.verificar:
                faltando = 0
                for codigo in [c for c in gravadas if c in desejadas]:
                    if not ap.face_existe(codigo):
                        gravadas[codigo] = "regravar"   # força gravar de novo abaixo
                        faltando += 1
                self.verificar.discard(disp)
                self.ultima_verificacao[disp] = time.time()
                if faltando:
                    log.warning("[%s] %d cadastro(s) sumiram do aparelho; regravando", info["nome"], faltando)
                else:
                    log.info("[%s] conferido: %d cadastro(s) no aparelho", info["nome"], len(desejadas))

            for codigo, p in desejadas.items():
                if gravadas.get(codigo) == p["atualizado_em"]:
                    continue
                try:
                    if p.get("horario_id") in horario_falhou:
                        raise ErroAparelho("o horário desta pessoa não foi gravado no aparelho")
                    if codigo not in gravadas and ap.usuario_existe(codigo):
                        raise ErroAparelho(f"o ID {codigo} já existe no aparelho com outro cadastro")
                    if p["foto_path"] not in fotos:
                        fotos[p["foto_path"]] = preparar_foto(self.sb.baixar_foto(p["foto_path"]))
                    validade = f'{p["valido_ate"]} 23:59:59' if p["valido_ate"] else VALIDADE_PADRAO
                    faixa = faixa_do_horario.get(p.get("horario_id"), 255)   # 255 = acesso total
                    ap.gravar_usuario(codigo, p["nome"], validade, faixa)
                    ap.gravar_face(codigo, fotos[p["foto_path"]])
                    self.estado.marcar(disp, codigo, p["atualizado_em"])
                    self.informar(codigo, disp, "ok", None)
                    log.info("[%s] gravado: %s (%s)", info["nome"], p["nome"], codigo)
                except Exception as e:
                    self.informar(codigo, disp, "erro", str(e))
                    log.warning("[%s] erro ao gravar %s: %s", info["nome"], p["nome"], e)

            for codigo in set(gravadas) - set(desejadas):
                try:
                    ap.remover(codigo)
                    self.estado.marcar(disp, codigo, None)
                    self.informar(codigo, disp, "removido", None)
                    log.info("[%s] removido: %s", info["nome"], codigo)
                except Exception as e:
                    self.informar(codigo, disp, "erro", f"falha ao remover: {e}")
                    log.warning("[%s] erro ao remover %s: %s", info["nome"], codigo, e)

    def informar(self, codigo, disp, estado, mensagem):
        try:
            self.sb.gravar("sincronizacao", {
                "pessoa_codigo": codigo, "dispositivo_id": disp, "estado": estado,
                "mensagem": mensagem, "atualizado_em": agora_iso(),
            }, "pessoa_codigo,dispositivo_id")
        except Exception as e:
            log.warning("Não consegui informar a sincronização: %s", e)

    # ---------- acessos em tempo real ----------
    def ouvir_eventos(self, disp, ap):
        espera = 5
        while True:
            try:
                for ev in ap.eventos():
                    espera = 5
                    self.registrar_evento(disp, ev)
            except (ErroAparelho, requests.RequestException) as e:
                log.debug("Eventos de %s: %s", ap.ip, e)
            except Exception as e:
                log.error("Erro inesperado nos eventos de %s: %s", ap.ip, e)
            time.sleep(espera)
            espera = min(espera * 2, 60)

    def carregar_contexto(self):
        """Cadastros, portas e horários, para dar nome e motivo aos acessos."""
        pessoas = self.sb.listar("pessoas", {"select": "id,codigo,nome,ativo,valido_ate,horario_id"})
        horarios = self.sb.listar("horarios", {
            "select": "id,dias,entrada,antecedencia_min,tolerancia_min,almoco_inicio,almoco_fim"})
        portas = {}
        for perm in self.sb.listar("permissoes", {"select": "pessoa_id,dispositivo_id"}):
            portas.setdefault(perm["pessoa_id"], set()).add(perm["dispositivo_id"])
        self.horarios = {h["id"]: h for h in horarios}
        self.portas_da_pessoa = portas
        self.pessoas_por_codigo = {p["codigo"]: p for p in pessoas}

    def linha_do_evento(self, disp, ev, quando):
        """Converte um acesso do aparelho (ao vivo ou recuperado) em linha da tabela eventos."""
        codigo = str(ev.get("UserID") or "").strip() or None
        pessoa = self.pessoas_por_codigo.get(codigo) if codigo else None
        num = lambda v: int(v) if v not in (None, "") and str(v).lstrip("-").isdigit() else None
        liberado = str(ev.get("Status", "1")) != "0"
        return {
            "dispositivo_id": disp,
            "pessoa_id": pessoa["id"] if pessoa else None,
            "codigo_usuario": codigo,
            "nome_usuario": pessoa["nome"] if pessoa else (ev.get("CardName") or None),
            "liberado": liberado,
            "metodo": num(ev.get("Method")),
            "codigo_erro": None if liberado else num(ev.get("ErrorCode")),
            "motivo": None if liberado else motivo_da_negacao(
                ev, pessoa,
                (disp in self.portas_da_pessoa.get(pessoa["id"], set())) if pessoa else None,
                self.horarios.get(pessoa.get("horario_id")) if pessoa else None,
                datetime.fromisoformat(quando)),
            "ocorrido_em": quando,
            "rec_no": num(ev.get("RecNo")),
        }

    def registrar_evento(self, disp, ev):
        dados = self.linha_do_evento(disp, ev, agora_iso())
        for tentativa in range(3):
            try:
                self.sb.inserir_sem_repetir("eventos", dados, "dispositivo_id,rec_no")
                return
            except Exception as e:
                log.warning("Falha ao enviar acesso (tentativa %d): %s", tentativa + 1, e)
                time.sleep(2 * (tentativa + 1))
        # Se não deu para enviar agora (internet fora), a recuperação busca depois no aparelho
        self.recuperar_agora.add(disp)

    # ---------- relógio e acessos perdidos ----------
    def conferir_relogio(self, ap):
        """Depois de uma queda de energia o aparelho pode voltar com a hora errada."""
        try:
            diferenca = abs((ap.hora() - datetime.now()).total_seconds())
            if diferenca > 120:
                ap.acertar_hora(datetime.now())
                log.warning("Relógio de %s estava %d min errado; acertado", ap.ip, diferenca // 60)
        except Exception as e:
            log.debug("Não consegui conferir o relógio de %s: %s", ap.ip, e)

    def recuperar(self, disp):
        """Busca no aparelho os acessos desde o último conferido e envia os que faltam."""
        ap = self.aparelhos[disp]
        if not self.pessoas_por_codigo:   # agente acabou de ligar: carrega os cadastros antes
            self.carregar_contexto()
        desde = self.estado.valor("_registros", disp)
        inicio = (desde - 120) if desde else time.time() - RECUPERAR_PRIMEIRA_VEZ_S
        total = 0
        while True:
            fim = time.time() + 60
            registros = ap.buscar_registros(inicio, fim)
            if not registros:
                break
            linhas, maior = [], inicio
            for r in registros:
                criado = int(r.get("CreateTime") or 0)
                if not criado or not r.get("RecNo"):
                    continue
                maior = max(maior, criado)
                quando = datetime.fromtimestamp(criado, timezone.utc).isoformat()
                linhas.append(self.linha_do_evento(disp, r, quando))
            for i in range(0, len(linhas), 500):
                self.sb.inserir_sem_repetir("eventos", linhas[i:i + 500], "dispositivo_id,rec_no")
            total += len(linhas)
            self.estado.definir("_registros", disp, maior)
            if len(registros) < 500 or maior <= inicio:
                break
            inicio = maior
        self.ultima_recuperacao[disp] = time.time()
        if total:
            log.info("Acessos conferidos no aparelho %s: %d (os que faltavam foram enviados)", ap.ip, total)

    def recuperar_sempre(self):
        while True:
            for disp in self.aparelhos:
                vencido = time.time() - self.ultima_recuperacao.get(disp, 0) > RECUPERAR_A_CADA_S
                if self.online.get(disp) and (disp in self.recuperar_agora or vencido):
                    self.recuperar_agora.discard(disp)
                    try:
                        self.recuperar(disp)
                    except Exception as e:
                        log.warning("Não consegui recuperar os acessos de %s: %s", self.aparelhos[disp].ip, e)
                        self.ultima_recuperacao[disp] = time.time()
            time.sleep(15)

    # ---------- comandos do painel ----------
    def atender_comandos(self):
        ids = ",".join(self.aparelhos)
        while True:
            try:
                pendentes = self.sb.listar("comandos", {
                    "select": "id,dispositivo_id,tipo,criado_em,criado_por_nome",
                    "status": "eq.pendente", "dispositivo_id": f"in.({ids})", "order": "id"})
                for c in pendentes:
                    self.executar(c)
            except Exception as e:
                log.warning("Falha ao buscar comandos: %s", e)
            time.sleep(2)

    def executar(self, c):
        criado = datetime.fromisoformat(c["criado_em"].replace("Z", "+00:00"))
        filtro = {"id": f"eq.{c['id']}", "status": "eq.pendente"}
        if datetime.now(timezone.utc) - criado > timedelta(seconds=COMANDO_EXPIRA_S):
            self.sb.atualizar("comandos", filtro, {
                "status": "erro", "resposta": "expirado: o agente não estava rodando",
                "executado_em": agora_iso()})
            return
        if c["tipo"] == "listar_usuarios":
            try:
                n = self.publicar_lista(c["dispositivo_id"])
                resposta, status = f"{n} usuário(s) lidos do aparelho", "executado"
            except Exception as e:
                resposta, status = str(e), "erro"
            self.sb.atualizar("comandos", filtro, {
                "status": status, "resposta": resposta, "executado_em": agora_iso()})
            return
        if c["tipo"] != "abrir_porta":
            self.sb.atualizar("comandos", filtro, {"status": "erro", "resposta": "comando desconhecido"})
            return
        try:
            resposta = self.aparelhos[c["dispositivo_id"]].abrir_porta()
            status = "executado"
            log.info("Porta aberta pelo painel (%s)", c.get("criado_por_nome") or "?")
        except ErroAparelho as e:
            resposta, status = str(e), "erro"
            log.warning("Falha ao abrir porta: %s", e)
        self.sb.atualizar("comandos", filtro, {
            "status": status, "resposta": resposta, "executado_em": agora_iso()})

    # ---------- lista de usuários do aparelho ----------
    def publicar_lista(self, disp):
        """Lê a lista completa do aparelho e substitui a cópia guardada no Supabase."""
        ap = self.aparelhos[disp]
        usuarios = ap.listar_usuarios()
        gravados = self.estado.gravados(disp)
        agora = agora_iso()
        linhas = []
        for u in usuarios:
            uid = str(u.get("UserID", "")).strip()
            if not uid:
                continue
            num = lambda v: int(v) if str(v).lstrip("-").isdigit() else None
            linhas.append({
                "dispositivo_id": disp, "user_id": uid, "nome": u.get("UserName") or None,
                "tipo": num(u.get("UserType")), "situacao": num(u.get("UserStatus")),
                "autoridade": num(u.get("Authority")),
                "valido_de": u.get("ValidFrom") or None, "valido_ate": u.get("ValidTo") or None,
                "do_sistema": uid in gravados or uid in self.pessoas_por_codigo, "atualizado_em": agora,
            })
        self.sb.apagar("usuarios_aparelho", {"dispositivo_id": f"eq.{disp}"})
        for i in range(0, len(linhas), 500):
            self.sb.inserir("usuarios_aparelho", linhas[i:i + 500])
        self.sb.atualizar("dispositivos", {"id": f"eq.{disp}"}, {"lista_usuarios_em": agora})
        self.ultima_lista[disp] = time.time()
        log.info("Lista de usuários de %s publicada (%d)", ap.ip, len(linhas))
        return len(linhas)

    def listas_sempre(self):
        while True:
            for disp in self.aparelhos:
                if self.online.get(disp) and time.time() - self.ultima_lista.get(disp, 0) > LISTA_A_CADA_S:
                    try:
                        self.publicar_lista(disp)
                    except Exception as e:
                        log.warning("Não consegui ler a lista de usuários de %s: %s", self.aparelhos[disp].ip, e)
                        self.ultima_lista[disp] = time.time() - LISTA_A_CADA_S + 300  # tenta de novo em 5 min
            time.sleep(60)

    def nome_porta(self, disp):
        return self.nomes_portas.get(disp) or disp[:8]

    def iniciar_sip(self):
        sip = self.cfg.get("sip", {})
        if sip is False or (isinstance(sip, dict) and sip.get("ativo") is False):
            return
        porta = int(sip.get("porta", 5060)) if isinstance(sip, dict) else 5060
        try:
            servidor = ServidorSip(self, porta)
        except OSError as e:
            log.warning("Não consegui abrir o ramal da portaria na porta %d: %s", porta, e)
            return
        try:
            self.nomes_portas = {d["id"]: d["nome"] for d in self.sb.listar("dispositivos", {"select": "id,nome"})}
        except Exception:
            pass
        threading.Thread(target=servidor.rodar, daemon=True).start()

    # ---------- início ----------
    def rodar(self):
        log.info("Agente iniciado com %d aparelho(s)", len(self.aparelhos))
        threading.Thread(target=self.batimento, daemon=True).start()
        time.sleep(3)  # espera o primeiro batimento para saber quem está online
        threading.Thread(target=self.sincronizar_sempre, daemon=True).start()
        threading.Thread(target=self.atender_comandos, daemon=True).start()
        threading.Thread(target=self.listas_sempre, daemon=True).start()
        threading.Thread(target=self.recuperar_sempre, daemon=True).start()
        self.iniciar_sip()
        for disp, ap in self.aparelhos.items():
            threading.Thread(target=self.ouvir_eventos, args=(disp, ap), daemon=True).start()
        while True:
            time.sleep(3600)


def carregar_config():
    try:
        with open(ARQ_CONFIG, encoding="utf-8") as f:
            cfg = json.load(f)
    except FileNotFoundError:
        sys.exit("Não achei o config.json. Copie o config.exemplo.json para config.json e preencha.")
    except json.JSONDecodeError as e:
        sys.exit(f"O config.json tem um erro de digitação (linha {e.lineno}): {e.msg}")
    for campo in ("supabase_url", "supabase_service_key", "aparelhos"):
        if not cfg.get(campo) or "COLE" in str(cfg.get(campo)):
            sys.exit(f'Preencha "{campo}" no config.json.')
    return cfg


def testar(cfg):
    ok = True
    sb = Supabase(cfg["supabase_url"], cfg["supabase_service_key"])
    try:
        cadastrados = {d["id"]: d["nome"] for d in sb.listar("dispositivos", {"select": "id,nome"})}
        print(f"[OK] Supabase conectado ({len(cadastrados)} porta(s) no painel)")
    except Exception as e:
        print(f"[ERRO] Supabase: {e}")
        return False
    for a in cfg["aparelhos"]:
        nome = cadastrados.get(a["dispositivo_id"])
        if not nome:
            print(f"[ERRO] {a['ip']}: o dispositivo_id {a['dispositivo_id']} não existe no painel")
            ok = False
            continue
        try:
            versao = Facial(a["ip"], a.get("usuario", "admin"), a["senha"]).versao()
            print(f"[OK] {nome} ({a['ip']}) firmware {versao}")
        except ErroAparelho as e:
            print(f"[ERRO] {nome} ({a['ip']}): {e}")
            ok = False
    return ok


if __name__ == "__main__":
    config = carregar_config()
    if "--testar" in sys.argv:
        sys.exit(0 if testar(config) else 1)
    configurar_log()
    trava = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        trava.bind(("127.0.0.1", PORTA_TRAVA))
    except OSError:
        log.info("O agente já está rodando neste computador (início automático). Nada a fazer.")
        sys.exit(0)
    try:
        Agente(config).rodar()
    except KeyboardInterrupt:
        log.info("Agente encerrado")
