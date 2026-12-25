# Totem de autoatendimento (`apps/totem`)

App só de tela do totem (decisão 0066; plano em `cerebro/frentes/totens-passagem.md`). Next.js, porta **3003**
(`pnpm dev` sobe junto com os outros). A especificação visual e de fluxo é o protótipo
`cerebro/frentes/totens-prototipo/fonte.html`.

A tela é desenhada em **1080 x 1920 (em pé)** e encaixada no aparelho por escala. Sempre no claro. Nenhuma cor fixa: as
cores vêm das variáveis do tema (`packages/interface/src/tema.css`, bloco "Totem").

## Regra principal
A tela **não decide nada**: preço, o que está à venda, horário, confirmação do pagamento e senha vêm da **fonte de
dados** (`fonte/`). A tela não fala com banco nem chama provedor de pagamento.

## Servidor do totem (PR T2a)
As rotas ficam em `app/api/totem/...` e só repassam para `servidor/rotas.ts` (regras no domínio, `totem-pedido.ts`):

| Rota | Para quê |
|---|---|
| `POST /api/totem/parear` | `{ "codigo": "ABCDE-FGHJK" }`: troca o código da gestão pelo cookie `__Host-erp_totem` (tela `/parear`) |
| `GET /api/totem/cardapio` | Cardápio da loja que vende no totem, a loja agora e se há Pix |
| `POST /api/totem/revisar` | O servidor confere o pedido (preço e horário da loja) |
| `POST /api/totem/pagar` | Grava o pedido aguardando o Pix (reserva) e gera o Pix de 15 min, com o QR pronto |
| `GET /api/totem/pagamento/[id]` | Situação do pagamento (só o provedor confirma) |
| `POST /api/totem/pagamento/[id]/cancelar` | Cancela o que ainda não foi pago |

Toda rota (menos o pareamento) começa por `exigirTotem`. Banco: `DATABASE_URL_TOTEM`, no papel `erp_totem` (senha em
`ERP_SENHA_TOTEM`, só no cofre); sem ela, o totem fica fora do ar. `ERP_TOTEM_UNIDADE`: a unidade deste servidor.
`CONFIAR_PROXY=1` só atrás do nosso proxy (o IP do pareamento). A fonte real (`fonte/servidor.ts`) é ligada na montagem com
`NEXT_PUBLIC_TOTEM_FONTE=servidor`; sem isso vale a fictícia. Ainda não vêm do servidor (PR que liga as telas): fotos,
"Combina com", atalhos do almoço, cozinha cheia, chamar atendente, comprovante e os ingredientes para tirar.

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

A fonte real (T2a) já existe (veja acima); falta a **T2b** (senha diária) e ligar as telas a ela.

## Telas
Descanso por horário · Onde você vai comer? · Cardápio · Produto (alérgenos e "Combina com" em folha) · Observação ·
Seu pedido (sem recomendações; talheres no Levar) · Nome para chamar · Como pagar · Pix · Pedido confirmado · Pix venceu ·
Pago, mas acabou · Cancelado · Fora do ar. Janelas: inatividade (aviso aos 75 s, volta aos 90 s), acessibilidade (letra
maior, alto contraste, tela mais baixa) e chamar atendente.

## Testes
- `pnpm teste` inclui `apps/totem/testes/` (fonte fictícia, dinheiro e "só tela").
- `pnpm teste:totem`: telas pelo navegador (não precisa de banco). Porta `PORTA_TELA + 3` (padrão 3103).
- `FOTOS_TOTEM=<pasta> pnpm teste:totem fotos.spec.ts`: fotos 1080 x 1920 para comparar com o protótipo.
