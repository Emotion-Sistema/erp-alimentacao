# 0051: loja online, delivery próprio sem pagamento (E26)

- Data: 09/12/2026
- Status: proposta (parte 1 construída na branch `feat/e26-loja-parte1`; hipóteses H1 a H14 aguardam o "ok")
- Assunto da sessão: E26, loja online (RC-08, RC-21, RC-07 §11, RC-09, RC-10 §7, RC-13 §3a)

## Contexto
Fatos:
- Em 09/12/2026 o responsável escolheu fazer a E26 agora e **aceitou a mudança no roteiro**: a E26 passa na frente das
  partes do site que faltam (E25.4 a E25.7). Registrado em `docs/03-roteiro-de-fases.md`.
- A E26 é **sem pagamento online** (E27). Regra inegociável: pedido pago online só vai para a cozinha depois da
  confirmação autenticada do provedor; o retorno da tela do cliente nunca libera pedido. Logo, nesta etapa **nenhum
  pedido online entra no fluxo do RC-01** (não cria pedido, ticket, reserva nem baixa).
- Critério da etapa no roteiro: **"Preço e taxa calculados no servidor"**. O RC-08 pede ainda: só aparece como
  disponível o que o estoque permite (RC-09, com a margem de segurança dos itens críticos), estimativa pela fila real
  (RC-10 §7), área e taxa, horário, pausa manual, prazo ajustável e limite de pedidos por faixa, dados pessoais mínimos.
- Já existiam: o canal `delivery` com preço próprio (produto, tamanho, adicional, opção de combo; decisão 0021), o
  horário de venda e a pausa por canal (decisão 0016), a disponibilidade por canal com a margem online (decisão 0033),
  a estimativa pela fila (decisão 0037), a página da mesa pelo QR (RC-20, decisão 0034) no app `loja`, a vitrine do site
  (decisão 0040) e o limite de requisições público (`limite_publico`).
- Não há serviço de CEP, mapa ou frete contratado, e nada disso pode ser inventado.

## Decisão
1. **Ordem do roteiro.** E26 antes de E25.4 a E25.7 (responsável, 09/12/2026).
2. **E26 em partes, uma branch e um PR cada:**
   - **Parte 1 (esta):** a loja e o carrinho com o cálculo no servidor, e a tela Loja online na gestão.
   - **Parte 2:** o cliente e os descontos: identificação leve (nome e telefone) e conta opcional (RC-21: login sem
     senha, último endereço, "pedir de novo"), com dados mínimos, consentimento e exclusão a pedido; desconto de
     funcionário de 15% sobre produtos e frete, sem acumular (vale o maior, RC-13 §3a); convênio no delivery pelo
     encaixe já pronto da 0047 (`foraDaRegra(..., "delivery")`); aplicativo instalável e cardápio em cache sem conexão.
   - **Parte 3:** "Combina com" no carrinho (P2 / O20 da agenda de sugestões), que precisa de cadastro na gestão.
3. **A loja do cliente é o app `loja`** (o mesmo da mesa), na página `/cardapio` (com o atalho `/pedir`). A página nasce
   pronta (igual para todos) e busca os dados no servidor pelo navegador. O carrinho fica **só no aparelho** do cliente.
4. **Três rotas públicas, sem login** (`apps/loja/src/servidor/loja-online.ts`):
   - `GET /api/loja/cardapio`: a loja agora (aberta ou não e por quê, formas de receber, mínimo, frete grátis, faixa
     cheia, aviso do pagamento), os produtos com o **preço e a situação do delivery** e os bairros atendidos com a taxa;
   - `POST /api/loja/revisar`: recebe só as escolhas (produto, tamanho, adicionais, combo, quantidade, observação, forma de
     receber, bairro e endereço) e devolve **toda a conta feita no servidor**: preço de cada item, subtotal, taxa, frete
     grátis, total, quanto falta para o mínimo, a previsão e o que impede fechar o pedido. Não grava nada;
   - `POST /api/loja/pedir` ("Pagar"): **sempre recusa** (409, "Pagamento online em breve") e não grava nada. O botão
     "Pagar" da tela fica desligado com o mesmo aviso.
   Formato estrito: **preço, total, taxa ou desconto vindos do navegador são recusados** (400), nunca usados.
