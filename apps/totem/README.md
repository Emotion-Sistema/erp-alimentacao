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
| `GET /api/totem/cardapio` | Cardápio da loja que vende no totem, a loja agora e se há Pix; em `vitrine` (PR A3, `totem-vitrine.ts`), as versões das fotos, a cozinha cheia (a regra da loja online), os pratos de preparo longo, os atalhos do almoço e as fotos do descanso |
| `GET /api/totem/foto/[produto]?v=<versão>` | A foto do produto (`servidor/rotas-vitrine.ts`): só a da visão `loja_foto` de produto que vende no totem, WebP conferido nos bytes, cache privado e imutável pela versão, limites próprios |
| `POST /api/totem/revisar` | O servidor confere o pedido (preço e horário da loja) |
| `POST /api/totem/pagar` | Grava o pedido aguardando o Pix (reserva) e gera o Pix de 15 min, com o QR pronto |
| `GET /api/totem/pagamento/[id]` | Situação do pagamento (só o provedor confirma). `?qr=1`: com o QR, para o totem que reiniciou |
| `POST /api/totem/pagamento/procurar` | `{ "chave": "totem-..." }`: a cobrança do "Pagar" cuja resposta se perdeu (para cancelar) |
| `GET /api/totem/ultima` | A última cobrança DESTE totem (aberta, ou paga/devolvida há até 30 min): o aparelho que abriu com o armazenamento apagado retoma o Pix ou a senha (`rotas-ultima-cobranca.ts`; H275) |
| `POST /api/totem/pagamento/[id]/cancelar` | Cancela o que ainda não foi pago |
| `POST /api/totem/batimento` | O "estou vivo" a cada 30 s (`servidor/rotas-batimento.ts`, limites por IP e por totem lá; H205 a H209 da 0066). Responde só `{ proximaEmSegundos, agora }` |
| `POST /api/totem/chamar` | `{ "tela": "pix" }`: "Chamar atendente" (H25). Arquivo próprio `servidor/rotas-chamado.ts` (com os limites dele; regra em `totem-chamado.ts`). Responde `{ situacao: "chamado" \| "ja_chamado", chamadoEm }` |

O formato de cada resposta está em `servidor/formato.ts` (só tipos, tirados do domínio): as rotas respondem com ele e a fonte real o lê com
`import type`, sem importar o domínio. Um campo que mude no servidor aparece no `pnpm tipos`.

Toda rota (menos o pareamento) começa por `exigirTotem`. Banco: `DATABASE_URL_TOTEM` (desenvolvimento) ou o `DATABASE_URL` do contêiner (homologação), sempre no papel `erp_totem` (senha em
`ERP_SENHA_TOTEM`, só no cofre); sem ela, o totem fica fora do ar. `ERP_TOTEM_UNIDADE`: a unidade deste servidor
(na partida, `instrumentation.ts` confere que ela existe no banco; se não existe, o servidor não sobe; na homologação o `atualizar.sh` a deriva).
`CONFIAR_PROXY=1` só atrás do nosso proxy (o IP do pareamento). A fonte real (`fonte/servidor.ts`) é ligada na montagem com
`NEXT_PUBLIC_TOTEM_FONTE=servidor` (fixada pelo `next build`; `fonte/montagem.ts`); sem isso vale a fictícia. A homologação monta com a
real (Dockerfile, argumento `TOTEM_FONTE`, padrão `servidor`; H201), e a TV de retirada (`/painel`) segue a mesma escolha (H202). Na
tela final da real, sem o QR do servidor não aparece QR, e WhatsApp, e-mail e imprimir ficam escondidos (H200). Já vêm do servidor:
as fotos, os atalhos do almoço e a cozinha cheia (PR A3), a batida (PR A2), "Chamar atendente" (0163), "Repetir o último pedido",
o "Combina com" (A4) e a última cobrança do totem (`/ultima`, só Pix). Ainda não vêm: o comprovante (nota e acompanhar), os
ingredientes para tirar, a mesa do Comer aqui (H94) e o cartão na tela (T5-2c; `formasDePagar` continua só Pix).

No aparelho (`fonte/retomada.ts`) ficam só a referência da cobrança que está na tela e a chave do "Pagar" sem resposta: ao
reiniciar, o totem volta para o Pix ou para a senha, e a cobrança que ninguém viu é cancelada. Somem depois que o fim dela
apareceu na tela. Depois de 30 minutos a senha não aparece mais, e o próximo "Pagar" avisa ("procure o caixa") antes de gerar
outra. As horas do servidor (vencimento, pagamento, previsão) só se comparam com a hora dele, que vem em cada resposta
(`agora`): o relógio do aparelho pode estar errado. Todo "Pagar" passa por `fonte/porta-do-pagar.ts`: com uma
cobrança sem fim conhecido, o totem não gera outra.

