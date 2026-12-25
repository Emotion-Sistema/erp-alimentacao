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
| `qrDaConta()` | "Tenho o app" (T3b, H11): QR de uso único, 2 min, só deste totem; o anterior deixa de valer |
| `situacaoDaConta(codigoId)` | `aguardando` (o QR vale), `conectado` (SÓ primeiro nome e pontos, H15) ou `livre` |
| `desconectarConta(motivo)` | H16: `sair`, `inatividade`, `cancelar`, `pagar`; e `reinicio` ao abrir o totem |

`fonte/index.ts` escolhe a implementação. **Hoje é a FICTÍCIA** (`fonte/ficticia.ts` e `fonte/dados-ficticios.ts`):
produtos e preços de exemplo do protótipo, alérgenos de exemplo, Pix que "paga" sozinho em 9 s. A tela mostra a marca
"Dados de exemplo". Para revisar as telas (só na fictícia): `?horario=manha|almoco|tarde|noite` e
`?simular=cheia,semrede,pixvence,devolucao`. Conta do app: o QR de exemplo "conecta" sozinho em 6 s como Ana, 320 pontos;
`?simular=appvence` (ninguém conecta: o QR vence em 2 min), `semclube` (sem pontos) e `celularsai` (o celular desconecta 20 s
depois).

Os próximos PRs trocam a implementação, sem mudar as telas: **T1a** (aparelho pareado), **T2a** (motor "pagar antes do
preparo": cardápio, revisão e Pix pelo servidor), **T2b** (senha diária).

## Conta do app (T3b, primeira parte)
O cartão "Tem o app E-MOTION?" do início e a tecla "Tenho o app" do topo mostram o QR; o celular confirma na página `/totem`
da loja. Conectado, a tela volta para "Onde você vai comer?" e mostra só o primeiro nome e os pontos; "Sair", 90 s sem toque,
cancelar e pagar desconectam (H16). Regras e hipóteses (H70 a H77) no último adendo da decisão 0066.

**Fonte real (quando o app do totem falar com o servidor)**: as três operações são as funções do domínio
`qrDaContaNoTotem`, `situacaoDaContaNoTotem` e `desconectarContaDoTotem` (`packages/dominio/src/totem-conta.ts`), no papel
`erp_totem`, com o token do cookie do aparelho. Rotas previstas, todas com `conferirOrigem`, corpo pequeno, sem cache e limite
de requisições **por aparelho** (os totens saem pelo mesmo IP):
- `POST /api/totem/conta/qr` → `{ codigoId, endereco, qrImagem, venceEm }`, com `endereco = enderecoDoQrDaConta(<endereço
  público da loja>, codigo)` e o QR desenhado no servidor (o código não volta de novo);
- `GET /api/totem/conta?codigo=<codigoId>` → `situacaoDaContaNoTotem`;
- `POST /api/totem/conta/sair` com `{ "motivo": "sair" | "inatividade" | "cancelar" | "pagar" | "reinicio" }`.
Com o motor da T2a, o pagamento confirmado pelo provedor também deve desconectar no servidor (hoje a tela pede ao ver "pago").

## Telas
Descanso por horário · Onde você vai comer? · Cardápio · Produto (alérgenos e "Combina com" em folha) · Observação ·
Seu pedido (sem recomendações; talheres no Levar) · Nome para chamar · Como pagar · Pix · Pedido confirmado · Pix venceu ·
Pago, mas acabou · Cancelado · Fora do ar. Janelas: inatividade (aviso aos 75 s, volta aos 90 s), acessibilidade (letra
maior, alto contraste, tela mais baixa) e chamar atendente.

## Testes
- `pnpm teste` inclui `apps/totem/testes/` (fonte fictícia, dinheiro e "só tela").
- `pnpm teste:totem`: telas pelo navegador (não precisa de banco). Porta `PORTA_TELA + 3` (padrão 3103).
- `FOTOS_TOTEM=<pasta> pnpm teste:totem fotos.spec.ts`: fotos 1080 x 1920 para comparar com o protótipo.
