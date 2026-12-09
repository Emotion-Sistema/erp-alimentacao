"use client";

/**
 * Seção Nota fiscal (E20 parte 1, decisão 0048): a configuração fiscal da loja, nas Configurações num lugar só (decisão
 * 0042, parte 8). Lê em GET /api/fiscal/config (fiscal.ver) e grava tudo de uma vez em POST /api/fiscal/config
 * (fiscal.configurar: sócios e administrador; o servidor confere de novo).
 * Nada aqui é regra fiscal: regime, série, último número e prazo de cancelamento vêm do dono e do contador ("a definir").
 * O ambiente fica travado em homologação (o banco recusa outro) e o emissor é o que o servidor liga (hoje, só o de
 * simulação, nunca em produção).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, SeloDeSituacao } from "@erp/interface";
import { AVISO_DA_SIMULACAO, NOME_DA_NUMERACAO, NOME_DO_REGIME, NUMERACOES, REGIMES, type Numeracao, type Regime, type TelaDaConfigFiscal } from "@erp/dominio/fiscal";
import { chamar } from "../chamar";
import { Campo, Marcador, Selecao } from "../Campo";
import { formatarDataHora } from "../formatar";
import { Bloco, ErroDaLeitura, usarPendencia } from "./contexto";

type Formulario = { emissaoLigada: boolean; regime: Regime; numeracao: Numeracao; serie: string; ultimoNumero: string; prazo: string };

const doServidor = (t: TelaDaConfigFiscal): Formulario => ({
  emissaoLigada: t.config.emissaoLigada,
  regime: t.config.regime,
  numeracao: t.config.numeracao,
  serie: t.config.serie === null ? "" : String(t.config.serie),
  ultimoNumero: t.config.ultimoNumero === null ? "" : String(t.config.ultimoNumero),
  prazo: t.config.prazoCancelamentoMinutos === null ? "" : String(t.config.prazoCancelamentoMinutos),
});

/** Texto digitado: vazio vira nulo; número inteiro vira número; o resto vai como veio (o servidor explica o erro). */
const numero = (v: string): number | null | string => {
  const t = v.trim();
  if (!t) return null;
  return /^[0-9]{1,10}$/.test(t) ? Number(t) : t;
};

