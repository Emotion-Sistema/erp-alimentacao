# Plano da E30: Financeiro completo (RC-15)

- Data: 29/12/2026
- Situação: **PLANO, nada construído.** Etapa nova: espera o **"ok"** do responsável (regra 6 do CLAUDE.md e regra 7 do
  roteiro). Depois do "ok", cada PR segue a ordem abaixo e passa pelo `revisor` quando marcado.
- Destrava também a **T6 "Totem: financeiro"** (decisão 0066, item 10; `cerebro/frentes/totens-passagem.md`, linha 10).
- Fontes lidas: `docs/03-roteiro-de-fases.md` (E21, E30, T6), `docs/requisitos/RC-15`, RC-12, RC-13, RC-06, `modulos.md`,
  `fluxos-criticos.md`; decisões 0039, 0041, 0044, 0046, 0047, 0057 a 0059, 0064, 0066, 0073, 0074; `cerebro/empresa/`,
  `cerebro/frentes/lista-de-compras.md`, `cerebro/agenda-de-sugestoes.md`, `docs/contador/pendencias-consolidadas.md`;
  código: `packages/dominio/src/financeiro.ts`, `financeiro-comum.ts`, `permissoes.ts`, `menu-da-gestao.ts`,
  `estoque-compras.ts`, `apps/gestao/app/financeiro/`.

## 0. O que já existe (E21 e depois) e serve de base
| Já existe | Onde | Como a E30 usa |
|---|---|---|
| Lançamento com origem e versão, só inserção, idempotente por diferença (`fin_lancamento`, `lancarOrigem`) | decisão 0044, migração 0062 | Toda origem nova (pagamentos sem caixa, por exemplo) entra pelo mesmo caminho, sem regra nova de "uma vez só" |
| Fechamento conferido entra sozinho no Faturamento (critério 2 do RC-15) | E21 parte 1 | Já cumprido; a E30 só confere de novo no teste de ponta a ponta |
| Sorveteria como linha própria (`sorveteria_dia`) | decisão 0046 | Linha própria no Resultado |
| Contas a receber dos funcionários e faturas das empresas (convênio) | decisões 0044 e 0047 | Entram na agenda de Valores a receber, lidas da fonte que já existe (sem tabela nova) |
| "A pagar aos motoboys" (prestação de contas) | decisão 0073, H35 | Passa a virar conta a pagar com baixa (estava "para a etapa de contas a pagar") |
| Entrada de mercadoria com fornecedor, número e data da nota, custo e foto da nota | E09, migrações 0021 e 0022 | É a "compra recebida" do critério 1: gera a conta a pagar |
| Cofre e sangria cega | decisões 0042 e 0069 | O depósito do cofre no banco vira transferência entre contas, conferida com o extrato |
| Permissões `financeiro.ver`, `financeiro.gerenciar`, `faturamento.ver`, `contabil.ver` (grupo financeiro) | `permissoes.ts` | Gerente (não sócio), caixa e supervisor continuam sem nada (critério 5) |
| Formas e bandeiras do caixa (débito, crédito, vales, Pix, dinheiro) | `financeiro-comum.ts` | Base dos valores a receber de cartão e vale |

O que **não** existe: contas a pagar, aprovação, baixa, contas bancárias, plano de contas, taxas de cartão, pagamentos
online e do totem no financeiro (decisão 0066, contexto e item 10), extrato, conciliação, fluxo de caixa, resultado do mês,
movimento dos sócios e despesas fixas.

## 1. O que a E30 entrega (em palavras simples)
1. **Contas a pagar com agenda:** cada conta tem fornecedor, categoria, vencimento, valor e a foto ou o PDF do boleto ou da
   nota. A agenda mostra o que vence hoje, na semana e o que está atrasado, com aviso um dia antes.
2. **Aprovar e pagar:** a conta é aprovada por um sócio antes de ser paga (quem lançou não aprova a própria). Ao pagar,
   registra-se de qual conta saiu o dinheiro e o comprovante. O pagamento em si continua no aplicativo do banco.
3. **Compra recebida vira conta a pagar sozinha, uma vez só** (critério 1 do RC-15): a entrada de mercadoria do estoque
   cria a conta; repetir, reenviar ou corrigir nunca cria outra.