## A tela principal (`app/Totem.tsx`)
`Totem.tsx` guarda o pedido e junta as partes de `app/partes/`: `pix.ts` (a cobrança, do Pagar ao fim, e a que ficou de antes),
`conta.ts` (a conta do app), `desconto.ts` (o desconto, os prêmios e a confirmação no celular), `revisao.ts`, `rede.ts`, `inatividade.ts` e
`tempos.ts` (todos os relógios). A ordem em que as partes são chamadas é a ordem em que os efeitos rodam: não troque.

## Fonte de dados (`fonte/tipos.ts`)
Interface `FonteDoTotem` (tudo assíncrono; dinheiro em centavos inteiros):

| Método | Para quê |
|---|---|
| `situacao()` | No ar ou não (H6), turno, cozinha cheia, previsão da cozinha, formas de pagar (H10: só Pix) |
| `descanso(turno)` | Título do turno (textos do site) e fotos só de produtos à venda no momento |
| `cardapio(turno)` | Categorias na ordem do turno (H30), produtos com situação (à venda, esgotado, fora do horário), selos, alérgenos (H34), grupos de opções e atalhos do almoço |
| `combinaCom(produtoId, turno)` | Até 3 sugestões, sempre com uma opção leve (H31) |
| `mesasDaUnidade()` | H90/H97: `{ mesas, bancada }`: as mesas da unidade (número e apelido) e se há bancada, para o "Comer aqui". Sem nenhuma, o totem não pergunta |
| `revisar(pedido)` | O servidor confere o pedido e devolve linhas, total, previsão e se pode pagar. `linhas` na mesma ordem de `itens` |
| `pagarComPix(pedido, totalVisto)` | Gera a cobrança (QR, vence em 15 min). O total visto vai só para conferir |
| `situacaoDoPagamento(id)` | `aguardando`, `pago` (com senha, previsão, comprovante e a mesa que ficou no pedido), `vencido` ou `devolvido`. Só a fonte confirma |
| `cancelar(id)` | Recomeçar, Cancelar, trocar a forma, inatividade. Depois, a tela pergunta `situacaoDoPagamento`: só segue se acabou sem pagamento |
| `chamarAtendente(tela)` | Avisa a equipe (H25): "chamado" ou "ja_chamado" (chamado aberto há menos de 5 min; a tela mostra "A equipe já foi chamada") |
| `qrDaConta()` | "Tenho o app" (T3b, H11): QR de uso único, 2 min, só deste totem; o anterior deixa de valer |
| `situacaoDaConta(codigoId)` | `aguardando` (o QR vale), `conectado` (SÓ primeiro nome e pontos, H15) ou `livre` |
| `confirmarConta()` | H78: "Sou eu". A conta que chegou (`situacaoDaConta` = `confirmar`, só o primeiro nome) só vale depois disso |
| `desconectarConta(motivo)` | H16: `sair`, `inatividade`, `cancelar`, `pagar`; `nao_sou_eu` (H78); e `reinicio` ao abrir o totem |
| `batimento(estado?)` | "Estou vivo" a cada 30 s (PR T1b, H50), pelo relógio de `fonte/batimento.ts`, **só com a fonte de verdade** (com a fictícia o relógio nem liga). O estado de papel, impressora e maquininha é opcional e ignorado até haver hardware (H53) |

`fonte/index.ts` escolhe a implementação. **Hoje é a FICTÍCIA** (`fonte/ficticia.ts` e `fonte/dados-ficticios.ts`):
produtos e preços de exemplo do protótipo, alérgenos de exemplo, Pix que "paga" sozinho em 9 s. A tela mostra a marca
"Dados de exemplo". Para revisar as telas (só na fictícia): `?horario=manha|almoco|tarde|noite` e
`?simular=cheia,semrede,pixvence,devolucao,semmesas`. Lugares de exemplo: mesas 1 a 11 (a 9 é o Mesão) e a bancada;
`semmesas` simula a unidade sem mesas nem bancada. `?fonte=servidor` abre as telas com a fonte real (os testes
`servidor-*.spec.ts` imitam as respostas). Conta do app: o QR de exemplo "conecta" sozinho em 6 s como Ana, 320 pontos;
`?simular=appvence` (ninguém conecta: o QR vence em 2 min), `semclube` (sem pontos) e `celularsai` (o celular desconecta 20 s
depois), `qrperdido` (o celular conecta sem a tela ver; ao pedir outro QR, a tela assume a conta), `soueulento` (o "Sou eu" demora 5 s).

