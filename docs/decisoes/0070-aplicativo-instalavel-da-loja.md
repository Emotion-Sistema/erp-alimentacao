# 0070: aplicativo instalável da loja online (E28 parte 2)

- Data: 18/12/2026
- Status: **proposta** (H5 e H6 **respondidas** pelo responsável em 18/12/2026; H1 a H4 e H7 a H12 esperam o "ok"). Branch `feat/e28-aplicativo`. **Sem migração**
  (nenhuma tabela, coluna, função ou permissão nova no banco; o papel `erp_loja` não muda).
- Assunto da sessão: E28 parte 2, o aplicativo instalável da loja (o responsável pediu "faça todas as partes do E28").
  RC-08 "Aplicativo do cliente (instalável)": "Ícone, tela cheia, abertura rápida, último endereço e 'pedir de novo'";
  "Funciona como site para quem não instalar"; "Sem conexão: mostra o cardápio em cache e avisa que não dá para pedir".
  RC-07 O19 ("Pedir de novo"). RC-09 (o servidor decide o que está à venda). Continua a 0053 (item 9) e a 0068.

## Contexto
O que já existia (lido antes de construir):
- **E26 (decisão 0053, item 9):** manifesto básico (`app/manifest.ts`: nome, `standalone`, abre em `/cardapio`, os ícones
  da marca), o service worker (`/sw.js`, versão da montagem no nome do cache, guarda só `/cardapio`, os arquivos dele e
  `/api/loja/cardapio`, sempre "primeiro a rede") e o convite para instalar (Android: botão; iPhone: passo a passo).
- **A conta já guarda o último endereço e o último carrinho no servidor** (`cliente_dados.endereco` e `carrinho`, decisão
  0053 item 5), a cada revisão do carrinho que deu certo com a conta logada; o endereço preenche o carrinho vazio e "Pedir
  de novo" (do último carrinho) já existia na página da conta.
- **E28 parte 1 (0068) e o PR 353:** o link do pedido (`/pedido/<segredo>`), "Meu pedido" (links deste aparelho) e "Seus
  pedidos" (lista da conta, pela `ref`); a geração da sessão do aparelho em `apps/loja/app/meu-pedido/guardados.ts`: tudo
  que o aparelho guarda leva a geração, o que é de geração antiga é descartado, e a saída da conta limpa o aparelho.
- O que faltava: o aviso "pode estar desatualizado", o "Pagar" travado sem internet, as outras páginas sem internet (o
  navegador mostrava a página de erro dele), a rede lenta (esperava a rede para sempre), o logo da casca (quebrava sem
  internet), o último endereço do CONVIDADO (o carrinho, com o endereço, sai depois de cada pedido pago) e "Pedir de novo"
  a partir de um pedido anterior.

## Decisão
1. **Manifesto completo** (H1, H2): `id` fixo (`/cardapio`), descrição, `standalone` (tela cheia, sem a barra do
   navegador) com `display_override`, categorias, `prefer_related_applications: false`, os 3 ícones da marca que já estão
   no repositório (192, 512 e o "maskable" de 512, os mesmos do site; nenhum logo novo; o teste confere que cada arquivo
   existe e tem o tamanho que o manifesto diz) e dois atalhos do toque longo no ícone (Cardápio e Meu pedido). No iPhone,
   as marcas de tela cheia (`apple-mobile-web-app-capable`, título "E-MOTION", ícone de 180).
2. **Sem internet** (H3):
   - O aviso, igual em toda página: **"Sem internet: o cardápio pode estar desatualizado; para pedir, conecte-se."**
   - Vale com o navegador sem rede E quando o cardápio veio guardado no aparelho porque a rede não respondeu (o service
     worker marca a resposta com o cabeçalho `x-loja-do-aparelho`; a loja lê a marca). Uma resposta só para a tela
     (`apps/loja/app/rede.ts`).
   - **O "Pagar" não sai do aparelho** nesse estado: o botão fica travado e o toque mostra "Sem internet: para pedir,
     conecte-se." (nenhuma chamada ao servidor). O preço e a disponibilidade só valem os do servidor: a revisão do carrinho
     e o "Pagar" recalculam tudo como sempre (RC-09); o service worker nunca guarda a revisão, o "Pagar", a conta nem o link.
   - A internet voltou: a loja lê o cardápio de novo na hora (evento `online`) e, enquanto o cardápio for o guardado e o
     aparelho tiver rede, a cada 5 s (a primeira leitura logo depois de a rede voltar às vezes ainda falha; sem rede
     nenhuma, não tenta); o aviso some sozinho e a revisão do carrinho é refeita.
   - **As outras páginas** ("Meu pedido", "Sua conta", o link do pedido) nunca são guardadas (têm dado pessoal). Sem
     internet, o service worker mostra a página **"Sem internet"** (`/sem-internet`, igual para todos, guardada junto com o
     cardápio), com o botão "Ver o cardápio guardado".
   - O logo e os ícones da marca (`/marca/...`) passam a ser guardados (eram os únicos arquivos da casca que quebravam).
