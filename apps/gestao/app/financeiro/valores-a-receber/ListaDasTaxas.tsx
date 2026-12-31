"use client";

/**
 * A aba "Taxas do cartão" (E30 PR 12) na LISTA PADRÃO (decisão 0042): as regras cadastradas, com as visões por maquininha (pela
 * regra do domínio, `naVisaoDaTaxa`), a busca, a taxa que vale hoje, o prazo e a situação; a linha abre a gaveta da taxa. O envio
 * de um cadastro que pode ter entrado aparece aqui, com "Conferir". O botão de cadastrar fica no topo da tela.
 */
import { Aviso, Botao } from "@erp/interface";
import {
  NOME_DA_VISAO_DAS_TAXAS,
  VISOES_DAS_TAXAS,
  naVisaoDaTaxa,
  nomeDaRegra,
  type TaxaCadastrada,
  type VisaoDasTaxas,
} from "@erp/dominio/valores-a-receber";
import { useState } from "react";
import { horaNaLoja } from "../../formatar";
import {
  AbasDeVisoes,
  achaNaBusca,
  BarraDaLista,
  BotaoColunas,
  BuscaDaLista,
  CartaoQueAbre,
  CartoesDaLista,
  colunasDaLista,
  EstadoDaLista,
  NomeQueAbre,
  ordenarLinhas,
  Paginacao,
  TabelaPadrao,
  usarCelular,
  usarPagina,
  usarPreferenciaDaLista,
  validadorDePreferencias,
  type ColunaDaLista,
  type PreferenciasDaLista,
} from "../../lista-padrao";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { alvoDeCadastrarTaxa } from "./FormularioDaTaxa";
import { dataCurta, SeloDaTaxa, textoDaVersao } from "./GavetaDaTaxa";

const ID_DA_LISTA = "taxas-do-cartao";
const PADRAO: PreferenciasDaLista<VisaoDasTaxas> = { visao: "todas", escondidas: [], ordem: null };
const validar = validadorDePreferencias(VISOES_DAS_TAXAS, PADRAO);