A fonte real (T2a) já existe (veja acima); falta a **T2b** (senha diária) e ligar as telas a ela.

## Senha pronta (T4): painel da TV e "Acompanhe pelo celular"
Duas páginas que só LEEM, pela fonte `FonteDoPainel` (`fonte/painel.ts`; `fonte/index.ts` escolhe a implementação):

| Método | Para quê |
|---|---|
| `filaDoPainel(unidadeId)` | Senhas "Preparando" (ordem de entrada) e "Pronto" (a mais nova primeiro), com hora do pronto, **só o primeiro nome** (H4/H15), o **modo** (`aqui` ou `levar`), a **mesa** (número ou `"bancada"`, só no Comer aqui, quando houver) e a **origem** (`totem` ou `app`; H96: o cartão do app mostra o ícone do app). A fonte já tira quem retirou ou passou de `MINUTOS_NO_PRONTO` (5 min, decidido pelo responsável em 26/12/2026). Falha sem conexão |
| `acompanharPedido(codigo)` | Senha, modo, mesa (só no Comer aqui), etapa (Recebido · Preparando · Pronto), previsão e se já foi entregue. **Nenhum dado pessoal** (nem o nome), valor ou item. Código desconhecido: `{ encontrado: false }` |

**Texto do pronto por modo** (pedido do responsável, 26/12/2026; adendo da 0066): **Comer aqui**, o atendente leva até a mesa
(H9); **Levar**, retire no caixa. Nenhuma tela do cliente diz "retire no balcão".

| Onde | Comer aqui (com mesa / sem mesa) | Levar |
|---|---|---|
| TV (etiqueta da senha pronta, coluna "Pronto") | "O atendente leva até a mesa 12" / "...até a bancada" / "O atendente leva até a mesa" | "Retire no caixa" |
| Acompanhe (pronto) | "Pronto! O atendente já vai levar até a mesa 12." / "...até a sua mesa." | "Pronto! Retire no caixa." |
| Acompanhe (fim) | "Pedido entregue" | "Pedido retirado" |
| Totem, "Pedido confirmado" | "Quando ficar pronto, o atendente leva até a mesa 12" / "...até a sua mesa" | "Quando ficar pronto, retire no caixa" |

- **`/painel`**: TV deitada (1920 x 1080, encaixada por escala). Lê a cada 3 s. A senha que fica pronta entra suave, uma
  vez (nada pisca; sem animação se o aparelho pedir menos movimento). Sem conexão: aviso no topo e colunas apagadas, sem
  sumir com as senhas; volta sozinho. **Todas as senhas aparecem** (H98/H99): os cartões de cada coluna se ajustam sozinhos à
  quantidade (`app/painel/ajuste.ts`), do tamanho ideal (máximo) até o mínimo de leitura (número da senha com 60 px); no
  mínimo, o cartão fica enxuto (número e "M12", "Bancada", "Mesa" ou "Caixa"); só no caso extremo (mais de 42 prontas ou de
  32 em preparo) as senhas se alternam em páginas a cada 8 s, com "1/2" no título. Revisar: `/painel?senhas=N` (N em cada
  coluna).
- **`/acompanhe/[codigo]`**: página do QR da tela final, para o celular (rola, aceita zoom, fora da busca, sem mandar o
  endereço para outros sites). Lê a cada 5 s; sem conexão tenta de novo em 10 s sem apagar a senha; para quando retirado
  ou não encontrado.

**A FICTÍCIA** (`fonte/painel-ficticio.ts`, na montagem de exemplo): roteiro fixo contado da abertura da tela (047 fica pronta aos 10 s,
046 é retirada aos 40 s, 045 sai do Pronto aos 100 s...; 045, 047 e 049 são Comer aqui, com mesa; 046, 048 e 050 são Levar).
Revisar (só na fictícia): `/painel?simular=cheio|semrede`, `/acompanhe/exemplo-7Qm2xV9cLp4RtZ8a` (Comer aqui, mesa 5; anda
sozinho: Recebido, Preparando aos 10 s, Pronto aos 40 s, entregue aos 3 min), `?etapa=recebido|preparando|pronto|retirado`,
`?modo=aqui|levar` e `?mesa=12|bancada|nenhuma`. A 048 e a 050 vieram do app (ícone do app no cartão). Código com menos de 20 caracteres: "não encontrado".