5. **Proteção da superfície pública:** limite de requisições em toda rota nova (por IP atrás do nosso proxy, por
   carrinho e um teto geral por rota), origem conferida no POST, corpo de até 16 KB, resposta sem cache e fora da busca,
   erro sem detalhe técnico, nada interno na resposta (custo, estoque em número, ficha, tempo de preparo, nome de
   funcionário). Os ids de produto, tamanho, adicional, combo e bairro são as referências do pedido (como na mesa).
   Repetição: revisar é só leitura (repetir não muda nada); cada carrinho tem uma chave sorteada no aparelho, que a E27
   usará como chave única do pedido e da cobrança.
6. **Banco, migração 0068** (só adiciona, reversível): `loja_online_config` (as regras, uma linha por mudança com quem e
   quando; vale a última; `pagamento_online` e `pagar_na_entrega` com CHECK que só aceita "desligado"),
   `loja_online_bairro` e `loja_online_bairro_versao` (área de entrega: nome, taxa, tempo de entrega, ativo; uma versão
   por mudança) e o índice `pedido_delivery_aberto_em` (contagem da faixa). Tudo só por inserção (gatilhos recusam mudar,
   apagar e truncar), na auditoria com antes e depois (RC-17).
7. **Permissão nova `delivery.configurar`** (hipótese H6): ver e mudar as regras e os bairros. A pausa e os horários do
   delivery continuam nas rotas de sempre (`horarios.gerenciar`). Tabela da decisão 0011 atualizada.
8. **Gestão:** seção nova **Loja online** nas Configurações num lugar só (decisão 0042, parte 8; visual Balcão), sem
   endereço antigo: situação agora e pedidos na faixa, pausar e retomar a loja online, formas de receber, pedido mínimo,
   frete grátis, limite por faixa, prazo a mais (estes entram na barra "Alterações não salvas"), bairros atendidos (gaveta,
   grava na hora) e o pagamento como "Em breve". Os horários do delivery ficam em "Loja e horários" (link).
9. **Contas no domínio** (`packages/dominio/src/loja-online.ts` e `loja-online-comum.ts`): o cardápio da unidade passou a
   aceitar o canal (`cardapioDaUnidade(db, unidade, "delivery")`) e a estimativa ganhou `unidadesDasPartes`, a mesma conta
   da fila usada pela comanda.

## Hipóteses para o "ok" do responsável
- **H1. Área de entrega por lista de bairros.** O cliente escolhe o bairro numa lista; bairro fora da lista não pede
  entrega (pode retirar). Cada bairro tem uma **taxa fixa** e um **tempo de entrega**. Sem CEP automático, distância ou
  mapa (nenhum serviço de fora). O CEP é opcional e só tem o formato conferido.
- **H2. Pedido online (entrega e retirada) usa o preço e o horário do canal delivery.** A taxa só existe na entrega.
- **H3. Pedido mínimo e frete grátis sobre o valor dos produtos** (sem a taxa); frete grátis "a partir de" (igual ou
  acima). Os dois são opcionais; de fábrica, desligados.
- **H4. Limite por faixa:** conta os pedidos do delivery abertos desde o começo da faixa de agora (15, 30 ou 60 minutos,
  no relógio cheio: 12:00, 12:30...), sem os cancelados. Faixa cheia: a loja pede para tentar a partir da faixa seguinte.
  Nesta etapa só o atendente abre pedido do delivery; na E27 o pedido online pago entra na mesma conta. Pedido agendado
  (O2) fica para depois.
- **H5. Previsão do cliente** = fila real da cozinha (E16, como pedido para levar: soma a embalagem) + o "prazo a mais"
  da gestão + o tempo de entrega do bairro.
- **H6. Quem configura a loja online:** sócios, administrador e gerente (`delivery.configurar`, como o preço no site). A
  pausa e os horários: os mesmos cargos (`horarios.gerenciar`).
- **H7. Pagar na entrega: desligado** e travado no banco até o responsável decidir (o RC-08 deixa a escolha à casa; a O23
  sugere liberar só para quem já pediu antes).
- **H8. Carrinho e endereço só no aparelho do cliente** (memória do navegador) até a conta do cliente (parte 2), com o
  botão "Apagar o carrinho e o endereço deste aparelho". O servidor não guarda nada do carrinho.
