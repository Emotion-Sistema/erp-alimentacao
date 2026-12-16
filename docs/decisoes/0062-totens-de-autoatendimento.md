# 0062: totens de autoatendimento como novo ponto de venda do canal loja

- Data: 16/12/2026
- Status: proposta. Nenhum código. As hipóteses H1 a H10 aguardam o "ok" do responsável; a escolha da maquininha
  integrada (adquirente, modalidade e aparelho) e a forma de entregar a nota no totem aguardam o dono e o contador.
- Assunto da sessão: auditoria do sistema e arquitetura dos totens (ideia nº 20; RC-03, linha "Totem de autoatendimento")

A auditoria completa, com as evidências (arquivo, função, tabela, linha), está em `cerebro/frentes/totens.md`.

## Contexto
Fatos (lidos no código em 15/12/2026, `main` em 3d01812):
- Não existe código de totem. O RC-03 já previa "Totem de autoatendimento: pedido e pagamento na loja", como Evolução.
  O roteiro E01 a E36 não tem etapa para ele.
- O pedido do salão é **pós-pago**: vai à cozinha antes do Pago, e a conta paga trava o pedido (`pedidos.ts:187`).
- Só o pedido online é **pago antes do preparo**: `pagarPedidoOnline` (`loja-pagamento.ts:156`) recalcula tudo no
  servidor, confere o total visto, reserva o estoque e cria `loja_pedido` e `loja_pagamento`. A confirmação autenticada do
  provedor (`tratarPagamentoOnlineNaTrx`, :607) chama `enviarRodadaNaTrx`: baixa única, tickets e outbox. O gatilho do
  banco `loja_rodada_so_com_pagamento` (migração 0077) vale para todo pedido com linha em `loja_pedido`. Há devolução
  automática (`loja-estorno.ts`) e o estado "incerto" do cartão.
- Esse caminho está preso ao delivery: grava `canal='delivery'` fixo (`loja-pagamento.ts:234`), usa preço, horário e
  margem do delivery e limita por telefone, conta e IP.
- `pedido.canal` aceita só `loja` e `delivery`, e `pedido.tipo` só `mesa`, `balcao` e `retirada` (migração 0031).
  Criar um canal novo mexe em cerca de 6 restrições do banco, na função `situacao_de_venda` e em cerca de 30 pontos de
  código.
- No canal `loja`, o supervisor pode liberar a venda sem saldo (`pedidos.ts:421,600`). O delivery é rígido.
- A porta de cartão (`cartao-provedor.ts`) é só de cartão online tokenizado no navegador. Não há maquininha integrada,
  TEF nem terminal Android de pagamento. Também não há provedor real: Pix, cartão e nota fiscal só têm simulador.
- O único aparelho com identidade é o tablet da cozinha (`estacao`, token com resumo, revogável, `tipo='cozinha'`).
  Nenhum aparelho tem "última conexão".
- Pagamento sem caixa (online) não entra em `fin_lancamento` e não existe conciliação com o provedor.
- Estoque, produto e ficha não têm unidade: o sistema é de uma loja só.
- Não há senha numérica para chamar o cliente, painel de retirada nem impressão de comprovante (só `window.print()`).

Hipóteses: H1 a H10, abaixo.

## Decisão
1. O totem é um **novo ponto de venda do canal `loja`**, e não um sistema à parte nem um canal novo: mesmos preços,
   horários, cardápio e estoque da loja física (H1, H2).
2. O pedido do totem usa o **motor de "pagar antes do preparo" da loja online, generalizado**: um campo
   `ponto_de_venda` (`online` | `totem`) e `totem_id` em `loja_pedido`; o canal do pedido vem do ponto (`delivery` no
   online, `loja` no totem). Assim o totem herda a chave do carrinho, a reserva, a confirmação só pelo provedor, a baixa
   única, o gatilho do banco, a devolução automática e a tela Devoluções online. Nada disso é copiado.
3. No totem **não existe liberação sem saldo**: ele é rígido como o delivery (não há pessoa ao lado).
4. **App próprio `apps/totem`** (RC-03: uma experiência por função), só de tela: tela cheia, toque, letra grande. Ele não
   calcula preço nem decide nada. Papel de banco próprio **`erp_totem`**, gerado como o `erp_loja` em `papeis-regras.ts`.
5. **Identidade do aparelho** no molde da estação da cozinha: cadastro, pareamento pelo gerente logado, token com resumo
   no banco, revogação, batimento e alerta "totem sem sinal". Autor técnico `sistema.totem`. Limites por aparelho, não por
   IP (todos os totens saem pelo mesmo IP).
