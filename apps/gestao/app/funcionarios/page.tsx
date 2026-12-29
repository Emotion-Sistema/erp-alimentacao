import { banco } from "@erp/banco";
import { CARGOS, CARGOS_COM_SEGUNDO_FATOR, CARGOS_PROTEGIDOS_PELA_QUARENTENA, ehCargo, NOME_DO_CARGO, pode, quarentenaDeQuemVe, QUEM_ATRIBUI, tabelaDeCargos } from "@erp/dominio";
import { Casca } from "../Casca";
import { carregarAtor } from "../sessao-servidor";
import { Funcionarios } from "./Funcionarios";
import "./funcionarios.css";

export const dynamic = "force-dynamic";

/**
 * Funcionários (decisão 0042, parte 9): a lista padrão com a gaveta da pessoa e a aba Cargos, a tabela "Pode / Não
 * pode" montada aqui no servidor a partir da matriz (`tabelaDeCargos`, só leitura, sem rota nova). Quem vê: a mesma
 * ação de sempre, `usuarios.ver`. Cada ação da gaveta continua conferida de novo na API.
 */
export default async function PaginaFuncionarios({ searchParams }: { searchParams: Promise<{ aba?: string | string[] }> }) {
  const ator = await carregarAtor();
  const podeVer = pode(ator.cargoAtivo, "usuarios.ver");
  const aba = (await searchParams).aba === "cargos" ? "cargos" : "funcionarios";
  // Sócio investidor ou Programador novo em quarentena (decisão 0011, H5 e H7): a tela esconde o que o servidor recusaria.
  const quarentena = podeVer && pode(ator.cargoAtivo, "usuarios.gerenciar") ? await quarentenaDeQuemVe(banco(), ator) : null;
  return (
    <Casca ator={ator} app="gestao" exige="usuarios.ver">
      {podeVer && (
        <Funcionarios
          usuarioId={ator.usuarioId}
          abaInicial={aba}
          cargos={CARGOS.map((c) => ({ valor: c, texto: NOME_DO_CARGO[c] }))}
          // Só para a tela não oferecer o que o servidor recusaria (QUEM_ATRIBUI); a API confere de novo.
          cargosQueDa={ator.cargoAtivo && ehCargo(ator.cargoAtivo) ? [...QUEM_ATRIBUI[ator.cargoAtivo]] : []}
          cargosComSegundoFator={[...CARGOS_COM_SEGUNDO_FATOR]}
          verSegundoFator={!!ator.cargoAtivo && (CARGOS_COM_SEGUNDO_FATOR as readonly string[]).includes(ator.cargoAtivo)}
          podeGerenciar={pode(ator.cargoAtivo, "usuarios.gerenciar")}
          podeDesbloquear={pode(ator.cargoAtivo, "codigos.desbloquear")}
          podeMudarDesconto={pode(ator.cargoAtivo, "funcionarios.desconto")}
          podeDefinirSenha={pode(ator.cargoAtivo, "usuarios.nova_senha")}
          verUltimoAcesso={pode(ator.cargoAtivo, "auditoria.ver")}
          quarentena={quarentena ? { nome: NOME_DO_CARGO[quarentena.cargo], horas: quarentena.horas, semDarProgramador: quarentena.cargo === "dono" } : null}
          cargosProtegidosPelaQuarentena={[...CARGOS_PROTEGIDOS_PELA_QUARENTENA]}
          tabela={tabelaDeCargos()}
        />
      )}
    </Casca>
  );
}