export function SecaoFiscal() {
  const [dados, setDados] = useState<TelaDaConfigFiscal | null>(null);
  const [form, setForm] = useState<Formulario | null>(null);
  const [erroGeral, setErroGeral] = useState("");
  const [erro, setErro] = useState("");

  const aplicar = useCallback((t: TelaDaConfigFiscal) => {
    setDados(t);
    setForm(doServidor(t));
    setErro("");
  }, []);
  const carregar = useCallback(
    async (vivo: () => boolean = () => true) => {
      setErroGeral("");
      const r = await chamar<TelaDaConfigFiscal>("/api/fiscal/config");
      if (!vivo()) return;
      if (r.ok && r.dados) aplicar(r.dados);
      else setErroGeral(r.mensagem);
    },
    [aplicar],
  );
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  const mudou = !!dados && !!form && JSON.stringify(form) !== JSON.stringify(doServidor(dados));
  async function salvar(): Promise<boolean> {
    if (!form) return false;
    const r = await chamar<TelaDaConfigFiscal>("/api/fiscal/config", "POST", {
      emissaoLigada: form.emissaoLigada,
      regime: form.regime,
      numeracao: form.numeracao,
      serie: form.numeracao === "sistema" ? numero(form.serie) : null,
      ultimoNumero: form.numeracao === "sistema" ? numero(form.ultimoNumero) : null,
      prazoCancelamentoMinutos: numero(form.prazo),
    });
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return false;
    }
    aplicar(r.dados);
    return true;
  }
  usarPendencia("fiscal-config", "Nota fiscal", mudou, salvar, () => dados && aplicar(dados));

  if (erroGeral) return <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} />;
  if (!dados || !form) return <p className="cfg-carregando">Carregando a configuração fiscal...</p>;
  const pode = dados.podeMudar;
  const mudar = (m: Partial<Formulario>) => setForm((f) => (f ? { ...f, ...m } : f));

  return (
    <>
      <Bloco id="fiscal-emissor" titulo="Emissor da nota" explicacao="Quem emite a nota para o sistema. Escolhido com o contador; os acessos ficam no cofre do servidor, nunca aqui.">
        <p className="cfg-fiscal__valor" data-testid="fiscal-emissor">
          {dados.emissor ? (
            <>
              <SeloDeSituacao situacao={dados.emissor.simulacao ? "atencao" : "ok"}>{dados.emissor.simulacao ? "Simulação" : "Ligado"}</SeloDeSituacao>{" "}
              {dados.emissor.simulacao ? AVISO_DA_SIMULACAO : `Emissor: ${dados.emissor.nome}.`}
            </>
          ) : (
            <>
              <SeloDeSituacao situacao="inativo">A definir</SeloDeSituacao> Nenhum emissor ligado neste servidor (a definir com o contador). As notas pedidas ficam pendentes.
            </>
          )}
        </p>
      </Bloco>
      <Bloco id="fiscal-ambiente" titulo="Ambiente" explicacao="Homologação é o ambiente de testes do emissor. Fica travado até o contador aprovar e o responsável mandar publicar.">
        <p className="cfg-fiscal__valor" data-testid="fiscal-ambiente">
          <SeloDeSituacao situacao="info">Homologação</SeloDeSituacao> Notas de teste, sem valor fiscal.
        </p>
      </Bloco>
      <Bloco id="fiscal-emissao" titulo="Emitir nota no Pago" explicacao="Ligada: cada conta paga pede a nota sozinha. Desligada: o Pago não pede nota (e nada fica para depois).">
        <Marcador
          rotulo="Emitir a nota quando a conta é paga"
          explicacao="Cada conta paga (no caixa ou pelo Pix do banco) pede a nota uma vez só."
          exemplo="Ligada: a mesa 4 paga e a nota vai para o emissor."
          checked={form.emissaoLigada}
          disabled={!pode}
          onChange={(e) => mudar({ emissaoLigada: e.target.checked })}
          data-testid="fiscal-ligada"
        />
      </Bloco>
      <Bloco id="fiscal-regime" titulo="Regime tributário" explicacao="O regime da empresa. A definir com o contador: o sistema não presume nenhum.">
        <Selecao
          rotulo="Regime"
          explicacao="O contador diz qual é. Enquanto não disser, deixe a definir."
          exemplo="A definir com o contador."
          opcoes={REGIMES.map((r) => ({ valor: r, texto: NOME_DO_REGIME[r] }))}
          value={form.regime}
          disabled={!pode}
          onChange={(e) => mudar({ regime: e.target.value as Regime })}
          data-testid="fiscal-regime"
        />
      </Bloco>
      <Bloco
        id="fiscal-numeracao"
        titulo="Numeração e série"
        explicacao="Quem dá o número da nota. Com o sistema numerando, a série e o último número usado hoje vêm do dono; o sistema nunca pula nem repete número."
        erro={erro}
      >
        <Selecao
          rotulo="Quem numera"
          explicacao="O emissor devolve o número, ou o sistema dá o número seguinte da série."
          exemplo="O emissor numera."
          opcoes={NUMERACOES.map((x) => ({ valor: x, texto: NOME_DA_NUMERACAO[x] }))}
          value={form.numeracao}
          disabled={!pode}
          onChange={(e) => mudar({ numeracao: e.target.value as Numeracao })}
          data-testid="fiscal-numeracao"
        />
        {form.numeracao === "sistema" && (
          <div className="cfg-fiscal__par">
            <Campo
              rotulo="Série"
              explicacao="A série das notas da loja (vem do dono e do contador)."
              exemplo="1"
              inputMode="numeric"
              maxLength={6}
              value={form.serie}
              disabled={!pode}
              onChange={(e) => mudar({ serie: e.target.value })}
              data-testid="fiscal-serie"
            />
            <Campo
              rotulo="Último número usado hoje"
              explicacao="O número da última nota emitida fora do sistema. Depois que o sistema numerar a série, não muda mais."
              exemplo="1520"
              inputMode="numeric"
              maxLength={9}
              value={form.ultimoNumero}
              disabled={!pode || (dados.serieUsada && form.serie === String(dados.config.serie ?? ""))}
              onChange={(e) => mudar({ ultimoNumero: e.target.value })}
              data-testid="fiscal-ultimo-numero"
            />
          </div>
        )}
        {form.numeracao === "sistema" && dados.proximoNumero !== null && form.serie === String(dados.config.serie ?? "") && (
          <p className="lp-suave" data-testid="fiscal-proximo">
            Próxima nota: série {dados.config.serie}, número {dados.proximoNumero}.
          </p>
        )}
      </Bloco>
      <Bloco id="fiscal-prazo" titulo="Prazo para cancelar" explicacao="Quantos minutos depois de autorizada uma nota ainda pode ser cancelada. A definir com o contador: vazio, o sistema não cancela.">
        <Campo
          rotulo="Prazo para cancelar (minutos)"
          explicacao="Vazio: a definir com o contador (o botão Cancelar não aparece)."
          exemplo="Vazio até o contador dizer."
          inputMode="numeric"
          maxLength={6}
          value={form.prazo}
          disabled={!pode}
          onChange={(e) => mudar({ prazo: e.target.value })}
          data-testid="fiscal-prazo"
        />
      </Bloco>
      {!pode && <Aviso tipo="info">Só os sócios e o administrador mudam a configuração fiscal.</Aviso>}
      {dados.config.por && dados.config.em && (
        <p className="lp-suave cfg-fiscal__quem" data-testid="fiscal-quem">
          Mudado por último por {dados.config.por} em {formatarDataHora(dados.config.em)}.
        </p>
      )}
    </>
  );
}