6. **Porta nova `ProvedorCartaoPresencial`**, separada da porta de cartão online: iniciar cobrança num terminal pareado,
   consultar, cancelar ou desfazer, aviso autenticado. A modalidade (pela nuvem ou TEF/SDK local) só se escolhe depois da
   documentação oficial e do contrato do adquirente; nada é presumido (CLAUDE.md: não inventar API nem compatibilidade).
   Dado de cartão nunca toca o servidor.
7. **Pix** usa a porta, a rota de aviso e a conferência do worker que já existem; o QR Code aparece na tela do totem.
8. **Sem internet, o totem não vende** ("Indisponível no momento"). A decisão do estoque e a confirmação do pagamento
   moram no servidor.
9. **Senha diária por unidade** para chamar o cliente, mostrada na tela final e, depois, no painel de retirada (TV).
10. Pagamentos sem caixa (online e totem) entram no financeiro e na conciliação numa construção única, que serve os dois.

### Hipóteses (para o "ok")
- **H1** O totem usa o mesmo preço da loja (sem preço próprio).
- **H2** O totem usa os mesmos horários de venda da loja.
- **H3** O totem oferece "Comer aqui" (`tipo='balcao'`) e "Levar" (`tipo='retirada'`).
- **H4** Pede só o nome para chamar, opcional; sem conta, sem histórico e sem cadastro no totem (aparelho compartilhado).
- **H5** Sem desconto de funcionário e sem convênio no totem na primeira versão (ficam para depois, pelo código de uso
  único da 0061).
- **H6** Sem internet, o totem não vende.
- **H7** "Vende no totem" por produto, ligado por padrão para o que vende na loja.
- **H8** Inatividade: o carrinho zera depois de 90 segundos sem toque, com aviso de 15 segundos antes.
- **H9** Quem entrega o pedido do totem é o atendente (marca Entregue), como no salão; o pedido fecha com Pago + Entregue.
- **H10** Primeira versão só com Pix; o cartão entra quando houver adquirente escolhido e aparelho testado na loja (RC-04).

## Alternativas descartadas
- **Canal novo `totem`**: cerca de 6 restrições do banco, a função `situacao_de_venda` e cerca de 30 pontos de código.
  Só compensa se o totem precisar de preço ou horário próprios (H1 e H2 dizem que não). Fica como caminho se isso mudar.
- **Tabelas próprias `totem_pedido` e `totem_pagamento`**: duplicariam a máquina de estados do pagamento e os gatilhos, a
  parte mais delicada do sistema, revista pelo revisor em várias rodadas.
- **Totem como terminal do caixa** (`caixa_terminal`): a sessão de caixa exige operador humano e fundo de troco.
- **Totem dentro do `apps/loja`**: misturaria aparelho da casa com público da internet; desligar um afetaria o outro.
- **Venda sem internet**: contraria o RC-01 e o RC-09 (estoque e pagamento decididos no servidor).

## Consequências
- Benefício: o totem nasce com as garantias do pedido online (uma baixa, só vai à cozinha pago, devolução automática) e
  com a disponibilidade real do RC-09.
- Custo: generalizar `pagarPedidoOnline` e as telas que supõem "pedido online = delivery" (por exemplo, as contas abertas
  do caixa filtram `canal='loja'` em `caixa-conta.ts:350` e passariam a mostrar os pedidos do totem). Precisa de testes
  contra PostgreSQL real e do revisor.
- Dependências: Pix real (E19 parte 2, Itaú), adquirente e aparelho para cartão, emissor fiscal real (E20 parte 2),
  produção no ar (E23), financeiro dos pagamentos sem caixa e conciliação (E30).
- Riscos: o navegador não imprime em silêncio nem fala com maquininha USB; pode ser preciso um aplicativo nativo ou agente
  local no totem (RC-03: nativo só com periférico). Modo quiosque e travamento do Android precisam do aparelho exato.
- Fases propostas (T0 a T8) em `cerebro/frentes/totens.md`. Regra do projeto: a generalização do pagamento e a porta do
  cartão presencial vão em PRs separados, cada um com o revisor.

## Critério de aceite e evidência
- Pedido do totem só vai à cozinha com o pagamento confirmado pelo provedor, com uma baixa, mesmo com aviso repetido,
  toque duplo e pedidos simultâneos do caixa, do delivery e do totem (testes contra PostgreSQL real, skill
  `teste-idempotencia-estoque`).
- Totem revogado não lista cardápio nem cria pedido; totem sem sinal gera alerta aos gerentes.
- Relatório de vendas e histórico separam o que veio do totem.
- Teste na loja com o aparelho exato do totem e da maquininha, registrado (RC-04).
