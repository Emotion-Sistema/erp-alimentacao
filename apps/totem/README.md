# Totem de autoatendimento (`apps/totem`)

App só de tela do totem (decisão 0066; plano em `cerebro/frentes/totens-passagem.md`). Next.js, porta **3003**
(`pnpm dev` sobe junto com os outros). A especificação visual e de fluxo é o protótipo
`cerebro/frentes/totens-prototipo/fonte.html`.

A tela é desenhada em **1080 x 1920 (em pé)** e encaixada no aparelho por escala. Sempre no claro. Nenhuma cor fixa: as
cores vêm das variáveis do tema (`packages/interface/src/tema.css`, bloco "Totem").

## Regra principal
A tela **não decide nada**: preço, o que está à venda, horário, confirmação do pagamento e senha vêm da **fonte de
dados** (`fonte/`). A tela não fala com banco, não chama provedor de pagamento e não tem rota que grave.

## Fonte de dados (`fonte/tipos.ts`)
Interface `FonteDoTotem` (tudo assíncrono; dinheiro em centavos inteiros):

| Método | Para quê |
|---|---|
| `situacao()` | No ar ou não (H6), turno, cozinha cheia, previsão da cozinha, formas de pagar (H10: só Pix) |
| `descanso(turno)` | Título do turno (textos do site) e fotos só de produtos à venda no momento |
| `cardapio(turno)` | Categorias na ordem do turno (H30), produtos com situação (à venda, esgotado, fora do horário), selos, alérgenos (H34), grupos de opções e atalhos do almoço |
| `combinaCom(produtoId, turno)` | Até 3 sugestões, sempre com uma opção leve (H31) |
| `revisar(pedido)` | O servidor confere o pedido e devolve linhas, total, previsão e se pode pagar. `linhas` na mesma ordem de `itens` |
| `pagarComPix(pedido, totalVisto)` | Gera a cobrança (QR, vence em 15 min). O total visto vai só para conferir |
| `situacaoDoPagamento(id)` | `aguardando`, `pago` (com senha, previsão e comprovante), `vencido` ou `devolvido`. Só a fonte confirma |
| `cancelar(id)` | Recomeçar, Cancelar, inatividade |
| `chamarAtendente(tela)` | Avisa a equipe (H25) |

`fonte/index.ts` escolhe a implementação. **Hoje é a FICTÍCIA** (`fonte/ficticia.ts` e `fonte/dados-ficticios.ts`):
produtos e preços de exemplo do protótipo, alérgenos de exemplo, Pix que "paga" sozinho em 9 s. A tela mostra a marca
"Dados de exemplo". Para revisar as telas (só na fictícia): `?horario=manha|almoco|tarde|noite` e
`?simular=cheia,semrede,pixvence,devolucao`.

Os próximos PRs trocam a implementação, sem mudar as telas: **T1a** (aparelho pareado), **T2a** (motor "pagar antes do
preparo": cardápio, revisão e Pix pelo servidor), **T2b** (senha diária).

## Telas
Descanso por horário · Onde você vai comer? · Cardápio · Produto (alérgenos e "Combina com" em folha) · Observação ·
Seu pedido (sem recomendações; talheres no Levar) · Nome para chamar · Como pagar · Pix · Pedido confirmado · Pix venceu ·
Pago, mas acabou · Cancelado · Fora do ar. Janelas: inatividade (aviso aos 75 s, volta aos 90 s), acessibilidade (letra
maior, alto contraste, tela mais baixa) e chamar atendente.

## Homologação
`https://totem.187-53-114-38.sslip.io` (serviço `totem` em `infra/homologacao/compose.yml`, com a fonte fictícia). O
contêiner recebe o banco pelo papel `erp_totem` (só as funções do aparelho; senha `ERP_SENHA_TOTEM`, gerada no servidor),
ainda sem uso pela tela. Detalhes no último adendo da decisão 0066.

## Testes
- `pnpm teste` inclui `apps/totem/testes/` (fonte fictícia, dinheiro e "só tela").
- `pnpm teste:totem`: telas pelo navegador (não precisa de banco). Porta `PORTA_TELA + 3` (padrão 3103).
- `FOTOS_TOTEM=<pasta> pnpm teste:totem fotos.spec.ts`: fotos 1080 x 1920 para comparar com o protótipo.