- **H9. Quantidade acima do que dá para vender:** a revisão recusa o item sem dizer o número ("Não temos essa
  quantidade agora"). O número de porções nunca vai ao cliente.
- **H10. Limites de requisições por minuto:** cardápio 120 por IP e 6.000 no total; revisar 60 por IP, 40 por carrinho e
  3.000 no total; pagar 10 por IP, 10 por carrinho e 600 no total. Carrinho com até 30 linhas e até 20 de cada.
- **H11. O preço aparece sempre na loja online** (é a página de pedir; quem pede precisa ver o preço, como a sacola na
  decisão 0040 item 4). O preço no site continua ligado ou não pelos gerentes (E25.2).
- **H12. A loja online é a da unidade do site** (a casa tem uma loja só).
- **H13. Sem fotos dos produtos na parte 1.** A loja mostra nome, preço e situação; as fotos entram quando o cardápio do
  site e o da loja forem a mesma página (RC-07 §11.1).
- **H14. Bairros de exemplo na semente** ("Centro (exemplo)", "Jardim Exemplo", "Vila Exemplo" e um desativado) só para a
  homologação funcionar até a casa cadastrar os bairros de verdade.

## O que depende do responsável
- A lista de bairros atendidos, com a taxa e o tempo de entrega de cada um (pendência antiga do roteiro: E26 e E29).
- Pedido mínimo, frete grátis e limite por faixa (ou deixar desligados).
- Pagar na entrega: sim ou não (e para quem).
- Provedor de pagamento com conta de testes (E27).

## Alternativas descartadas
- **Criar já o pedido "aguardando pagamento".** Abriria um caminho de pedido online antes da confirmação do provedor;
  fica para a E27, junto com a reserva de estoque.
- **CEP automático, distância ou mapa.** Seria serviço de fora (às vezes pago), sem contrato; a lista de bairros resolve
  o começo e não impede trocar depois.
- **Carrinho guardado no servidor.** Guardaria dado pessoal (endereço) de quem nem pediu; no aparelho basta até existir a
  conta do cliente.
- **Tela própria para a Loja online.** A decisão 0042 juntou as configurações num lugar só; uma tela a mais seria um
  endereço novo para o mesmo tipo de ajuste.
- **Reaproveitar `horarios.gerenciar` sem ação nova.** Funcionaria hoje (os mesmos cargos), mas taxa e mínimo são
  dinheiro do pedido: uma ação própria deixa a decisão de quem pode visível e testada na matriz.

## Consequências
- O cliente já monta o pedido e vê o total certo, mas ainda não consegue pedir: o aviso "Pagamento online em breve"
  aparece na loja e no botão "Pagar". A loja online fica pronta para a E27 ligar o pagamento sem refazer as contas.
- A loja online usa o mesmo cadastro, os mesmos horários, a mesma disponibilidade e a mesma fila da casa: nada é
  digitado duas vezes.
- O site (E25) ainda mostra os botões iFood e WhatsApp; o "Fazer pedido" do site aponta para a loja online quando o
  pagamento existir (E27) ou antes, se o responsável quiser.

## Critério de aceite e evidência
Testes contra PostgreSQL real (`packages/dominio/testes/loja-online.teste.ts`, `apps/loja/testes/loja-online-api.teste.ts`):
preço e taxa recalculados no servidor; valor adulterado recusado; item esgotado, "acabou" e quantidade acima do estoque
não entram; loja pausada, delivery fechado, forma de receber desligada; bairro fora da área ou desativado; pedido mínimo;
limite por faixa (cancelado não conta); previsão com o tempo do bairro e o prazo a mais; **nenhum pedido, rodada, item,
ticket, reserva, movimento de estoque ou evento na outbox nasce** ao revisar e ao "pagar" (cinco vezes seguidas); o
banco recusa ligar o pagamento; permissões da configuração (e a recusa na auditoria); histórico só de inserção; limite
de requisições por carrinho, por IP e no total; erro sem detalhe técnico; nada interno na resposta pública.
Testes de tela (`apps/gestao/testes-tela/loja-online.spec.ts`): a loja no celular (390), tablet (1280) e computador
(1440), no claro e no escuro, do cardápio ao resumo com o "Pagar" desligado; carrinho guardado ao recarregar; pausa pela
gestão fecha a loja online; bairro novo e pedido mínimo valem na hora; a seção nos três tamanhos e nos dois temas;
supervisor sem a seção. Treino: a faixa aparece na loja online de treino.