4. **Despesas fixas** (aluguel, energia, pessoal): cadastradas uma vez, geram a conta de cada mês sozinhas, com a divisão
   entre as frentes (cozinha, cafeteria, delivery) à vista.
5. **Motoboys e sócios:** a prestação do motoboy vira conta a pagar; aportes, retiradas e pró-labore ficam registrados e
   separados da operação.
6. **Valores a receber:** cartão e vale com o previsto (valor menos a taxa, na data em que cai) e o recebido; junto, as
   faturas das empresas e a conta dos funcionários que já existem.
7. **Vendas online e do totem no financeiro** (é a T6): o que foi pago pela loja online e pelo totem, sem passar pelo
   caixa, entra no financeiro sozinho, uma vez só, com as devoluções.
8. **Conferência com o extrato do banco, sem API:** o financeiro baixa o extrato no banco (Itaú, Unicred) e o relatório do
   Mercado Pago, envia o arquivo, e o sistema mostra o que bateu e o que não bateu. Para o totem e o online, uma
   conferência diária com aviso de diferença.
9. **Fluxo de caixa:** quanto entrou e saiu (realizado) e quanto vai entrar e sair (previsto), por dia e por semana, por
   conta bancária.
10. **Resultado do mês:** quanto a casa ganhou ou perdeu no mês, por competência e por caixa, separado por frente
    (cozinha, cafeteria, delivery; sorveteria como linha própria). Todo número abre a origem.

### Fica de fora da E30
- **Pacote para o contador** (PDF, planilhas, XML, versões): é a E31, que usa o que a E30 grava.
- **CMV real, calculadoras e painéis:** E32 e E33. A E30 usa o custo da baixa por ficha técnica (o teórico).
- **API de banco** (Open Finance, extrato automático, pagar boleto ou Pix pelo sistema, emitir boleto): não. O extrato
  entra por arquivo. Ligar API de banco seria serviço novo e pede confirmação específica.
- **Central de Compras** (lista de compras, preços por mercado, leitura de nota por IA ou XML: LC1 a LC6). A E30 liga a
  conta a pagar na entrada de mercadoria que já existe; a Central continua sendo frente própria.
- **Tela de compras de materiais com aprovação** (`/estoque/materiais`, hoje "em construção"): na E30 o material entra
  como conta a pagar de categoria Materiais; a tela própria fica para a Central de Compras.
- **Folha de pagamento, cálculo de imposto, antecipação de recebíveis, iFood (E36), vale-presente (S11).** O valor da guia
  de imposto entra como conta a pagar com o número que o contador manda; o sistema não calcula imposto (RC-06, RC-15).
- **Várias lojas:** o financeiro é da loja que existe hoje.

## 2. PRs na ordem
Regras: servidor antes da tela; um assunto por PR; **nunca duas regras críticas no mesmo PR**; tudo de dinheiro,
permissão, idempotência e concorrência com teste contra PostgreSQL real e uma sabotagem por regra (fica vermelho e
volta). Toda rota nova pela skill `matriz-de-permissoes` (entra no `matriz-api.teste.ts`, cargo por cargo); toda
migração pela skill `migracao-segura` (sobe, desce e sobe de novo); toda tela pela skill `tela-da-gestao` (visual Balcão).

Legenda: **D** = mexe em dinheiro · **P** = mexe em permissão · **M** = tem migração · **R** = passa pelo `revisor`.

