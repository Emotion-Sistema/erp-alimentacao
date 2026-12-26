"use client";

/**
 * Seção Aparelhos (decisão 0075; skill tela-da-gestao, modelo "configurações num lugar só" com gaveta): os aparelhos
 * liberados para entrar na gestão. Só chega aqui quem gerencia os aparelhos (`aparelhos.gerenciar`: sócios, administrador e
 * programador); o servidor confere de novo em cada rota.
 * - "Exigir aparelho liberado": a chave do portão, com a palavra (Ligado, Em preparação). Ligar só de um aparelho liberado;
 *   desligar pede o motivo e o código do aplicativo autenticador na hora.
 * - Em preparação: "Liberar este aparelho" (o celular do sócio não lê a própria tela).
 * - "Liberar um aparelho novo": a gaveta do QR de 2 minutos (LiberarAparelhoNovo).
 * - A lista: nome, situação com a palavra, quem liberou e quando, a última entrada e de quem, "Este aparelho". Revogar
 *   pergunta antes, com o motivo; revogar o próprio aparelho avisa que a sessão acaba.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Botao, SeloDeSituacao } from "@erp/interface";
import type { AparelhoDaLista, PortaoDosAparelhos } from "@erp/dominio/aparelhos";
import { chamar } from "../chamar";
import { Campo } from "../Campo";
import { formatarDataHora } from "../formatar";
import { BotaoLiberarAparelhoNovo } from "../LiberarAparelhoNovo";
import { Bloco, ErroDaLeitura } from "./contexto";
import { usarOrdemDasLeituras } from "@erp/interface/usar-ordem-das-leituras";

/** A lista é lida de novo a cada minuto. */
const RELER_A_CADA_MS = 60_000;

type Lista = { portao: PortaoDosAparelhos; aparelhos: AparelhoDaLista[] };
type Mensagem = { tipo: "sucesso" | "perigo" | "atencao"; texto: string } | null;

const POR_ONDE: Readonly<Record<AparelhoDaLista["via"], string>> = {
  qr: "pelo QR",
  este_aparelho: "no próprio aparelho, em preparação",
  servidor: "pelo terminal do servidor",
};

