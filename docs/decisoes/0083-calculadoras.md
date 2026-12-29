# 0083: calculadoras do negócio (E32)

- Data: 29/12/2026
- Status: aceita (PR 1 da E32); H1 confirmada pelo responsável em 29/12/2026; as outras hipóteses marcadas continuam a
  confirmar com o responsável
- Assunto da sessão: E32, calculadoras (RC-16). Plano: `cerebro/frentes/plano-e32-calculadoras.md`, com as respostas do
  responsável de 29/12/2026.

## Contexto
- O RC-16 pede 16 calculadoras alimentadas pelos dados do sistema, com a opção de simular à mão; cada resultado mostra a
  conta feita, de onde vieram os números (período, fonte e data) e a marca "Simulação" quando um número foi trocado.
- Respostas do responsável de 29/12/2026: a casa **não** faz inventário completo todo fim de mês (o CMV teórico, pela
  ficha técnica e pelas baixas, aparece sempre; o CMV real só nos períodos com contagem); a meta de desperdício é o
  "mínimo possível" (sem meta fixa: a tela mostra a tendência e os maiores desperdícios).
- A E30 (Financeiro completo) está sendo construída ao mesmo tempo. As taxas por canal e por forma de pagamento, os custos
  fixos e a folha vêm dela; por isso as calculadoras de preço, margem e negócio ficam para os PRs 5 e 6 da E32.

## Decisão
1. **Um catálogo só** (`packages/dominio/src/calculadoras-comum.ts`): as 16 calculadoras do RC-16, cada uma com grupo
   (Cozinha, Desperdício, CMV, Preço, Negócio, Compras e entrega), a pergunta, a conta e **quem vê**, escrito com as ações
   da matriz (nunca por cargo). A tela e o servidor leem a mesma regra; o servidor confere em cada chamada
   (`exigirCalculadora`, com a recusa na auditoria).
2. **Quem vê (H1), confirmada pelo responsável em 29/12/2026:** o gerente, que não é sócio, vê o custo da mercadoria em R$
   da área dele nas calculadoras; o resto como no catálogo abaixo.
   - Ação nova **`calculadoras.negocio`**, entre as financeiras (o gerente, que não é sócio, nunca tem): CMV %, preço de
     venda, preço por canal, margem de contribuição, simulador de promoção e combo, ponto de equilíbrio, custo de mão de
     obra e custo da entrega. Têm: os dois sócios, o administrador, o financeiro e o programador.
   - Conversor, escala de receita e rendimento: `cadastros.ver` (sócios, administrador, gerente, financeiro, supervisor,
     cozinheira e programador). O rendimento só mostra R$ com `custos.ver`.
   - Custo do prato, CMV real e CMV teórico x real: `custos.ver` (os da linha acima, menos o supervisor e a cozinheira),
     com os números só das áreas do estoque da pessoa (ou de todas, com `custos.ver_estoque`).
   - **As áreas valem no servidor:** toda calculadora com `porArea` (custo do prato, desperdício, CMV real, CMV teórico x
     real e mercadoria) recebe de `exigirCalculadora` as áreas que a pessoa pode usar (todas com `custos.ver_estoque`; senão
     as de que ela cuida; nenhuma: recusa, na auditoria). A conta usa só essas áreas.
   - Desperdício: quem cuida de uma área do estoque ou lê os custos do estoque (`estoque.cozinha`, `estoque.salao` ou
     `custos.ver_estoque`), da própria área; R$ só com `custos.ver` (o supervisor e a cozinheira veem só as quantidades).
   - Mercadoria (quanto comprar): quem compra ou lê os custos do estoque (`compras.gerenciar` ou `custos.ver_estoque`), R$
     só com `custos.ver`.
   - **Hipótese nova:** o auxiliar de cozinha não vê nenhuma calculadora (hoje ele não vê ficha técnica nem cadastro).
     Atendente, caixa, motoboy e contador também não.
3. **A tela Calculadoras** (`/calculadoras`, modelo Painel + gaveta, decisão 0042) pede `cadastros.ver`: todo cargo que vê
   alguma calculadora tem essa ação, e quem a tem vê pelo menos o conversor (teste). Fica no menu agrupado em **Cozinha e
   estoque** (e não em Relatórios: o supervisor usa o conversor, a escala, o rendimento e o desperdício, e não vê o grupo
   Relatórios), no aplicativo Cadastros (a cozinheira) e no aplicativo Financeiro (pela ação `calculadoras.negocio`). Só aparecem as
   calculadoras que o cargo vê; as que ainda não estão prontas aparecem como "Em construção", com o que falta.
4. **Formato comum do resultado** (`ResultadoDaCalculadora`): o valor, uma frase, a conta passo a passo, as fontes (nome,
   origem e quando foi gravado), o período (quando houver), a hora da conta, os avisos e os números trocados à mão. A marca
   "Simulação" sai **sempre** dos números trocados (`montarResultado`): não dá para marcar um passo como simulado sem dizer
   qual número foi trocado.