| # | PR | O que faz | D | P | M | R | Depende de |
|---|---|---|---|---|---|---|---|
| 1 | **Base: contas e plano de contas** | Decisão nova da E30 (número na hora). Cadastro das contas onde o dinheiro fica (Itaú, Mercado Pago, Unicred, cofre) com saldo inicial numa data; plano de contas gerencial (H1) com categorias que só se desativam; fornecedores reaproveitados do cadastro (E07). Quem cadastra: `financeiro.gerenciar` | | P | M | R | nada |
| 2 | **Contas a pagar: lançar** | A conta a pagar (fornecedor, categoria, competência, vencimento, valor em centavos, parcelas), anexos (foto ou PDF, H5), linha do boleto conferida (H6), mudar valor só com nova versão e motivo, cancelar com motivo. Nada se apaga | D | | M | R | 1 |
| 3 | **Contas a pagar: aprovar** | Ação nova de aprovar (H3): só sócios e programador; quem lançou não aprova a própria; aprovação gravada com autor e hora; conta mudada depois de aprovada volta a "a aprovar" | | P | M | R | 2 |
| 4 | **Contas a pagar: pagar (baixa)** | Baixa com a conta de onde saiu, data, comprovante, pagamento parcial, juros, multa e desconto como linhas próprias (H20); estorno da baixa com motivo (movimento contrário); a mesma baixa repetida não duplica (chave de repetição); só conta aprovada é paga | D | | M | R | 3 |
| 5 | **Tela: Contas a pagar** | Agenda (hoje, semana, atrasadas, a aprovar), lançar, aprovar, pagar, anexos, gaveta com o histórico; aviso de vencimento (H23) na central de avisos | | | | | 4 |
| 6 | **Compra recebida vira conta a pagar** (critério 1) | A entrada de mercadoria (E09) cria a conta a pagar uma vez só (chave = a entrada; também com dois workers); vencimento e "já pago" na entrada (H11); entrada desfeita cancela a conta não paga ou avisa se já paga; o gerente (não sócio) informa, mas não vê a conta (H12) | D | | M | R | 4 |
| 7 | **Despesas fixas e rateio** | Modelo recorrente (valor fixo ou "digitar a cada mês"), gera a conta de cada mês uma vez só (chave modelo + mês), rateio por frente em percentual que soma 100% (H13) | D | | M | R | 4 |
| 8 | **Motoboys: prestação vira conta a pagar** | A prestação fechada com valor vira conta a pagar ao motoboy, uma vez só; a baixa pelo PR 4; "a definir" não vira conta até ter valor | D | | M | R | 4 |
| 9 | **Sócios: aportes, retiradas e pró-labore** | Movimentos identificados por sócio, fora do resultado da operação (H19); quem lança e quem vê conforme a resposta à pergunta R6 | D | | M | R | 1 |
| 10 | **T6a: pagamentos sem caixa no financeiro** | Origem nova no `fin_lancamento` para o que a loja online e o totem receberam (Pix, cartão online, cartão presencial, convênio online) e as devoluções, por dia da loja e canal, pela mesma regra de versão e compensação (H17); entra no Faturamento como linhas próprias | D | | M | R | nada (pode correr junto do 2) |
| 11 | **Taxas e valores a receber** | Tabela de taxas e prazos por empresa da maquininha, forma e bandeira, em versões (H16); o previsto de cada venda em cartão ou vale (bruto, taxa, líquido, data); agenda junto das faturas das empresas e da conta dos funcionários (lidas da fonte, H25) | D | | M | R | 1, 10 |
| 12 | **Tela: Valores a receber e cadastro das taxas** | Agenda do previsto x recebido; cadastro das taxas; contas bancárias | | | | | 11 |
| 13 | **Importar extrato (OFX e CSV)** | Envio do arquivo por conta; leitura do OFX (padrão aberto) e do CSV no modelo de colunas de cada banco, depois de ver um exemplo (H7, pergunta R2); reimportar o mesmo extrato não duplica linha; limites de tamanho e de linhas; o arquivo é lido e guardado, nunca executado | D | | M | R | 1 |
| 14 | **Conciliação** | Sugestão automática por valor e data (H8): baixas de contas a pagar, recebíveis previstos, depósitos do cofre, repasses do Mercado Pago; a pessoa confirma; divergências listadas (sem par no extrato, sem par no sistema, valor diferente); desfazer uma conciliação com motivo | D | | M | R | 4, 11, 13 |
| 15 | **Tela: Conciliação** | Duas colunas (extrato e sistema), "confirmar os exatos", divergências, saldo do extrato x saldo calculado | | | | | 14 |
| 16 | **T6b: conferência diária do totem e do online** (H28 da 0066) | Todo dia, o que o provedor confirmou no dia anterior é comparado com o extrato importado; sem extrato, aviso "importe o extrato"; diferença vira alerta urgente aos sócios e ao financeiro, uma vez por dia e provedor; separação crédito, débito e vale do cartão presencial quando o relatório da empresa da maquininha disser (H246 da 0066) | D | | M | R | 10, 14 |
| 17 | **Fluxo de caixa** (servidor e tela) | Realizado e previsto (H22), por dia e semana, por conta; transferências entre contas não contam como entrada nem saída; todo número abre a origem; teste de soma | | | | Opus revisa | 4, 11, 14 |
| 18 | **Resultado do mês** (servidor e tela) | Por competência e por caixa (H2), por frente (H14), com o custo da baixa (H15), as despesas pelo plano de contas, o rateio, o pró-labore em linha própria e a sorveteria à parte; todo número abre a origem; teste de soma contra os registros de origem | D (leitura) | | | R (confere as somas) | 7, 9, 10, 11 |
| 19 | **Fechamento da etapa** | Teste de ponta a ponta dos critérios 1 e 2 do RC-15 (compra recebida até o fluxo; fechamento até o resultado), matriz de permissões conferida para o financeiro inteiro (critério 5), decisão com as hipóteses aprovadas, cérebro e agenda | | | | conferência | 1 a 18 |