3. **Abertura rápida** (H4): a página do cardápio e o cardápio esperam a rede por **3,5 s**; passou disso, o guardado
   aparece na hora (o cardápio, marcado: aviso e "Pagar" travado) e a resposta da rede, quando chegar, só atualiza o
   guardado. Sem guardado, espera a rede.
4. **Último endereço de entrega** (H5, H6):
   - **Conta: no servidor**, como já era (o último endereço revisado com a conta logada; preenche o carrinho vazio em
     qualquer aparelho em que a conta entrar). Nada do endereço da conta fica guardado à parte no aparelho.
   - **Convidado: só neste aparelho**, gravado no "Pagar" que deu certo de uma entrega SEM conta (nem neste "Pagar", nem no
     pedido): bairro, rua, número, complemento, referência e CEP. **Nome e telefone não** (H5).
   - **Não preenche sozinho** (H5, resposta de 18/12/2026). No carrinho sem rua, e só quando o aparelho sabe que não há
     conta logada, a tela mostra o botão **"Usar o último endereço (bairro Y)"**: só o bairro aparece; a rua, o número e o
     complemento só aparecem nos campos depois do toque. Motivo: o **celular emprestado** (ou de mais de uma pessoa). A
     pessoa A pede sem conta; a pessoa B, também sem conta, abre o cardápio no mesmo celular e não pode encontrar a rua e o
     número de A já preenchidos. Pelo botão, B vê no máximo o bairro de A. Se o bairro deixou de ser atendido, o botão
     não aparece.
   - **Segue a geração** (PR 353): gravado com a geração da aba (aba de antes da saída de uma conta não grava e
     recarrega), descartado na leitura se a geração mudou, e **sai com a conta** ("Sair", "Sair de todos", "Apagar a conta",
     sessão terminada por fora com uma conta no aparelho) e com "Apagar o carrinho e o endereço deste aparelho". Some
     sozinho depois de **30 dias** sem um pedido novo (H6, resposta de 18/12/2026; era 90).
