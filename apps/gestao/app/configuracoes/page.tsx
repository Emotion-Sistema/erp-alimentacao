import { ACOES_DAS_CONFIGURACOES, ehSecao, ehTelaDeConfiguracao, pode, SECOES_DE_CONFIGURACOES, secaoDaTela, secoesDoCargo, TELAS_DE_CONFIGURACAO } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { TelaDeConfiguracoes } from "./TelaDeConfiguracoes";

export const dynamic = "force-dynamic";

type Busca = { secao?: string | string[]; tela?: string | string[] };
const um = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Configurações num lugar só (decisão 0042, parte 8). Abre para quem tem a ação de pelo menos uma das telas antigas
 * (Ajustes do caixa, Horários de venda, Turnos, Tipos de produção, Estações, Preços no site); cada seção só aparece
 * com as telas que o cargo já abria (`secoesDoCargo`, a mesma ação da matriz). As gravações continuam nas rotas de
 * sempre, que conferem a permissão de novo. `?secao=` escolhe a seção; `?tela=` (endereço antigo) rola até a tela.
 */
export default async function PaginaConfiguracoes({ searchParams }: { searchParams: Promise<Busca> }) {
  const ator = await carregarAtor();
  const b = await searchParams;
  const secoes = secoesDoCargo(ator.cargoAtivo);
  const pedida = um(b.tela);
  const tela = ehTelaDeConfiguracao(pedida) ? pedida : null;
  const permitida = tela !== null && secoes.some((s) => s.telas.some((t) => t.codigo === tela));
  const pedidaSecao = um(b.secao);
  const secaoPermitida = ehSecao(pedidaSecao) && secoes.some((s) => s.codigo === pedidaSecao);
  const secao = (permitida ? secaoDaTela(tela).codigo : null) ?? (secaoPermitida ? pedidaSecao : secoes[0]?.codigo);
  // Tela ou seção pedida que o cargo não abre: a página diz isso (em vez de abrir outra seção calada).
  const negada =
    tela && !permitida
      ? (TELAS_DE_CONFIGURACAO.find((t) => t.codigo === tela)?.nome ?? null)
      : !tela && ehSecao(pedidaSecao) && !secaoPermitida
        ? `a seção ${SECOES_DE_CONFIGURACOES.find((s) => s.codigo === pedidaSecao)!.nome}`
        : null;
  return (
    <Casca ator={ator} app="cadastros" exige={ACOES_DAS_CONFIGURACOES}>
      {secao && (
        <TelaDeConfiguracoes
          secoes={secoes}
          inicial={secao}
          telaPedida={permitida ? tela : null}
          telaNegada={negada}
          permissoes={{ tiposGerenciar: pode(ator.cargoAtivo, "cadastros.gerenciar"), estacoesGerenciar: pode(ator.cargoAtivo, "estacoes.gerenciar") }}
        />
      )}
    </Casca>
  );
}