**Fonte real da TV (PR 5a do plano da senha; decisão 0077)**: `fonte/painel-servidor.ts`, na montagem com
`NEXT_PUBLIC_TOTEM_FONTE=servidor` (ou `?fonte=servidor` na de exemplo, para os testes de tela). A TV é um aparelho pareado
próprio (cookie `__Host-erp_tv`; a página não o lê): `/painel/parear` digita o código que a gestão gerou (Configurações, Totens e
TVs) e `POST /api/painel/parear` guarda o cookie. O painel pergunta `GET /api/painel/fila` a cada 5 s; a unidade vem da TV
pareada, nunca do endereço; o relógio do topo é o do servidor (`lidoEm`); nada de nome nem de mesa (a fila não devolve).
TV não pareada, revogada ou de outra unidade (401 ou 403), e sem resposta do sistema por mais de 2 minutos: "TV desligada do
sistema", sem dado interno, com o link "Parear esta TV". O "Acompanhe pelo celular" deste app continua o de exemplo: o de
verdade é o link da loja (`/acompanhe/<segredo>`, decisão 0076).

**O QR do "Acompanhe" na tela final (A7, decisão 0076, adendo do totem):** com a fonte real, quando o pedido fica pago, a fonte pede
`GET /api/totem/pagamento/<id>/acompanhe` (`servidor/rotas-acompanhe.ts`, com `exigirTotem` e limite por aparelho) e mostra a imagem
do QR do link da loja (`<loja>/acompanhe/<segredo>`). O servidor do totem tira o segredo com a `ERP_CHAVE_ACOMPANHE` (cofre; conferida
na partida) e o sal da cobrança paga dele (função estreita `totem_acompanhe_link`, migração 0170). Sem link (sem chave, vencido, sem
o endereço da loja) ou sem resposta em 3 s, a tela final sai sem o cartão; a senha espera pelo QR no máximo 3 s.

## Conta do app (T3b, primeira parte)
O cartão "Tem o app E-MOTION?" do início e a tecla "Tenho o app" do topo mostram o QR; o celular confirma na página `/totem`
da loja. Chegando a conta, o totem pergunta "Você é Ana?" (H78: só vale depois de "Sou eu"; "Não sou eu" desconecta e mostra
um QR novo). Confirmada, a tela fica em "Onde você vai comer?" e mostra só o primeiro nome e os pontos; "Sair", 90 s sem toque,
cancelar e pagar desconectam (H16). Regras e hipóteses (H70 a H77) no último adendo da decisão 0066.

**Fonte real (rotas ligadas no PR T3b parte 2a)**: `apps/totem/servidor/rotas.ts`, sobre `qrDaContaNoTotem`,
`situacaoDaContaNoTotem`, `confirmarContaNoTotem` e `desconectarContaDoTotem` (`packages/dominio/src/totem-conta.ts`), no papel
`erp_totem`, com o token do cookie do aparelho; todas com `exigirTotem`, `conferirOrigem` no POST, corpo pequeno, sem cache e
limite de requisições **por aparelho** (os totens saem pelo mesmo IP):
- `POST /api/totem/conta/qr` → `{ codigoId, endereco, qrImagem, expiraEm, agora }`, com `endereco = enderecoDoQrDaConta(<loja>,
  codigo)` e o QR desenhado no servidor (o código não volta de novo). `<loja>` = `ENDERECO_DA_LOJA` ou, sem ela, o endereço do
  totem com `loja.` no lugar de `totem.` (só fora da produção: na produção `ENDERECO_DA_LOJA` é obrigatória e o servidor não sobe
  sem ela); sem os dois, "Tenho o app" fica indisponível;
- `GET /api/totem/conta?codigo=<codigoId>` → `situacaoDaContaNoTotem`;
- `POST /api/totem/conta/confirmar` → `confirmarContaNoTotem` ("Sou eu", H78);
- `POST /api/totem/conta/sair` com `{ "motivo": "sair" | "inatividade" | "cancelar" | "pagar" | "reinicio" | "nao_sou_eu" }`.
A desconexão ao pagar fica com a tela (ao ver "pago"), numa chamada separada: a confirmação do Pix nunca mexe na conexão (H103).