export function ListaDasTaxas({
  usuarioId,
  taxas,
  erro,
  podeGerenciar,
  formularioAberto,
  aberta,
  aoAbrir,
  aoConferirCadastro,
  aoTentarDeNovo,
}: {
  usuarioId: number;
  taxas: TaxaCadastrada[] | null;
  erro: string;
  podeGerenciar: boolean;
  formularioAberto: boolean;
  aberta: number | null;
  aoAbrir: (id: number) => void;
  aoConferirCadastro: () => void;
  aoTentarDeNovo: () => void;
}) {
  const [busca, setBusca] = useState("");
  const [prefs, setPrefs] = usarPreferenciaDaLista(`taxas-do-cartao.${usuarioId}`, PADRAO, validar);
  const celular = usarCelular();
  const visao = prefs.visao;
  const todas = taxas ?? [];
  const naBusca = (t: TaxaCadastrada) => achaNaBusca(busca, nomeDaRegra(t), t.ultima.empresa);
  const naAba = todas.filter((t) => naBusca(t) && naVisaoDaTaxa(t, visao));
  const rotuloDe = (t: TaxaCadastrada) => `Abrir a taxa ${nomeDaRegra(t)}`;
  const colunasTodas: ColunaDaLista<TaxaCadastrada>[] = [
    {
      id: "regra",
      titulo: "Regra",
      fixa: true,
      celula: (t) => <NomeQueAbre nome={nomeDaRegra(t)} rotulo={rotuloDe(t)} aoAbrir={() => aoAbrir(t.id)} detalhe={<SeloDaTaxa taxa={t} />} />,
      ordenar: (t) => nomeDaRegra(t),
    },
    { id: "empresa", titulo: "Empresa", celula: (t) => <span>{(t.valeHoje ?? t.ultima).empresa}</span>, ordenar: (t) => (t.valeHoje ?? t.ultima).empresa },
    {
      id: "hoje",
      titulo: "Hoje",
      celula: (t) => <span className="lp-numero">{t.valeHoje ? textoDaVersao(t.valeHoje) : "-"}</span>,
      ordenar: (t) => t.valeHoje?.taxaMilesimos ?? -1,
    },
    { id: "desde", titulo: "Vale a partir de", celula: (t) => <span className="lp-numero">{dataCurta((t.valeHoje ?? t.ultima).vigenteDesde)}</span>, ordenar: (t) => (t.valeHoje ?? t.ultima).vigenteDesde },
    { id: "versoes", titulo: "Versões", alinhar: "fim", celula: (t) => <span className="lp-numero">{t.versoes.length}</span>, ordenar: (t) => t.versoes.length },
  ];
  const { colunas, botaoColunas } = colunasDaLista(colunasTodas, prefs, setPrefs);
  const linhas = prefs.ordem ? ordenarLinhas(naAba, colunasTodas, prefs.ordem) : naAba;
  const { daPagina, paginacao } = usarPagina(linhas, `${visao}|${busca}|${JSON.stringify(prefs.ordem)}`, { inteira: celular });
  const pendente = !taxas || formularioAberto ? null : pendenciasDasContas.ler(usuarioId, alvoDeCadastrarTaxa);
  const vazio = !taxas
    ? null
    : todas.length === 0
      ? podeGerenciar
        ? "Nenhuma taxa cadastrada ainda. Toque em Cadastrar taxa: sem a taxa, as vendas no cartão aparecem como \"Taxa não cadastrada\"."
        : "Nenhuma taxa cadastrada ainda. Os sócios, o administrador e o financeiro cadastram."
      : linhas.length === 0
        ? busca.trim()
          ? `Nada encontrado para "${busca.trim()}".`
          : `Nenhuma taxa em "${NOME_DA_VISAO_DAS_TAXAS[visao]}".`
        : null;

  return (
    <div className="lp-tela">
      {pendente && (
        <Aviso tipo="atencao" data-testid="aviso-cadastro-pendente">
          O cadastro de taxa enviado às {horaNaLoja(new Date(pendente.em))} pode ter entrado.{" "}
          <Botao variante="secundario" onClick={aoConferirCadastro} data-testid="conferir-cadastro-pendente">
            Conferir
          </Botao>
        </Aviso>
      )}
      {taxas && (
        <>
          <BarraDaLista direita={!celular && <BotaoColunas {...botaoColunas} />}>
            <BuscaDaLista valor={busca} aoMudar={setBusca} rotulo="Buscar taxa" exemplo="Buscar, ex.: crédito" />
          </BarraDaLista>
          <AbasDeVisoes
            rotulo="Visões das taxas"
            controla={ID_DA_LISTA}
            atual={visao}
            aoEscolher={(v) => setPrefs({ ...prefs, visao: v as VisaoDasTaxas })}
            visoes={VISOES_DAS_TAXAS.map((v) => ({ id: v, nome: NOME_DA_VISAO_DAS_TAXAS[v], contagem: todas.filter((t) => naBusca(t) && naVisaoDaTaxa(t, v)).length }))}
          />
        </>
      )}
      <EstadoDaLista id={ID_DA_LISTA} carregando={!taxas && !erro} erro={erro} textoCarregando="Carregando as taxas…" aoTentarDeNovo={aoTentarDeNovo} vazio={vazio}>
        {celular ? (
          <CartoesDaLista
            rotulo="Taxas do cartão"
            id={ID_DA_LISTA}
            linhas={daPagina}
            chave={(t) => t.id}
            propsDaLinha={(t) => ({ "data-testid": `taxa-${t.id}` })}
            cartao={(t) => (
              <CartaoQueAbre titulo={nomeDaRegra(t)} rotulo={rotuloDe(t)} aoAbrir={() => aoAbrir(t.id)}>
                <span>{t.valeHoje ? `Hoje: ${textoDaVersao(t.valeHoje)}` : "Ainda não vale hoje"}</span>
                <span className="lp-suave">{(t.valeHoje ?? t.ultima).empresa}</span>
                <SeloDaTaxa taxa={t} />
              </CartaoQueAbre>
            )}
          />
        ) : (
          <div className="lp-lista">
            <TabelaPadrao
              rotulo="Taxas do cartão"
              id={ID_DA_LISTA}
              colunas={colunas}
              linhas={daPagina}
              chave={(t) => t.id}
              ordem={prefs.ordem}
              aoOrdenar={(o) => setPrefs({ ...prefs, ordem: o })}
              aoAbrir={(t) => aoAbrir(t.id)}
              linhaAberta={aberta}
              propsDaLinha={(t) => ({ "data-testid": `taxa-${t.id}` })}
            />
            <Paginacao {...paginacao} nome={["taxa", "taxas"]} />
          </div>
        )}
      </EstadoDaLista>
    </div>
  );
}