Ordem de trabalho sugerida (o que pode andar junto, sem duas regras críticas no mesmo PR): **1**; depois **2** e **10** em
paralelo; **3**; **4**; depois **5, 6, 7, 8, 9 e 11** (cada um no seu PR, até dois de cada vez); **12** e **13**; **14**;
**15** e **16**; **17** e **18**; **19**.

### Plano de modelos (decisão 0074)
| Parte | Quem faz | Versão |
|---|---|---|
| PRs 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 13, 14 e 16 (dinheiro, permissão, migração, idempotência) | `construtor` | Opus 5.6 |
| Revisão de todos os PRs marcados com R, e as somas do 18 | `revisor` | Opus 5.6 |
| Telas (5, 12, 15) e a parte de tela do 17 e do 18 | `construtor` | Opus 5.5 |
| Documentos, decisão e cérebro (19) | sessão principal ou `ajudante` | Opus 5.5 |

## 3. Hipóteses para o responsável aprovar
Todas reversíveis. "Recomendo" é a escolha que o plano segue se vier o "ok".

- **H1. Plano de contas gerencial simples, em dois níveis, editável pelos sócios e pelo financeiro.** Não é o plano do
  contador; serve para o resultado do mês. Proposta inicial:
  Receitas (vendas da casa, delivery, convênio, outras; sorveteria em linha própria) · Custo das vendas (comida e
  ingredientes, bebidas, embalagens e descartáveis) · Pessoal (salários, encargos, benefícios) · Ocupação (aluguel,
  condomínio, IPTU, energia, água, gás, internet e telefone) · Taxas e tarifas (taxas de cartão, tarifas bancárias,
  motoboys) · Manutenção e materiais (manutenção, utensílios, limpeza) · Marketing · Serviços (contabilidade, sistemas,
  outros) · Impostos (o valor das guias que o contador manda) · Financeiras (juros, multas) · Investimentos (equipamentos)
  · Sócios (pró-labore, retiradas, aportes). Categoria nunca se apaga, só se desativa. **Recomendo: sim**; se o contador
  mandar o plano dele (pergunta C1), ajustamos os nomes.
- **H2. Competência e caixa, os dois.** Competência = o mês do fato (venda no dia da loja, como na E21; despesa no mês de
  referência escrito na conta; compra no mês da entrada da nota). Caixa = o mês em que o dinheiro entrou ou saiu (baixa,
  recebimento). O Resultado abre em competência, com o botão para ver por caixa. **Recomendo: sim.**
- **H3. Quem lança e quem aprova.** Lançam: financeiro, sócios, administrador e programador (`financeiro.gerenciar`).
  **Aprovam: só os dois sócios e o programador** (ação nova e exclusiva, como o valor do aviso da conta do funcionário);
  quem lançou não aprova a própria conta. Toda conta precisa de aprovação, menos a gerada por uma despesa fixa cujo modelo
  um sócio já aprovou. **Recomendo: sim** (pergunta R3 se o administrador também deve aprovar).
- **H4. Quem dá baixa (registra o pagamento):** quem lança (financeiro, sócios, administrador, programador), sempre depois
  da aprovação. Quem lançou pode registrar o pagamento, desde que outra pessoa tenha aprovado. **Recomendo: sim.**