**Pontos (parte 2a, H100 a H109)**: com a conta confirmada, o "Revisar" devolve `conta: { pontos }` (a tela mostra "Você ganha N
pontos quando o pedido for pago") e o "Pagar" manda `comConta` (o que a tela mostra; tem de bater com o servidor, H102). Os pontos
ficam gravados no pedido e entram na conta só no Pago com o pedido na cozinha (uma vez).

**Desconto e troca de pontos (parte 2b, migração 0151, H113 a H124)**: com a conta confirmada, o "Revisar" devolve também o
desconto que a conta tem direito (o maior entre funcionário e Clube; em serviço, sem o Clube; o texto da tela nunca diz
"funcionário"), os prêmios para trocar e os escolhidos (`premios` no corpo, até 3). Nada disso entra no total sem a **confirmação
no celular**: a tecla "Confirmar no celular" chama `POST /api/totem/conta/confirmacao` (o corpo é o pedido; o servidor recalcula e
o banco sorteia **2 números**, que a tela mostra); a pessoa abre a página `/totem` da loja no celular dela, vê o que vai ser usado e
digita os 2 números; a tela pergunta `GET /api/totem/conta/confirmacao/<id>` a cada 2 s. Autorizada, o "Revisar" e o "Pagar" levam
`autorizacaoId` e o total cai. Vale 10 minutos, uma vez, para aquela conexão e aqueles valores (o pedido que muda pede de novo);
3 números errados encerram. O banco confere tudo de novo no "Pagar" (a mesma conexão, autorizada, no prazo, uso único, os mesmos
valores) e nunca confia no `totem_id` que o servidor do totem diz para isso. Os pontos da troca saem uma vez no "Pagar" e voltam
se o Pix vencer, falhar ou for cancelado.

**Repetir o último pedido (parte 2c, migração 0160, H230 a H236)**: com a conta confirmada, o cardápio mostra no alto o cartão
"Ana, repetir seu último pedido?". A rota fica em arquivo próprio (`servidor/rotas-repetir.ts`, com o próprio limite):
`POST /api/totem/conta/repetir` com `{}` → `{ itens: [{ situacao: "entra", produtoId, nome, quantidade, escolha?, detalhe } |
{ situacao: "nao_entra", nome, quantidade, aviso }] }`, pelo `ultimoPedidoNoTotem` (`packages/dominio/src/totem-repetir.ts`): o
banco confere a conexão confirmada pelo token do aparelho e devolve só produto, quantidade e escolha do último pedido pago
feito com a conta no app ou no totem (a comanda da mesa com o Clube não conta);
o servidor confere o que está à venda agora (a mesma conferência do carrinho). Sem valor, observação, prêmio ou dado da conta. O
que entra vai para o carrinho e passa pelo "Revisar" normal (o preço de hoje); a tela diz o que não entrou.

## Mesa no Comer aqui (H90 a H95, adendo de 26/12/2026 da 0066)
Ao tocar "Comer aqui": **"Em qual mesa você está?"** (grade de números grandes e, no fim, **"Bancada"**, H97; um toque escolhe e
segue). No fim do pedido, antes de pagar: **"Sua mesa: 12. Está certo?"** (ou **"Seu lugar: Bancada. Está certo?"**) com **Sim** e
**Trocar mesa**. "Levar" não pergunta. Quem trocou para Comer
aqui no meio do pedido escolhe a mesa antes de pagar. A inatividade (H8) vale nas duas telas. A mesa vai em
`PedidoDoTotem.mesa` (nula no Levar) e volta em `pago.mesa`. **Falta (PR do banco, depois da T2a):** a coluna no pedido e a
validação no servidor de que a mesa existe na unidade.

## Telas
Descanso por horário · Onde você vai comer? · Em qual mesa você está? · Cardápio · Produto (alérgenos e "Combina com" em folha) · Observação ·
Seu pedido (sem recomendações; talheres no Levar) · Nome para chamar · Sua mesa: N. Está certo? · Como pagar · Pix · Pedido confirmado · Pix venceu ·
Pago, mas acabou · Cancelado · Fora do ar. Janelas: inatividade (aviso aos 75 s, volta aos 90 s), acessibilidade (letra
maior, alto contraste, tela mais baixa) e chamar atendente.

## Homologação
`https://totem.187-53-114-38.sslip.io` (serviço `totem` em `infra/homologacao/compose.yml`, com a fonte fictícia). O
contêiner recebe o banco pelo papel `erp_totem` (só as funções do aparelho; senha `ERP_SENHA_TOTEM`, gerada no servidor),
ainda sem uso pela tela. Detalhes no último adendo da decisão 0066.

## Testes
- `pnpm teste` inclui `apps/totem/testes/` (fonte fictícia, dinheiro e "só tela").
- `pnpm teste:totem`: telas pelo navegador (não precisa de banco). Porta `PORTA_TELA + 3` (padrão 3103).
- `FOTOS_TOTEM=<pasta> pnpm teste:totem fotos.spec.ts`: fotos 1080 x 1920 para comparar com o protótipo (as da mesa, `m-*`,
  em dobro).
- `FOTOS_TOTEM=<pasta> pnpm teste:totem fotos-painel.spec.ts`: fotos do painel (1920 x 1080) e do acompanhe (celular).
