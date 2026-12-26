"use client";

/**
 * Seção Motoboys: o pagamento dos motoboys (E29 parte 3, decisão 0073; RC-14), nas Configurações num lugar só (decisão
 * 0042, parte 8). Lê e grava em /api/motoboys/regra (motoboys.regra_pagamento: só os sócios e o programador; o servidor
 * confere de novo).
 *
 * H19 (respondida em 24/12/2026): quanto o motoboy recebe é decidido pelos sócios, aqui. A tela só oferece os formatos (valor fixo por entrega,
 * valor por bairro, diária) e nasce "A definir", sem nenhum valor preenchido. Cada salvar é uma versão nova que vale desde
 * aquele instante; as prestações já fechadas guardam a versão que usaram. Dinheiro digitado em reais e enviado em centavos
 * inteiros (a conversão é exata, por texto).
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, SeloDeSituacao } from "@erp/interface";
import { reais } from "@erp/dominio/caixa";
import { descreverRegra, FORMATOS_DA_REGRA, NOME_DO_FORMATO, type FormatoDaRegra, type TelaDaRegraDoMotoboy } from "@erp/dominio/entregas-prestacao";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { Campo, Selecao } from "../Campo";
import { formatarDataHora, reaisNoCampo } from "../formatar";
import { Bloco, ErroDaLeitura, usarAvisoRapido, usarPendencia } from "./contexto";

type Formulario = { formato: FormatoDaRegra; porEntrega: string; diaria: string; contaNaoEntregue: "" | "sim" | "nao"; bairros: Record<number, string> };

const emTexto = (c: number | null) => (c === null ? "" : reaisNoCampo(c));
const doServidor = (t: TelaDaRegraDoMotoboy): Formulario => ({
  formato: t.vigente.formato,
  porEntrega: emTexto(t.vigente.porEntregaCentavos),
  diaria: emTexto(t.vigente.diariaCentavos),
  contaNaoEntregue: t.vigente.contaNaoEntregue === null ? "" : t.vigente.contaNaoEntregue ? "sim" : "nao",
  bairros: Object.fromEntries(t.vigente.bairros.map((b) => [b.bairroId, emTexto(b.valorCentavos)])),
});

/** Texto em reais para centavos (exato, por texto); vazio vira nulo; o que não é valor vai como veio (o servidor explica). */
const centavos = (v: string): number | null | string => {
  const t = v.trim();
  if (!t) return null;
  return centavosDoTexto(t) ?? t;
};

