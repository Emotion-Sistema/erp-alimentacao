import Link from "next/link";
import { paginaDoItem } from "../../pagina-do-item";

export const dynamic = "force-dynamic";

/**
 * Faturamento (E21). Ainda sem tela: o faturamento por forma de pagamento é regra do financeiro (E21) e não
 * entrou na parte 10 do layout (decisão 0042). Enquanto isso, aponta para o Relatório de vendas, que quem vê
 * o faturamento também abre (os sócios, o administrador e o financeiro têm `caixa.fechamentos_ver`).
 */
export default function Pagina() {
  // Numa linha só: o teste menu-exige lê a ação da página daqui.
  return paginaDoItem("financeiro", "/financeiro/faturamento", "faturamento da empresa por dia e por forma de pagamento.", (
    <p className="hor-tela__intro" data-testid="ver-relatorio-de-vendas">
      Enquanto isso, as vendas por dia, por canal e os mais vendidos estão no <Link href="/relatorios/vendas">Relatório de vendas</Link>.
    </p>
  ));
}
