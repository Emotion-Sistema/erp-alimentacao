# 0033: disponibilidade calculada do estoque, botão "acabou" e horário no servidor (E12, RC-09)

- Data: 03/12/2026
- Status: aceita (ok do responsável em 03/12/2026: "Comece E12 e faça-a completamente")
- Assunto da sessão: E12 disponibilidade

## Contexto
O RC-09 (seções 2 e 2a) pede que o estoque decida sozinho o que está à venda: o produto some quando
o ingrediente zera e volta com a entrada; selo de "últimas unidades"; margem de segurança por
ingrediente no canal online; botão "acabou" na cozinha com tarefa de contagem; venda liberada sem
saldo também pede contagem; horário de venda imposto pelo servidor. Já existem: L = F − B − R
(E09, decisão 0027), reserva de pedido aguardando pagamento (E11 parte 4, decisão 0031), fichas com
fração exata (E08), horários e pausas (E07, decisão 0016) e avisos por cargo (decisão 0013).

## Decisão
**Parte 1, regra no servidor (migração 0036):**
1. **Porções vendáveis = livre ÷ ficha**, por item da ficha, o menor. Livre = em uso + guardado, sem
   bloqueado, sem vencido, menos as reservas ativas de pedidos. Conta em frações exatas (sem float).
   Preparo conta o que está **pronto**, nunca a matéria-prima crua.
2. **Situação do produto** (`calcularDisponibilidade`): `disponivel`, `ultimas` (1 a 3 porções),
   `esgotado` (0), `acabou` (marcado pela produção) ou `fora_do_horario` (com o motivo e a hora em
   que volta). O número de porções é informação para a gestão; o atendente e o cliente veem só o selo.
3. **Tamanhos e adicionais:** cada tamanho usa a ficha própria ou, sem ela, a do produto; o produto
   vale pelo melhor tamanho. Tamanhos e adicionais sem estoque saem na lista de esgotados. Grupo de
   adicionais obrigatório (mínimo > 0) limita o produto pela melhor opção do grupo.
4. **Combo:** cada parte vale pela melhor opção (opção inativa, fora do horário, "acabou" ou com
   tamanho fixo desativado conta 0); o combo vale pela pior parte. Valem os adicionais obrigatórios do
   próprio combo, nunca os das opções (na venda os das opções não são cobrados nem baixados). Parte em
   que nenhuma opção está no horário deixa o combo "fora do horário", com a hora em que volta.
5. **Sem ficha completa, sem limite** (hipótese): produto sem ficha, com ficha inativa ou com pendência
   aparece disponível, sem número. A ficha é o que liga o produto ao estoque (E08).
6. **Margem do delivery** (`estoque_margem_online`, histórico, vale a última): o gerente geral
   (`compras.gerenciar`) define por item; vale em cada área de onde o item sai. O delivery desconta a
   margem na disponibilidade, na reserva do pedido e **na transação do envio** quando o pedido não tem
   reserva ativa (reserva expirada, pagamento na entrega): o canal online é rígido (RC-09). Com reserva
   ativa, a margem já foi respeitada ao reservar e o envio só converte. A loja não desconta (quem está
   no salão vê a cozinha), por isso pode vender o que a margem segura.
7. **Botão "acabou"** (`produto_acabou` e `produto_acabou_fim`, imutáveis; um aberto por produto,
   garantido no banco, que trava o produto antes de conferir): só a **cozinheira** (`producao.sensivel`, exclusiva pela matriz da decisão 0011;
   na estação pede o código de novo). O produto sai de todos os canais; nasce o aviso
   `estoque.contar_acabou` para quem cuida da área de cada item da ficha (sem ficha: supervisor e
   gerente geral). Tocar de novo não duplica (trava no produto). "Voltou" encerra o registro e o estoque
   volta a decidir. Hipótese: o supervisor não marca "acabou" de bebida do salão; se precisar, muda a matriz.
8. **Onde vale cada barreira:**
   - horário: no **lançamento** do item e na reserva (o item já lançado vai, mesmo que o horário acabe
     durante o pedido);
   - "acabou": no lançamento, no **envio** (mesmo com liberação do supervisor) e na reserva, olhando o
     item e cada parte do combo (o combo inteiro também pode ser marcado);
   - saldo: só na transação do envio (RC-01), como já era. O número na tela é informação, não garantia.
9. **Venda liberada sem saldo** (válvula da loja física, decisão 0031): depois do envio, nasce o aviso
   `estoque.contar_venda_sem_saldo` para quem cuida da área de cada item que faltou.

**Parte 2, telas e cardápio:**
10. `GET /api/cardapio` traz `situacao` e `voltaAs` (hora em que volta), nunca o número de porções.
11. **Novo pedido:** cada cartão mostra o selo (Últimas unidades, Esgotado, Acabou, Volta às 11:00).
    Esgotado, acabou e fora do horário ficam à vista, mas não lançam; item já na comanda que deixou de
    poder ser vendido avisa "tire da comanda". O cardápio se atualiza a cada 30 segundos.
12. **Produção:** seção "O que está à venda agora" (`GET /api/producao/venda`, `producao.ver`) com a
    situação de cada produto (combos fora: marca-se a parte, e o combo acompanha sozinho), o
    número de porções para a equipe da cozinha e quem marcou "acabou". Botões "Acabou" e "Voltou"
    (`POST /api/producao/acabou` e `/voltou`) só para a cozinheira. No tablet da estação, o toque pede
    o código de novo (ação sensível); a tela da estação ganha o botão na E14.
13. **Estoque:** a gaveta do item ganha "Margem do delivery" (`GET`/`POST /api/estoque/margem`), só para
    quem cuida das compras.

## Consequências
- Testes de tela que lançam pedido não podem depender da hora: o cardápio do teste é servido com tudo
  "à venda" (a regra do horário é testada contra o banco, com horas montadas).
- O site e o delivery (E13 em diante) leem a mesma função; nunca digitam o que está à venda.
- O cálculo lê o estoque inteiro da unidade por chamada; se ficar lento com muitos itens, guarda-se em
  memória por poucos segundos (sem mudar a regra, porque a transação do envio é que decide).
