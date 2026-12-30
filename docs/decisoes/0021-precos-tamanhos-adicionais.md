# 0021: preço do delivery, tamanhos e adicionais (produtos completos, parte 1)

- Data: 19/11/2026
- Status: aceita
- Assunto da sessão: passo 3 do plano de 19/11/2026 (produtos completos)

## Contexto
Respostas do responsável (19/11/2026, decisão 0018): os preços são **diferentes na loja e no
delivery** ("a ideia é juntar tudo no futuro"), e foto, tamanhos, adicionais e combos devem ter
**toda a base e as telas prontas**, para a equipe só cadastrar depois. Ainda não há cardápio real.
O pedido (E11) vai precisar de uma regra única e testada para o preço de cada item.

## Decisão
1. **Preço do delivery** (migração 0015): o produto tem o preço da loja e, se for diferente, o do
   delivery (`preco_delivery_centavos`). **Vazio = igual ao da loja.** "Juntar no futuro" é só
   limpar o campo (ou a coluna), sem migrar dados.
2. **Tamanhos** (`produto_tamanho`): cada tamanho soma um **acréscimo** ao preço do produto (0 no
   menor), com acréscimo próprio no delivery opcional (vazio = igual ao da loja). Produto com
   tamanho ativo só se vende com um tamanho escolhido. Até 10 por produto. A tela manda a lista
   completa, na ordem: o que sai fica inativo (nada se apaga) e pode voltar com o mesmo id.
3. **Adicionais em grupos reutilizáveis** (`grupo_adicional`, `adicional`,
   `produto_grupo_adicional`): um grupo ("Ponto da carne", "Turbine seu lanche") serve para vários
   produtos. Cada grupo tem **mínimo e máximo de escolhas** (mínimo 0 = opcional; 1 ou mais =
   obrigatório). Cada item tem preço (pode ser 0), preço no delivery opcional e **quantas vezes
   entra no mesmo item** (1 a 10, ex.: bacon extra até 3x). Grupo obrigatório ativo precisa ter
   itens ativos que bastem para o mínimo. Tela própria: Cadastros → Adicionais.
4. **Regra única do preço do item** (`precoDoItem`, em `produtos-comum`): preço do produto no canal
   + acréscimo do tamanho no canal + soma de (preço do adicional no canal × quantidade). Confere:
   produto ativo, tamanho do próprio produto, adicional de um grupo ativo ligado ao produto, item
   ativo, mínimo e máximo de cada grupo, vezes por item, nada repetido. A tela usa a mesma função
   para mostrar a prévia; o servidor (`calcularPrecoDoItem`) relê tudo do banco e **nunca usa preço
   vindo da tela**. Tudo em centavos inteiros.
5. Concorrência: gravar produto continua na trava da lista de produtos; ligar um grupo novo ao
   produto lê o grupo com `FOR SHARE`, e alterar o grupo o lê com `FOR UPDATE`, então desativar um
   grupo enquanto outro o liga termina sempre consistente (teste determinístico com duas conexões:
   a ligação espera a trava do grupo e, se ele foi desativado, é recusada).
   Num item ou tamanho que já existe, campo ausente fica como está; só `null` limpa o preço do
   delivery (volta a ser igual ao da loja).
6. Auditoria com antes e depois do produto (com tamanhos e grupos) e do grupo (com itens).

## Hipóteses (reversíveis; a confirmar com o uso)
- Tamanho como **acréscimo** sobre o preço do produto, e não preço cheio por tamanho: o preço do
  produto é o do menor tamanho e a tela mostra o preço final de cada tamanho na prévia.
- Adicional grátis é permitido (preço 0), para escolhas como ponto da carne e molho.
- Combos e foto vêm nas próximas partes do passo 3 (PRs próprios).
- Os adicionais ainda não baixam estoque: a ficha técnica de cada adicional entra na E12, junto
  com a do produto (RC-01). Nada de baixa nesta parte.

## Adendo (30/12/2026): o preço do cartão é o menor preço à venda, com a escolha obrigatória
- **Uma conta só** para todo cartão de produto: a loja online, a página da mesa, o totem (cardápio, atalhos, "Combina com", fotos
  do descanso) e o vídeo do pendrive das TVs (decisão 0080). `menorPrecoAVenda` (`packages/dominio/src/cardapio-comum.ts`):
  - preço base, mais o tamanho mais barato que não esgotou, a opção à venda de menor acréscimo em cada parte do combo e as
    escolhas OBRIGATÓRIAS mais baratas que não esgotaram (`obrigatoriasMaisBaratas`, a mesma da prévia "Quanto fica");
  - "a partir de" quando há escolha obrigatória ou quando o tamanho ou a opção do combo muda o preço;
  - adicional opcional não muda o preço que aparece.
  - Antes, o cartão da loja online somava nada e dizia "a partir de" só com tamanho; o da mesa dizia "a partir de" com qualquer
    escolha; o do totem não somava a obrigatória. O vídeo do pendrive já usava esta conta e dá o mesmo resultado (teste).
- **Nas telas do público (loja online, mesa e totem), cada adicional obrigatório conta UMA vez** (decisão do coordenador, revisão
  do PR 751): cada adicional é uma caixa de marcar, e o cartão mostra o mínimo que a tela deixa montar (ex.: mínimo 2 com Arroz
  11,00 "até 2 vezes" e Fritas 15,00: o cartão mostra 26,00, o que o servidor cobra pela tela). O vídeo do pendrive mostra o
  cardápio do balcão, onde o atendente pode repetir: lá vale o `maximoPorItem` do cadastro (22,00 no exemplo), sem mudança.
