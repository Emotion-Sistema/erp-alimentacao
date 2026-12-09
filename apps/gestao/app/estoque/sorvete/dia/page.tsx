import { Casca } from "../../../Casca";
import { carregarAtor } from "../../../sessao-servidor";
import { FechamentoDaSorveteria } from "./FechamentoDaSorveteria";
import "../../../configuracoes/configuracoes.css";
import "./sorveteria-dia.css";

export const dynamic = "force-dynamic";

/**
 * Fechamento da sorveteria 60 Sabores (E21 parte 3; RC-11 caminho 5; decisão 0046), no modelo Configurações (um formulário
 * só, com revisão antes de gravar): o supervisor ou a gerência copiam os números do fechamento do dia do sistema da
 * franquia. A Casca confere `sorveteria.lancar`; a API confere de novo e só devolve os valores a quem vê o faturamento.
 * `?dia=AAAA-MM-DD` abre direto num dia.
 */
export default async function PaginaDoFechamentoDaSorveteria({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const ator = await carregarAtor();
  const { dia } = await searchParams;
  return (
    <Casca ator={ator} app="estoque" exige="sorveteria.lancar">
      <FechamentoDaSorveteria diaInicial={typeof dia === "string" && /^\d{4}-\d{2}-\d{2}$/.test(dia) ? dia : undefined} />
    </Casca>
  );
}