- **H5. Anexos:** foto (refeita em WebP, como a foto da nota de compra) ou PDF de até 5 MB (conferido pelo início do
  arquivo, guardado como veio, só para baixar, nunca aberto dentro da gestão). Até 5 por conta, mais o comprovante do
  pagamento. Nada se apaga. **Recomendo: sim.**
- **H6. Boleto:** a linha digitável é digitada ou colada e o sistema confere os dígitos (padrão público dos boletos) e lê valor e vencimento quando a
  linha trouxer; não lê pela câmera agora e **não paga o boleto**: o pagamento é feito no aplicativo do banco e aqui só é
  registrado. **Recomendo: sim.**
- **H7. Conciliação sem API do banco:** o financeiro baixa o extrato no internet banking e envia o arquivo. Primeiro o
  **OFX** (formato aberto que muitos bancos oferecem; confirmar se Itaú e Unicred oferecem, pergunta R2); depois o **CSV**
  de cada banco e o relatório do Mercado Pago, no modelo de colunas que vier no exemplo. Os testes usam arquivos
  inventados no mesmo formato: nenhum extrato real entra no repositório. **Recomendo: sim.**
- **H8. Como o sistema casa as linhas:** sugere quando o valor é exato e a data está até 3 dias úteis de distância (no
  cartão, até 2 dias da data prevista); nunca concilia sozinho: a pessoa confirma, uma a uma ou "confirmar os exatos" num
  toque. Fica divergente o que passar 5 dias úteis sem par. **Recomendo: sim.**
- **H9. Contas onde o dinheiro fica:** Itaú, Mercado Pago, Unicred e o cofre da loja, cada uma com saldo inicial numa data
  escolhida (pergunta R7). Saldo calculado = saldo inicial + movimentos; ao importar o extrato, o saldo do banco é
  comparado com o calculado. **Recomendo: sim.**
- **H10. Dinheiro do caixa até o banco:** a sangria vai ao cofre (já existe); o depósito do cofre no banco é uma
  **transferência entre contas** lançada pelo financeiro e conferida com o extrato. Transferência não entra no resultado.
  **Recomendo: sim.**
- **H11. Compra recebida (critério 1):** a entrada de mercadoria com fornecedor cria a conta a pagar com o valor total da
  entrada (quantidade × custo informado). Na entrada aparecem dois campos novos e opcionais: "já pago" (Pix, cartão da
  empresa, dinheiro do cofre) ou "vence em" (data). Sem nenhum dos dois, a conta nasce "a completar" e o financeiro
  completa. Entrada desfeita: a conta não paga é cancelada sozinha; a já paga gera aviso ao financeiro (o acerto com o
  fornecedor é feito à mão). **Recomendo: sim.**
- **H12. O gerente (não sócio) e a compra:** ele dá a entrada e informa o vencimento, mas não vê a conta a pagar, a agenda
  nem nada do financeiro (RC-12, critério 5). **Recomendo: sim.**
- **H13. Despesas fixas e rateio:** o modelo gera a conta do mês no dia 1 (ou 10 dias antes do vencimento, o que vier
  primeiro), uma por modelo e mês. O rateio entre cozinha, cafeteria e delivery é um percentual escrito no modelo pelos
  sócios (soma 100%), visível na tela; sem rateio, a despesa aparece como "comum" no resultado. **Recomendo: sim.**
- **H14. Frentes no resultado:** delivery = tudo o que veio do canal delivery; nas vendas da loja (mesa, balcão, retirada,
  totem), cozinha ou cafeteria pelo tipo de produção de cada item (a cafeteria já é um tipo, decisões 0035 e 0064);
  descontos e taxas repartidos pelo valor dos itens; sorveteria em linha própria, fora dos números da casa (como hoje).
  **Recomendo: sim.**
- **H15. Custo das vendas no resultado:** o custo gravado na baixa por ficha técnica (custo médio da hora) mais as perdas
  do estoque em linha própria. O CMV pela contagem (real) fica para a E32. **Recomendo: sim.**