export function PagamentoDosMotoboys() {
  const [dados, setDados] = useState<TelaDaRegraDoMotoboy | null>(null);
  const [form, setForm] = useState<Formulario | null>(null);
  const [erroGeral, setErroGeral] = useState("");
  const [erro, setErro] = useState("");
  const avisar = usarAvisoRapido();

  const aplicar = useCallback((t: TelaDaRegraDoMotoboy) => {
    setDados(t);
    setForm(doServidor(t));
    setErro("");
  }, []);
  const carregar = useCallback(
    async (vivo: () => boolean = () => true) => {
      setErroGeral("");
      const r = await chamar<TelaDaRegraDoMotoboy>("/api/motoboys/regra");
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
    if (!form || !dados) return false;
    const conta = form.contaNaoEntregue === "" ? null : form.contaNaoEntregue === "sim";
    const corpo =
      form.formato === "a_definir"
        ? { formato: "a_definir" }
        : form.formato === "por_entrega"
          ? { formato: "por_entrega", porEntregaCentavos: centavos(form.porEntrega), contaNaoEntregue: conta }
          : form.formato === "diaria"
            ? { formato: "diaria", diariaCentavos: centavos(form.diaria) }
            : {
                formato: "por_bairro",
                contaNaoEntregue: conta,
                bairros: dados.bairros.filter((b) => (form.bairros[b.bairroId] ?? "").trim()).map((b) => ({ bairroId: b.bairroId, valorCentavos: centavos(form.bairros[b.bairroId]!) })),
              };
    const r = await chamar<TelaDaRegraDoMotoboy>("/api/motoboys/regra", "POST", corpo);
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return false;
    }
    aplicar(r.dados);
    avisar(`Pagamento dos motoboys salvo: ${descreverRegra(r.dados.vigente)}. Vale a partir de agora.`);
    return true;
  }
  usarPendencia("motoboys-regra", "Pagamento dos motoboys", mudou, salvar, () => dados && aplicar(dados));

  if (erroGeral) return <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} testid="motoboys-regra-erro" />;
  if (!dados || !form) return <p className="cfg-carregando">Carregando o pagamento dos motoboys...</p>;
  const mudar = (m: Partial<Formulario>) => setForm((f) => (f ? { ...f, ...m } : f));
  const ativos = dados.bairros.filter((b) => b.ativo);
  const vigente = dados.vigente;
  const escolhaDaNaoEntregue = (
    <Selecao
      rotulo="A tentativa não entregue conta?"
      explicacao="Quando o motoboy saiu e voltou sem entregar (cliente ausente, endereço errado) ou o pedido foi cancelado com ele na rua."
      exemplo="Escolha Sim ou Não: não vem marcado."
      opcoes={[
        { valor: "", texto: "Escolha" },
        { valor: "sim", texto: "Sim, também conta" },
        { valor: "nao", texto: "Não, só a entregue conta" },
      ]}
      value={form.contaNaoEntregue}
      onChange={(e) => mudar({ contaNaoEntregue: e.target.value as Formulario["contaNaoEntregue"] })}
      data-testid="motoboys-regra-nao-entregue"
    />
  );

  return (
    <>
      <Bloco
        id="motoboys-regra-vigente"
        titulo="Quanto o motoboy recebe"
        explicacao="Vale para as prestações de contas fechadas a partir de agora. Enquanto estiver a definir, a prestação mostra as entregas, mas o valor fica a definir e nada vai para o financeiro."
      >
        <p className="cfg-fiscal__valor" data-testid="motoboys-regra-vigente">
          <SeloDeSituacao situacao={vigente.formato === "a_definir" ? "atencao" : "ok"}>{vigente.formato === "a_definir" ? "A definir" : "Definida"}</SeloDeSituacao> {descreverRegra(vigente)}
        </p>
      </Bloco>
      <Bloco id="motoboys-regra-formato" titulo="Formato" explicacao="Os formatos são só opções. O valor e a forma são decisão dos sócios: nenhum vem preenchido." erro={erro}>
        <Selecao
          rotulo="Como o motoboy recebe"
          explicacao="Valor fixo por entrega, um valor para cada bairro, ou uma diária por dia trabalhado."
          exemplo="A definir, até os sócios decidirem."
          opcoes={FORMATOS_DA_REGRA.map((f) => ({ valor: f, texto: NOME_DO_FORMATO[f] }))}
          value={form.formato}
          onChange={(e) => mudar({ formato: e.target.value as FormatoDaRegra })}
          data-testid="motoboys-regra-formato"
        />
        {form.formato === "por_entrega" && (
          <div className="cfg-fiscal__par">
            <Campo
              rotulo="Valor por entrega (R$)"
              explicacao="O que a casa paga ao motoboy por entrega feita."
              exemplo="O valor que os sócios decidirem"
              inputMode="decimal"
              prefixo="R$"
              value={form.porEntrega}
              onChange={(e) => mudar({ porEntrega: e.target.value })}
              data-testid="motoboys-regra-por-entrega"
            />
            {escolhaDaNaoEntregue}
          </div>
        )}
        {form.formato === "diaria" && (
          <Campo
            rotulo="Diária (R$)"
            explicacao="Uma por dia trabalhado: entra na primeira prestação de contas do dia."
            exemplo="O valor que os sócios decidirem"
            inputMode="decimal"
            prefixo="R$"
            value={form.diaria}
            onChange={(e) => mudar({ diaria: e.target.value })}
            data-testid="motoboys-regra-diaria"
          />
        )}
        {form.formato === "por_bairro" && (
          <>
            {escolhaDaNaoEntregue}
            {ativos.length === 0 && <Aviso tipo="info">Nenhum bairro ativo na área de entrega. Cadastre os bairros na seção Loja online.</Aviso>}
            <div className="cfg-fiscal__par" data-testid="motoboys-regra-bairros">
              {ativos.map((b) => (
                <Campo
                  key={b.bairroId}
                  rotulo={`${b.nome} (R$)`}
                  explicacao="O que a casa paga por entrega neste bairro. Todo bairro ativo precisa de valor."
                  exemplo="O valor que os sócios decidirem"
                  inputMode="decimal"
                  prefixo="R$"
                  value={form.bairros[b.bairroId] ?? ""}
                  onChange={(e) => mudar({ bairros: { ...form.bairros, [b.bairroId]: e.target.value } })}
                  data-testid={`motoboys-regra-bairro-${b.bairroId}`}
                />
              ))}
            </div>
          </>
        )}
      </Bloco>
      <Bloco id="motoboys-regra-historico" titulo="Histórico" explicacao="Cada salvar é uma versão nova, com quem salvou e quando. Nada se apaga.">
        {dados.historico.length === 0 ? (
          <p className="lp-suave" data-testid="motoboys-regra-sem-historico">
            Nenhuma versão ainda: a regra nasceu a definir.
          </p>
        ) : (
          <ul className="cfg-motoboys__historico" data-testid="motoboys-regra-historico">
            {dados.historico.map((h) => (
              <li key={h.versaoId}>
                <strong>{h.descricao}</strong>
                <span className="lp-suave">
                  {" "}
                  por {h.por} em {h.em ? formatarDataHora(h.em) : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Bloco>
    </>
  );
}