export function Aparelhos() {
  const [lista, setLista] = useState<Lista | null>(null);
  const [erroLeitura, setErroLeitura] = useState("");
  const [mensagem, setMensagem] = useState<Mensagem>(null);

  const novaLeitura = usarOrdemDasLeituras();
  const carregar = useCallback(async () => {
    const vale = novaLeitura();
    setErroLeitura("");
    const r = await chamar<Lista>("/api/aparelhos");
    if (!vale()) return;
    if (r.ok && r.dados) setLista(r.dados);
    else setErroLeitura(r.mensagem);
  }, [novaLeitura]);
  // Lida de novo a cada minuto (a última entrada e as sessões abertas andam sem recarregar a página), como os Totens.
  useEffect(() => {
    void carregar();
    const t = window.setInterval(() => void carregar(), RELER_A_CADA_MS);
    return () => window.clearInterval(t);
  }, [carregar]);

  const valendo = lista?.aparelhos.filter((a) => !a.revogadoEm) ?? [];
  const revogados = lista?.aparelhos.filter((a) => a.revogadoEm) ?? [];
  const esteLiberado = valendo.some((a) => a.esteAparelho);

  return (
    <>
      <Bloco
        id="aparelhos-portao"
        titulo="Exigir aparelho liberado"
        explicacao="Quando ligado, só entra na gestão quem está num aparelho liberado. Senha vazada sozinha não entra. Antes de ligar, libere o seu aparelho e os da loja."
      >
        <div aria-live="polite">{mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}</div>
        {erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} testid="erro-dos-aparelhos" />}
        {!lista ? (
          !erroLeitura && <p className="cfg-carregando">Carregando...</p>
        ) : (
          <Portao lista={lista} esteLiberado={esteLiberado} aoMudar={(m) => (setMensagem(m), void carregar())} />
        )}
      </Bloco>
      <Bloco
        id="aparelhos"
        titulo="Aparelhos liberados"
        explicacao="Cada aparelho liberado leu o QR de um sócio, do administrador ou do programador. Nele, cada pessoa entra com o próprio usuário e senha. Revogar tira o acesso na hora."
        largo
        acao={<BotaoLiberarAparelhoNovo aoFechar={() => void carregar()} />}
      >
        {lista && !lista.portao.exigir && !esteLiberado && <LiberarEste aoLiberar={(m) => (setMensagem(m), void carregar())} />}
        {lista &&
          (valendo.length === 0 ? (
            <p className="hor-vazio" data-testid="aparelhos-vazio">
              Nenhum aparelho liberado ainda. Comece por Liberar este aparelho e depois libere os da loja com o QR.
            </p>
          ) : (
            <ul className="cfg-linhas cfg-linhas--cartoes" data-testid="lista-de-aparelhos">
              {valendo.map((a) => (
                <LinhaDoAparelho key={a.id} a={a} aoRevogar={(m) => (setMensagem(m), void carregar())} />
              ))}
            </ul>
          ))}
        {revogados.length > 0 && (
          <details className="cfg-totens-revogados" data-testid="aparelhos-revogados">
            <summary>Aparelhos revogados ({revogados.length})</summary>
            <ul className="cfg-linhas">
              {revogados.map((a) => (
                <li key={a.id} className="cfg-estacao">
                  <p className="cfg-estacao__nome">
                    {a.nome} <SeloDeSituacao situacao="inativo">Revogado</SeloDeSituacao>
                  </p>
                  <p className="cfg-nota">
                    Revogado por {a.revogadoPor} em {formatarDataHora(a.revogadoEm!)}
                    {a.motivo ? ` (motivo: ${a.motivo})` : ""}. Tinha sido liberado por {a.liberadoPor} em {formatarDataHora(a.liberadoEm)}.
                  </p>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Bloco>
    </>
  );
}

function Portao({ lista, esteLiberado, aoMudar }: { lista: Lista; esteLiberado: boolean; aoMudar: (m: Mensagem) => void }) {
  const [desligando, setDesligando] = useState(false);
  const [motivo, setMotivo] = useState("");
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);
  const p = lista.portao;

  async function ligar() {
    setErro("");
    setGravando(true);
    const r = await chamar<{ sessoesEncerradas: number }>("/api/aparelhos/portao", "POST", { exigir: true });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    const n = r.dados?.sessoesEncerradas ?? 0;
    aoMudar({ tipo: "sucesso", texto: `"Exigir aparelho liberado" ligado.${n > 0 ? ` ${n} ${n === 1 ? "sessão aberta fora de aparelho liberado foi encerrada" : "sessões abertas fora de aparelho liberado foram encerradas"}.` : ""}` });
  }

  async function desligar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    if (motivo.trim().length < 3) return setErro("Diga por que está desligando (ex.: troca de todos os aparelhos).");
    setGravando(true);
    const r = await chamar("/api/aparelhos/portao", "POST", { exigir: false, motivo: motivo.trim(), codigo: codigo.replace(/\s/g, "") });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    setDesligando(false);
    setMotivo("");
    setCodigo("");
    aoMudar({ tipo: "atencao", texto: '"Exigir aparelho liberado" desligado. Qualquer aparelho volta a entrar só com a senha. Os sócios receberam um aviso.' });
  }

  return (
    <div className="apl-portao" data-testid="portao-dos-aparelhos">
      <p className="cfg-estacao__nome">
        {p.exigir ? (
          <SeloDeSituacao situacao="ok" data-testid="portao-ligado">
            Ligado
          </SeloDeSituacao>
        ) : (
          <SeloDeSituacao situacao="atencao" data-testid="portao-desligado">
            Em preparação (desligado)
          </SeloDeSituacao>
        )}
      </p>
      <p className="cfg-nota">
        {p.mudadoPor ? `Mudado por ${p.mudadoPor} em ${formatarDataHora(p.mudadoEm)} (${p.motivo}).` : "Ainda não foi ligado."}
      </p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      {!p.exigir ? (
        <>
          {!esteLiberado && <p className="cfg-nota">Para ligar, libere antes este aparelho (logo abaixo): quem liga não pode ficar de fora.</p>}
          <div className="cfg-botoes">
            <Botao variante="secundario" disabled={gravando || !esteLiberado} onClick={() => void ligar()} data-testid="ligar-portao">
              {gravando ? "Ligando..." : "Ligar"}
            </Botao>
          </div>
        </>
      ) : desligando ? (
        <form className="hor-form" noValidate onSubmit={(e) => void desligar(e)} data-testid="form-desligar-portao">
          <Aviso tipo="atencao">Desligado, qualquer aparelho entra só com a senha. Os sócios recebem um aviso urgente.</Aviso>
          <Campo
            rotulo="Por que desligar"
            explicacao="Fica registrado com o seu nome e a hora."
            exemplo="Troca de todos os aparelhos da loja."
            name="motivo"
            maxLength={200}
            required
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            data-testid="motivo-desligar"
          />
          <Campo
            rotulo="Código do aplicativo autenticador"
            explicacao="Os 6 números que o aplicativo mostra agora. Desligar pede o código de novo, na hora."
            exemplo="123456"
            name="codigo"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            required
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
            data-testid="codigo-desligar"
          />
          <div className="cfg-botoes">
            <Botao type="submit" variante="perigo" disabled={gravando} data-testid="confirmar-desligar-portao">
              {gravando ? "Desligando..." : "Desligar"}
            </Botao>
            <Botao type="button" variante="secundario" onClick={() => (setDesligando(false), setErro(""))}>
              Cancelar
            </Botao>
          </div>
        </form>
      ) : (
        <div className="cfg-botoes">
          <Botao variante="secundario" onClick={() => setDesligando(true)} data-testid="desligar-portao">
            Desligar
          </Botao>
        </div>
      )}
    </div>
  );
}

function LiberarEste({ aoLiberar }: { aoLiberar: (m: Mensagem) => void }) {
  const [nome, setNome] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);

  async function liberar(e: React.FormEvent) {
    e.preventDefault();
    if (nome.trim().length < 2) return setErro("Dê um nome a este aparelho, com pelo menos 2 letras (ex.: Celular da Maria).");
    setErro("");
    setGravando(true);
    const r = await chamar<{ nome: string }>("/api/aparelho/este", "POST", { nome: nome.trim() });
    setGravando(false);
    if (!r.ok) return setErro(r.mensagem);
    setNome("");
    aoLiberar({ tipo: "sucesso", texto: `Este aparelho foi liberado como "${r.dados?.nome}".` });
  }

  return (
    <form className="hor-form apl-este" noValidate onSubmit={(e) => void liberar(e)} data-testid="form-liberar-este">
      <p className="cfg-nota">Este aparelho ainda não está liberado. Enquanto &quot;Exigir aparelho liberado&quot; está desligado, você libera o aparelho em que está, sem QR.</p>
      {erro && <Aviso tipo="perigo">{erro}</Aviso>}
      <Campo
        rotulo="Nome deste aparelho"
        explicacao="O nome que aparece na lista e nos avisos."
        exemplo="Celular da Maria."
        name="nome"
        autoComplete="off"
        maxLength={40}
        required
        value={nome}
        onChange={(e) => setNome(e.target.value)}
        data-testid="nome-deste-aparelho"
      />
      <div className="cfg-botoes">
        <Botao type="submit" variante="secundario" disabled={gravando} data-testid="liberar-este-aparelho">
          {gravando ? "Liberando..." : "Liberar este aparelho"}
        </Botao>
      </div>
    </form>
  );
}

function LinhaDoAparelho({ a, aoRevogar }: { a: AparelhoDaLista; aoRevogar: (m: Mensagem) => void }) {
  const [revogando, setRevogando] = useState(false);
  // O servidor pediu confirmação (é o aparelho desta sessão; revisão do PR 616, L3): o aviso dele e o botão de confirmar.
  const [confirmar, setConfirmar] = useState<string | null>(null);
  const [motivo, setMotivo] = useState("");
  const [erro, setErro] = useState("");
  const [gravando, setGravando] = useState(false);

  async function revogar(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    if (motivo.trim().length < 3) return setErro("Diga por que está revogando (ex.: celular perdido).");
    setGravando(true);
    // O próprio aparelho: a confirmação é esta mesma (o aviso acima do botão diz que a sessão acaba). Se o servidor ainda pedir
    // confirmação (a sessão é deste aparelho por outro caminho), o aviso dele aparece e o botão reenvia com a confirmação.
    const confirmado = a.esteAparelho || confirmar !== null;
    const r = await chamar<{ sessoesEncerradas: number; dados?: { confirmar?: boolean } }>(`/api/aparelhos/${a.id}/revogar`, "POST", {
      motivo: motivo.trim(),
      ...(confirmado ? { confirmado: true } : {}),
    });
    setGravando(false);
    if (!r.ok) {
      if (r.dados?.dados?.confirmar && !confirmado) return setConfirmar(r.mensagem);
      return setErro(r.mensagem);
    }
    // O aparelho desta tela: volta para a entrada. Os outros (mesmo o confirmado pelo aviso do servidor): a mensagem, e a
    // próxima leitura leva à entrada se a sessão desta tela tiver caído junto.
    if (a.esteAparelho) {
      window.location.assign("/entrar");
      return;
    }
    const n = r.dados?.sessoesEncerradas ?? 0;
    aoRevogar({ tipo: "sucesso", texto: `${a.nome} foi revogado.${n > 0 ? ` ${n} ${n === 1 ? "sessão aberta nele foi encerrada" : "sessões abertas nele foram encerradas"}.` : ""}` });
  }

  return (
    <li className="cfg-estacao" data-testid={`aparelho-${a.nome}`}>
      <p className="cfg-estacao__nome">
        {a.nome} <SeloDeSituacao situacao="ok">Liberado</SeloDeSituacao>
        {a.esteAparelho && (
          <>
            {" "}
            <SeloDeSituacao situacao="info">Este aparelho</SeloDeSituacao>
          </>
        )}
      </p>
      <p className="cfg-nota">
        Liberado por {a.liberadoPor} em {formatarDataHora(a.liberadoEm)}, {POR_ONDE[a.via]}.
        {a.ultimaEntradaEm ? ` Última entrada: ${a.ultimaPessoa} em ${formatarDataHora(a.ultimaEntradaEm)}.` : " Ninguém entrou nele ainda."}
        {a.sessoesAbertas > 0 && ` ${a.sessoesAbertas} ${a.sessoesAbertas === 1 ? "sessão aberta" : "sessões abertas"} agora.`}
      </p>
      {revogando ? (
        <form className="hor-form" noValidate onSubmit={(e) => void revogar(e)} data-testid={`form-revogar-${a.id}`}>
          <Aviso tipo="atencao">
            {a.esteAparelho
              ? `Este é o aparelho em que você está. Revogar encerra a sua sessão agora, e ${a.nome} não entra mais. Para usá-lo de novo, será preciso um QR novo.`
              : `Revogar ${a.nome} tira o acesso na hora: quem estiver nele sai, e ele não entra mais. Para usá-lo de novo, será preciso um QR novo.`}
          </Aviso>
          {confirmar && (
            <Aviso tipo="atencao" data-testid={`confirmar-proprio-${a.id}`}>
              {confirmar}
            </Aviso>
          )}
          {erro && <Aviso tipo="perigo">{erro}</Aviso>}
          <Campo
            rotulo="Por que revogar"
            explicacao="Fica registrado com o seu nome e a hora."
            exemplo="Celular perdido."
            name="motivo"
            maxLength={200}
            required
            value={motivo}
            onChange={(e) => setMotivo(e.target.value)}
            data-testid={`motivo-revogar-${a.id}`}
          />
          <div className="cfg-botoes">
            <Botao type="submit" variante="perigo" disabled={gravando} data-testid={`confirmar-revogar-${a.id}`}>
              {gravando ? "Revogando..." : confirmar ? `Confirmo: revogar ${a.nome}` : `Sim, revogar ${a.nome}`}
            </Botao>
            <Botao type="button" variante="secundario" onClick={() => (setRevogando(false), setErro(""), setConfirmar(null))}>
              Cancelar
            </Botao>
          </div>
        </form>
      ) : (
        <div className="cfg-botoes">
          <Botao variante="secundario" onClick={() => setRevogando(true)} data-testid={`revogar-aparelho-${a.id}`}>
            Revogar
          </Botao>
        </div>
      )}
    </li>
  );
}