- **H16. Taxas de cartão e vale:** tabela por empresa da maquininha, forma (débito, crédito, vale-refeição,
  vale-alimentação) e bandeira, com percentual e prazo (ex.: débito em 1 dia), cadastrada pelos sócios e pelo financeiro a
  partir do contrato, em versões (a taxa de uma venda é a da versão do dia). Previsto = bruto − taxa. Antecipação fica de
  fora. **Recomendo: sim** (pergunta R4).
- **H17. Pagamentos sem caixa (T6a):** o que o online e o totem receberam entra por dia da loja e canal, lançado depois que
  o dia termina e compensado se algo mudar depois (devolução atrasada), com a regra de versão da E21. A devolução entra no
  dia em que o provedor confirma. **Recomendo: sim.**
- **H18. Conferência diária (T6b):** todo dia às 10h, se o extrato do dia anterior da conta do provedor não foi importado,
  aviso ao financeiro; se foi, diferença vira alerta urgente aos sócios e ao financeiro. Se ninguém consegue importar todo
  dia (pergunta R8), passa a ser semanal. **Recomendo: diário.**
- **H19. Sócios:** aporte, retirada e pró-labore sempre com o nome do sócio. Aporte e retirada ficam fora do resultado (só
  no fluxo de caixa); o pró-labore aparece em linha própria, abaixo do resultado da operação. Lançam os sócios e o
  financeiro; veem os sócios, o financeiro, o administrador e o programador (pergunta R6). **Recomendo: sim.**
- **H20. Pagamento parcial, juros e multa:** a conta pode ser paga em partes (o resto fica em aberto); juros, multa e
  desconto do pagamento vão para a categoria Financeiras. **Recomendo: sim.**
- **H21. Nada se apaga:** cancelar conta, estornar baixa e desfazer conciliação só com motivo; mudar o valor de conta não
  paga gera nova versão com motivo; tudo com autor e horário (RC-17). **Recomendo: sim** (é regra do projeto).
- **H22. Fluxo de caixa:** realizado = pagamentos e recebimentos registrados (com a marca "confirmado no extrato" quando
  conciliado); previsto = contas a pagar em aberto (aprovadas e a aprovar, marcadas diferente), recebíveis previstos e
  faturas das empresas em aberto, até 90 dias. **Não projeta vendas futuras**: mostra só o que já está combinado.
  **Recomendo: sim.**
- **H23. Avisos:** conta que vence amanhã e conta atrasada geram aviso ao financeiro e aos sócios, um por conta por dia.
  **Recomendo: sim.**
- **H24. O contador** continua só com o pacote contábil (E31) e as notas: não vê contas a pagar, fluxo nem resultado na
  E30. **Recomendo: sim.**
- **H25. Faturas das empresas e conta dos funcionários** aparecem em Valores a receber lidas das fontes de hoje (sem copiar
  para tabela nova), como a E21 já faz. **Recomendo: sim.**
- **H26. Ações novas de permissão:** além de aprovar (H3), nenhuma ação nova para ver ou lançar: usa `financeiro.ver` e
  `financeiro.gerenciar` (os sócios, o administrador, o financeiro e o programador já têm; gerente, caixa e supervisor
  não). Se a resposta da R6 pedir, entra uma ação só para o movimento dos sócios. **Recomendo: sim.**

## 4. Perguntas que só o responsável ou o contador respondem
Nenhuma trava o começo: a regra 6 do roteiro manda construir com dados fictícios e aceitar a etapa quando a resposta
chegar. Não inventamos regra fiscal nem API de banco.

**Para o responsável (ou o dono da empresa):**
- **R1.** As contas do Itaú, do Mercado Pago e da Unicred são todas da empresa (no CNPJ)? Existe outra conta ou cartão de
  crédito da empresa? Qual é a conta principal para pagar as contas?
- **R2.** No internet banking do Itaú e da Unicred dá para baixar o extrato em **OFX**? Se não, em CSV ou planilha? E no
  Mercado Pago, qual relatório vocês usam? Peço **um arquivo de exemplo de um dia de cada**, com os valores trocados se
  preferir: serve só para ver as colunas; o teste usa um arquivo inventado e nada real entra no repositório.