- No totem, quem calcula é o servidor: o cardápio do totem manda `cartao` em cada item (a tela do totem não importa o domínio). O
  cartão do totem guarda o preço base à parte (`precoCentavos`): a conta da tela do produto parte dele, e as escolhas somam.
- **Hipótese do coordenador (30/12/2026), reversível:** quando nenhuma escolha está à venda agora (a conta não fecha), o cartão
  mantém o preço base do cadastro, com "a partir de" se o produto tem tamanho, combo ou escolha obrigatória (`precoDoCartao`). Nesse
  caso o produto já sai como esgotado pela disponibilidade (RC-09, decisão 0033): tamanho, parte do combo ou grupo obrigatório sem
  opções à venda que bastem. O cartão mostra o "Volta logo" (ou "indisponível") pela situação. O vídeo do pendrive continua
  deixando o produto de fora.
- **O mínimo do grupo obrigatório na disponibilidade, por canal** (decisão do coordenador, revisão do PR 758; RC-09, decisão
  0033): as porções que o grupo deixa montar são as da N-ésima melhor "vez" de opção (N = o mínimo; a j-ésima vez de uma opção
  rende as porções dela divididas por j). Na loja online, no delivery, na mesa, no totem e no site cada adicional conta uma vez
  (caixa de marcar): com menos de N opções à venda, o produto esgota; com N ou mais, valem as porções da N-ésima melhor opção (o
  selo "últimas unidades" e a regra das 3 seguem essa conta). No balcão e no vídeo do pendrive (o cardápio do balcão) o atendente
  repete até as "vezes por item": mínimo 2 com o Arroz "até 2 vezes" e só ele à venda continua à venda ali (2x o Arroz). Com
  mínimo 1, nada muda (a melhor opção). Quem chama a disponibilidade diz a regra (`cadaAdicionalUmaVez`), não a regra das 3.
  - **A conta é cautelosa** (L2 da 2ª revisão do PR 758, anotado, sem mudar agora): ela supõe que todo cliente escolhe as mesmas
    N opções; quando os clientes variam a escolha, dá para vender mais porções do que a conta mostra (ex.: mínimo 2 com A 10, B 3
    e C 3 porções: a conta diz 3, mas misturando A+B e A+C dá 6). Erra para o lado seguro: nunca vende o que não dá para montar.
  - **Opção de combo** (2ª revisão do PR 758, decisão do coordenador): no combo os grupos próprios do produto da opção não são
    perguntados, nem cobrados, nem baixados. A opção vale pela situação dela como opção (`situacaoNoCombo`: só a ficha, o "acabou"
    e o horário, como as porções do combo), no cardápio, no carrinho e na conferência do Pagar, na mesa e no totem. Corrige também
    o caso antigo: mínimo 1 com todas as opções do lanche esgotadas tirava a opção do combo.
  - **A opção do combo vende abaixo de N da regra das 3** (L1 da 3ª revisão do PR 758): o combo não entra na soma da regra das 3
    (H162 da 0066), então a opção dele segue à venda no app e no totem mesmo com a avulsa "Acabou por hoje" (guardada para o
    balcão), e só para quando o estoque chega a zero. Teste em `regra-das-3.teste.ts` (3 coxinhas, N = 3, o combo em outra
    categoria: a avulsa esgota no app; o combo vende; o Pagar de 3 combos passa).
- Teste: `packages/dominio/testes/menor-preco-a-venda.teste.ts` (a conta e a mesma resposta do vídeo de antes em 2.000 itens),
  `apps/totem/testes-tela/servidor-preco-do-cartao.spec.ts` e `apps/gestao/testes-tela/loja-preco-do-cartao.spec.ts`.

## Alternativas descartadas
- Preço cheio por tamanho: obrigaria o produto a ter dois "preços base" que podem se contradizer.
- Adicionais soltos por produto (sem grupo): repetir "Bacon extra" em 20 lanches e mudar o preço em
  20 lugares.
- Preço do delivery calculado por percentual: o responsável disse "preços diferentes", não uma
  regra; um percentual pode ser um atalho na tela no futuro.

## Consequências
O pedido (E11) chama `calcularPrecoDoItem` dentro da transação dele e grava no item o preço e as
escolhas aplicadas (preço versionado no pedido). O cardápio do delivery (E26) e a mesa (RC-20) usam
o canal certo. A importação de planilha continua criando produto com o preço da loja; preço do
delivery, tamanhos e adicionais são cadastrados na tela.

## Critério de aceite e evidência
`packages/dominio/testes/produtos-completos.teste.ts` (PostgreSQL real): preço do delivery nulo e
próprio; tamanhos (ordem, troca de nomes, tirar e trazer de volta, repetidos pelo jeito do banco de
comparar, id de outro produto); grupos (mínimo e máximo, obrigatório sem itens, itens de outro grupo,
permissões, auditoria); preço do item nos dois canais com mínimo, máximo, vezes por item, repetidos,
formato inválido, inativos e canal desconhecido; concorrência ao desativar grupo. Matriz da API com
as rotas novas. Testes de tela de Produtos e Adicionais.
