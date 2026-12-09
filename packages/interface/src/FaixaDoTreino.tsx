/**
 * Faixa do AMBIENTE DE TREINO (E24, decisão 0050). Aparece em TODA tela da gestão e da loja quando o servidor roda com
 * ERP_AMBIENTE=treino (quem decide é o layout raiz de cada aplicativo, no servidor). Três sinais juntos, para ninguém
 * confundir o treino com o sistema de verdade:
 *   1. a faixa listrada no alto da página, com "AMBIENTE DE TREINO" e o que isso quer dizer;
 *   2. uma moldura amarela em volta da tela inteira, que fica à vista mesmo rolando a página;
 *   3. o título da aba do navegador começa com "TREINO" (o layout cuida disso).
 * As cores são só desta faixa (--cor-treino, no tema): não são cor de situação nem da marca.
 */
export function FaixaDoTreino({ roteiro }: { /** Endereço da tela do roteiro (só a gestão tem). */ roteiro?: string }) {
  return (
    <>
      <div className="faixa-treino" role="note" aria-label="Ambiente de treino" data-testid="faixa-treino">
        <p className="faixa-treino__texto">
          <strong className="faixa-treino__titulo">AMBIENTE DE TREINO</strong>
          <span className="faixa-treino__detalhe">Nada aqui é de verdade: pedidos, dinheiro, Pix, nota e estoque são de mentira.</span>
          {roteiro && (
            <a className="faixa-treino__link" href={roteiro}>
              Meu roteiro
            </a>
          )}
        </p>
      </div>
      <div className="faixa-treino__moldura" aria-hidden="true" data-testid="moldura-treino" />
    </>
  );
}