- **R3.** Quem paga as contas hoje? O administrador também deve poder aprovar uma conta, ou só os dois sócios (H3)?
- **R4.** Quais as taxas e os prazos de cada maquininha (Mercado Pago Point e outras, se houver), por débito, crédito e
  vale? Existe antecipação automática de recebíveis?
- **R5.** Quais são as despesas fixas do mês (só a lista, sem valores, já ajuda) e como dividir entre cozinha, cafeteria e
  delivery (percentual de cada)?
- **R6.** As retiradas e o pró-labore dos sócios: quem pode ver? Só os sócios, ou também o financeiro e o administrador?
- **R7.** A partir de que data o financeiro começa a valer (saldo inicial de cada conta nesse dia)? As contas em aberto de
  antes dessa data serão lançadas à mão?
- **R8.** Alguém consegue importar o extrato **todo dia** (para a conferência diária do totem e do online), ou é semanal?
- **R9.** Compras no mercado: como são pagas hoje (Pix na hora, cartão da empresa, dinheiro do cofre, boleto)? Se houver
  cartão de crédito da empresa, a fatura do cartão vira uma conta a pagar com as compras dentro?

**Para o contador** (entram na lista única `docs/contador/pendencias-consolidadas.md`, que o responsável manda no fim):
- **C1.** O escritório quer que as categorias do financeiro sigam o plano de contas dele (para o pacote da E31)? Pode
  mandar o plano?
- **C2.** No resultado gerencial, como devem aparecer o pró-labore, as retiradas dos sócios e a compra de equipamentos?
- **C3.** As guias de imposto entram no resultado no mês de competência ou no mês em que são pagas?
- **C4.** Taxa de cartão e de vale: o escritório trata como despesa ou como dedução da receita?
- **C5.** Regime tributário (A1 da lista consolidada): muda só o nome das linhas do resultado, não a conta; segue pendente.

## 5. Como a T6 (financeiro do totem) se encaixa
- A T6 é a parte da E30 que trata do **dinheiro que não passa pelo caixa**: é uma construção só para a loja online e para
  o totem (decisão 0066, item 10). Ela vira dois PRs dentro da sequência:
  - **T6a = PR 10** (pagamentos sem caixa no financeiro): o totem passa a ter a sua linha no Faturamento e no Resultado
    (a H63 da 0066 tinha deixado isso para a T6). Não depende das contas a pagar: pode começar logo depois do PR 1, ou
    até junto dele.
  - **T6b = PR 16** (conferência diária com o extrato, H28 da 0066): depende da conciliação (PR 14). Aqui entra também a
    separação crédito, débito e vale do cartão presencial (H246 da 0066), quando o relatório da empresa da maquininha
    trouxer a informação; antes disso o pagamento continua como "crédito", como hoje.
- O **fechamento por canal do totem** (o totem não entra no fechamento cego do operador) sai do PR 10: a tela mostra o
  "dia do totem" e o "dia do online" como origens próprias, ao lado dos fechamentos dos caixas.
- O critério da T6 no roteiro, **"totais batem com a origem"**, é testado no PR 10 (a soma do lançado = a soma dos
  pagamentos e devoluções do dia) e no PR 16 (o confirmado pelo provedor = o extrato importado, com a diferença listada).
- A T7 (piloto do totem) continua esperando o Pix real do Itaú, a nota real e a produção no ar; a T6 não depende deles,
  porque usa o simulador e extratos inventados nos testes.

## 6. Migrações
**13 migrações**, uma em cada PR de servidor que grava dado novo: PRs 1, 2, 3, 4, 6, 7, 8, 9, 10, 11, 13, 14 e 16. Os PRs
de tela (5, 12, 15), o fluxo de caixa (17), o resultado (18) e o fechamento (19) não têm migração. Os números **não são
reservados agora**: cada PR pega o próximo livre da `main` na hora de subir (regra das obras). Todas só por inserção nas
tabelas de dinheiro (gatilhos recusam mudar e apagar), reversíveis, com tabela de arquivo na volta, como a 0062.

## 7. Sugestões da agenda
Nenhuma sugestão aprovada (S1 a S13, P1 a P12) tem a E30 como gatilho. A S11 (vale-presente) depende da E27 e do
contador e continua fora. Nada a avisar ao responsável sobre a agenda nesta etapa.