5. **"Pedir de novo"** (H7 a H10), em "Meu pedido" (cada pedido deste aparelho) e em "Seus pedidos" (na página "Meu
   pedido" e em "Sua conta"):
   - O servidor devolve os itens do pedido (produto, quantidade, escolha e observação) **conferidos agora pela mesma
     revisão do carrinho** (`revisarPedidoOnline`): `igual` (entra), `preco_mudou` (entra com o preço de AGORA e o aviso
     "O preço mudou: era R$ X, agora é R$ Y.") ou `indisponivel` (**não entra**; aparece em "Não entraram (não estão à venda
     agora)" com o motivo: acabou, fora do horário, delivery pausado, saiu do cardápio, a escolha não existe mais).
   - **Nunca o preço antigo**: o carrinho montado assim passa pela revisão do servidor como qualquer outro, e o "Pagar"
     recalcula de novo e recusa um total diferente do de agora (teste com o total antigo: recusado, nada gravado).
   - O carrinho passa a ter **só** os itens do pedido anterior (substitui; H7), com o jeito de receber dele (se a loja aceitar
     agora); o endereço é o último (da conta ou do aparelho). A passagem para o cardápio é pela memória da aba
     (`sessionStorage`), com a geração e no máximo 10 minutos, e vale uma vez.
   - Resposta mínima: nada de endereço, nome, telefone, valores do pedido anterior nem ids internos; o item indisponível
     vai só com o nome (o do pedido: a pessoa já o viu), a quantidade e o motivo. Um teste fecha a lista de campos.
   - **A observação do item** (texto livre de até 140 letras: a pessoa pode ter escrito o apartamento ou o telefone) segue
     a regra do endereço no link (0068, resposta de 18/12/2026; revisão do PR 358, item 1). **Pelo link**, ela só volta no
     pedido de convidado ou quando o cookie do aparelho é da **conta dona** do pedido; num pedido da conta, quem tem só o
     link (sem sessão, outra conta, o mesmo celular depois do "Sair") recebe os itens sem a observação. **Pela conta**
     ("Seus pedidos"), ela volta sempre: a conta só pede de novo os próprios pedidos.
   - **Só leitura** (RC-01): nenhum pedido, reserva, ticket, baixa, movimento de estoque ou evento; o teste confere as
     contagens depois de pedir de novo várias vezes.
   - Vale para os pedidos com o **link valendo** (a mesma regra `linkVale` da 0068: até 24 h depois do fim, 7 dias no
     máximo, nunca com a conta apagada), que são os que "Meu pedido" e "Seus pedidos" mostram (H8). Pelo link, "não achei"
     responde igual ao link (404, mesma frase); pela conta, só pedido da própria conta ("não encontrado" para o de outra
     conta, de convidado, vencido).
6. **Rotas públicas novas** (H11):
   - `GET /api/loja/pedido/<segredo>/pedir-de-novo`: limite por IP (30/min), **por código** (10/min; no banco, só o resumo)
     e o fusível geral (6.000/min); sem cache, fora da busca.
   - `POST /api/loja/conta/pedir-de-novo` (`{ ref }`): Origin obrigatório, sessão da conta, limite próprio por IP e por
     aparelho (30/min) e fusível (6.000/min).
7. **"Último carrinho"** (H12): o bloco da conta que se chamava "Pedir de novo" (o último carrinho da E26) passa a se
   chamar "Último carrinho", com o botão "Montar o último carrinho", para não confundir com o "Pedir de novo" de cada
   pedido.

## Hipóteses (para o "ok" do responsável)
- **H1.** "Tela cheia" = sem a barra do navegador (`standalone`); a barra do celular (hora, bateria) continua. O modo que
  esconde até a barra do celular (`fullscreen`) é para jogos e vídeo.
- **H2.** Os ícones são os da marca que já estão no site (a xícara, a chama e o raio); dois atalhos no toque longo:
  Cardápio e Meu pedido.
- **H3.** O aviso sem internet é a frase pedida, igual em toda página; o "Pagar" fica travado também quando a rede não
  responde (o celular "acha" que tem internet, mas não chega nada).
- **H4.** A rede tem **3,5 s** para responder antes de o cardápio guardado aparecer; com rede, a loja tenta de novo a cada
  5 s.
- **H5. RESPONDIDA (18/12/2026, "Ok, usar o botão").** Convidado: o aparelho lembra **só o endereço** (com bairro,
  referência e CEP); nome e telefone, não. E o endereço **não preenche sozinho**: o botão "Usar o último endereço (bairro
  Y)" mostra só o bairro, e a rua aparece depois do toque. Cenário do **celular emprestado**: A pede sem conta; B, também
  sem conta, abre o cardápio no mesmo celular. Antes, B encontrava a rua e o número de A já preenchidos; agora B vê só o
  botão com o bairro, e a rua só aparece se tocar. (Proposta original: preencher sozinho; mudou na revisão do PR 358.)
- **H6. RESPONDIDA (18/12/2026).** O endereço do convidado fica **30 dias** sem um pedido novo (era 90, o tempo da sessão
  da conta: num celular compartilhado, menos tempo guardado é menos exposição) e sai com a saída de qualquer conta no
  aparelho e com "Apagar o carrinho e o endereço deste aparelho".
- **H7.** "Pedir de novo" **substitui** o carrinho (não soma ao que já estava).
- **H8.** "Pedir de novo" vale para os pedidos que aparecem em "Meu pedido" e "Seus pedidos" (link valendo: até 24 h
  depois do fim, 7 dias no máximo). Para pedidos mais antigos, a conta tem o "Último carrinho". Uma lista mais longa de
  pedidos na conta seria decisão própria.
- **H9.** Volta a quantidade **pedida** e o jeito de receber do pedido anterior. Como fica no código (conferido na revisão
  do PR 358, item 3): no pedido online, a equipe não tira nem cancela item por item (a regra `recusarPedidoOnline`); ela
  cancela o pedido inteiro ("Cancelar pedido online pago", por falta ou outro motivo), e esse cancelamento é um registro à
  parte (`pedido_item_cancelamento`), que não marca o item como tirado. Por isso o item cancelado depois volta inteiro,
  na quantidade pedida. Só fica de fora o que foi tirado ANTES de ir para a produção (`removido_em`: o "–" da comanda e o
  envio por partes), o que o pedido online não tem. Teste: pedido pago, cancelado por falta, "Pedir de novo" com os 3
  itens nas quantidades pedidas.
- **H10.** Pedido **não pago** (o Pix venceu, o cartão foi recusado) também pode ser pedido de novo.
- **H11.** Limites: pelo link, 10 por minuto por código e 30 por IP; pela conta, 30 por aparelho e por IP.
- **H12.** O bloco da conta vira "Último carrinho" ("Montar o último carrinho").