5. **Nenhuma calculadora grava ou muda nada** (preço, ficha, cadastro, estoque): só leem e calculam. Mudar é decisão de
   pessoa, na tela de cada cadastro. A sugestão de preço nunca muda o preço sozinha.
6. **Dinheiro e quantidades exatos (H11):** frações de inteiros (`Fracao` das fichas), arredondamento só para mostrar, meio
   para cima. O conversor mostra até 4 casas, diz "cerca de" quando arredonda e "menos de 0,0001" quando o resultado é menor
   que a última casa.
   **Números digitados:** a vírgula separa os decimais ("1,5", "0,500"); o ponto com zero à esquerda também é decimal
   ("0.5", "0.250"), e o ponto seguido de um, dois ou quatro dígitos também ("1.5", "1.50" e "1.5000" valem 1,5): só
   três dígitos depois do ponto podem ser milhar. O que pode ser ponto de milhar ("1.500", "12.250") e o milhar com vírgula ("1.500,5") são recusados
   com a mesma orientação das importações ("Use vírgula para os decimais (ex.: 1,5) e escreva sem ponto de milhar (ex.:
   1500)"): o sistema nunca adivinha se "1.500" é mil e quinhentos ou um e meio.
7. **Conversor (PR 1):** sem ingrediente, só as unidades padrão (kg e g, L e ml, un e dz); com ingrediente, também as
   embalagens **ativas** dele (as conversões de compra do cadastro). Medidas diferentes (quilo em litro) são recusadas: o
   conversor nunca chuta densidade. Uma embalagem digitada à mão ("1 caixa grande = 10 L") faz o resultado ser simulação,
   sem mudar o cadastro. "Porção" fica para a escala de receita (PR 2), que lê a ficha técnica.

## PR 2: escala de receita e rendimento (29/12/2026)
8. **Escala de receita** (`calculadoras-cozinha.ts`): a versão ATUAL da ficha técnica × (quanto se quer ÷ quanto a ficha
   rende), item por item, e os ingredientes crus com os preparos abertos (a mesma análise da ficha). A unidade é "porções"
   (produto, tamanho, adicional) ou a do preparo (g, ml, un). A medida caseira é a da receita de 1x (não é multiplicada).
   Item sem quantidade fica fora, com aviso; ficha com pendência não abre os preparos. Trocar o rendimento é simulação.
   Sem custo. É aqui que entra a "porção" do RC-16 (item 7).
9. **Rendimento (H4: só calcula e mostra):** fator de correção = peso bruto ÷ peso limpo (aproveitamento e perda em %),
   fator de cocção = peso cru ÷ peso pronto (rende pronto em %). O custo real: comprado × fator de correção (limpo), × fator
   de cocção também (pronto), por kg, L ou un, arredondado só no fim. O custo de referência do cadastro só é LIDO para quem
   tem `custos.ver`; o custo digitado (simulação) só é aceito de quem tem (a recusa vai para a auditoria). Nada é gravado:
   o fator não vai para o cadastro (o botão de gravar fica para quando o responsável pedir, como no plano).
   **Hipótese nova:** os pesos que a cozinha mediu e digitou são a ENTRADA da calculadora, não números trocados do sistema:
   não marcam "Simulação". Só o custo digitado no lugar do custo de referência marca.

## Ordem dos PRs (do plano), com a explicação do PR 1
O PR 1 do plano (decisão, quem vê, formato comum, tela e conversor) **não depende da E30**: não precisou ser reordenado.
Os PRs que dependem da E30 (5, preço; 6, negócio) continuam depois; o 2 (cozinha), o 3 (custo e desperdício), o 4 (CMV) e
o 7 (compras e entrega) usam só o que já existe.

## Alternativas descartadas
- Usar `faturamento.ver` no lugar da ação nova: hoje os cargos são os mesmos, mas a ação própria deixa mudar quem vê as
  calculadoras de negócio sem mexer em quem vê o faturamento (o plano recomendou a ação nova).
- Uma ação nova para a tela (`calculadoras.ver`): `cadastros.ver` já é exatamente o grupo que H1 descreve para as
  calculadoras de cozinha, e o conversor só lê o cadastro.
- Fazer a conta do conversor pela função do banco `para_unidade_base`: ela arredonda para 4 casas no caminho; o conversor
  precisa da conta exata e de converter entre duas unidades quaisquer.

## Consequências
- A matriz ganhou uma ação financeira (tabela da 0011 atualizada). O gerente (não sócio) continua sem nada financeiro.
- Cada calculadora nova (PRs 2 a 7) só liga a conta: a regra de quem vê já está no catálogo e testada cargo por cargo.

## Critério de aceite e evidência
- `packages/dominio/testes/calculadoras-comum.teste.ts`: quem vê cada calculadora (tabela escrita à parte), formato comum
  e o conversor contra exemplos feitos à mão.
- `packages/dominio/testes/calculadoras.teste.ts` (PostgreSQL real): cada cargo x cada calculadora no servidor, a recusa
  na auditoria, as opções só com o que está ativo e sem custo, a simulação marcada e nada gravado.
- `apps/gestao/testes/matriz-api.teste.ts`: as 3 rotas novas, cargo por cargo.