## Alternativas descartadas
- **Guardar o carrinho de cada pedido no aparelho** (para "Pedir de novo" sem perguntar ao servidor): o servidor já tem os
  itens de verdade e o preço da venda (para avisar o que mudou); guardar mais no aparelho seria mais coisa para limpar na
  saída da conta.
- **Pôr no carrinho o item indisponível, com o problema marcado:** o cliente teria de tirá-lo à mão para pagar; fora do
  carrinho, com o motivo na lista, é mais claro.
- **Servir a página do cardápio no lugar das outras sem internet:** a página do cardápio não sabe abrir em outro endereço;
  a página "Sem internet" é pequena, igual para todos e diz o que fazer.
- **Guardar "Meu pedido" ou a conta para ver sem internet:** têm dado pessoal (nome, endereço); o service worker não
  guarda nada com dado de cliente.
- **"Cache primeiro" na página do cardápio** (mais rápido sempre): depois de uma publicação, o aparelho ficaria com a tela
  velha até a segunda visita. A espera de 3,5 s pela rede dá a abertura rápida no sinal fraco sem isso.

## Consequências
- Sem migração; o papel da loja não muda (o "Pedir de novo" lê o que a loja já lia para o link e o pagamento).
- Mais uma página pública (`/sem-internet`) e duas rotas (com limite). O service worker guarda também as imagens da marca.
- "Pedir de novo" faz a revisão inteira (preço e disponibilidade de cada item): por isso os limites próprios.
- A troca de versão (publicação nova) continua apagando o cache antigo ao ativar o service worker novo.
- Observação técnica (revisão do PR 358, item 4; não corrigida aqui, fica para outro PR): quando o provedor não responde,
  o worker de conferência dos pagamentos não atualiza `conferida_em` (`packages/dominio/src/loja-pagamento.ts`, a volta
  da conferência). A volta trata até 20 por vez, do mais antigo: até 20 pagamentos sem resposta ficam sempre na frente da
  fila e os de trás esperam. Anotado em `cerebro/para-voce-fazer.md` como item técnico.
- Fica para depois: a parte 3 da E28 (avisos por notificação, decisão **0071**); publicar nas lojas de aplicativos (RC-08: "evolução e só se
  fizer falta"); uma lista mais longa de pedidos na conta (H8).

## Critério de aceite e evidência
- `packages/dominio/testes/loja-pedir-de-novo.teste.ts` (PostgreSQL real, papel `erp_loja`): os mesmos itens com o preço
  de agora; preço mudado avisado; o que acabou, o delivery pausado e o produto fora do cardápio não entram; o carrinho
  montado assim é recalculado e o total antigo é recusado; nada de pedido, reserva, ticket, estoque ou evento (5 leituras);
  link errado ou vencido; a conta só pede de novo os próprios pedidos; a conta apagada invalida na hora; no pedido da conta,
  pelo link, sem sessão e com outra conta os itens voltam sem a observação (lista fechada de campos sem ela) e com a conta
  dona, com ela; o pedido cancelado depois de pago volta inteiro (H9).
- `apps/loja/testes/pedir-de-novo-api.teste.ts`: a mesma resposta 404 do link; o limite por código (padrão 10, de IPs
  diferentes e sem IP) e por IP; o código nunca na tabela dos limites; a observação pelo cookie (sem cookie, outra conta,
  cookie inválido: sem ela; conta dona e convidado: com ela); pela conta: Origin, outra conta, sem conta, formato e o
  limite próprio.
- `apps/loja/testes/service-worker.teste.ts`: o que é guardado (nada de conta, revisão, pagar, link), a página "Sem
  internet", a espera de 3,5 s, a marca do cardápio guardado, o manifesto.
- `apps/gestao/testes-tela/loja-aplicativo.spec.ts` (celular claro e computador escuro): o manifesto e os ícones (tamanho
  conferido no arquivo); sem internet, o cardápio abre com o aviso, o "Pagar" não chama o servidor, as outras páginas
  mostram "Sem internet", a internet volta e tudo volta; a rede que não responde e a rede lenta; o último endereço do
  convidado (não preenche sozinho: o botão com o bairro, a rua só depois do toque; 29 dias aparece, 31 não; geração antiga
  descartada; sai com a conta; a conta não vê o botão; não guarda o da conta); "Pedir de novo" em "Meu pedido"
  (preço de agora avisado, o que acabou fora, vale uma vez, geração antiga descartada) e em "Seus pedidos" (sem internet,
  avisa e fica na página).
- Mutações: cada regra quebrada de propósito deixa algum teste vermelho (lista no relatório da sessão e no cérebro).
