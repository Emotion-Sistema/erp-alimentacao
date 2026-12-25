# Portão 3: roteiro do ensaio com pedidos de teste

Versão de 26/12/2026. Rascunho para o responsável e a equipe fazerem **com as próprias mãos na homologação**.

O Portão 3 (`docs/03-roteiro-de-fases.md`) tem três partes: revisão de segurança da área pública, teste de carga e
**ensaio com pedidos reais de teste**. Este roteiro é só a terceira parte. As duas primeiras ficam com o Claude e o
revisor.

**O que é "pedido real de teste":** o pedido passa pelo caminho de verdade do sistema (atendente, cozinha, estoque,
caixa, loja online, motoboy), mas **nada é real**: a homologação usa o Pix de mentira (simulador), a nota fiscal de
mentira e dados fictícios. Nenhum dinheiro se mexe, nenhuma nota vai para a Receita, nenhum cliente de verdade recebe
nada.

**Tempo:** de 3 a 4 horas com 4 ou 5 pessoas. Pode ser feito em dias diferentes. Faça a Parte 1 (preparação) primeiro.
Depois dela, cada parte funciona sozinha, mas a Parte 6 (fechamento) fica por último.

**Como anotar:** em cada passo, marque `[x]` quando o resultado for o esperado. Se não for, escreva em "Problema" o número
do passo e siga a Parte 7.

**Nunca escreva neste papel:** senha, código do aplicativo autenticador, código de teste da homologação nem dado de
pessoa de verdade.

---

## Endereços da homologação

| Para quê | Endereço |
|---|---|
| Gestão (computador, celular do atendente, tablet da cozinha, celular do motoboy) | https://gestao.187-53-114-38.sslip.io |
| Loja online e comanda pela mesa (QR Code) | https://loja.187-53-114-38.sslip.io |
| Site institucional | https://site.187-53-114-38.sslip.io |
| Totem de autoatendimento (por enquanto com **dados de exemplo**) | https://totem.187-53-114-38.sslip.io |
| TV de retirada do totem (dados de exemplo) | https://totem.187-53-114-38.sslip.io/painel |

Use o **Google Chrome** em todos os aparelhos. Para entrar com outro usuário no mesmo aparelho, use uma aba anônima ou
saia pelo menu da conta antes.

## Quem participa

Use as **pessoas de teste** que o comando `erp pessoas-de-teste` criou no servidor (23/12). Todas entram com **a senha
das pessoas de teste que você já tem**. Cozinheira e auxiliar usam no tablet o **código da cozinha** que apareceu na
tabela do comando.

| Papel no ensaio | Login | Aparelho |
|---|---|---|
| Você (dono, sócio investidor) | o seu login, com o autenticador | Computador |
| Sócio gerente | `teste.socio.gerente` (com o autenticador) | Computador ou celular |
| Gerente | `teste.gerente` | Computador |
| Supervisor | `teste.supervisor` | Celular |
| Atendente | `teste.atendente` | Celular 1 |
| Caixa | `teste.caixa` | Computador do caixa |
| Cozinheira | `teste.cozinheira` (código da cozinha) | Tablet 1 |
| Auxiliar de cozinha | `teste.auxiliar.cozinha` (código da cozinha) | Tablet 2 (opcional) |
| Motoboy | `teste.motoboy` | Celular 2 |
| Financeiro | `teste.financeiro` | Computador |
| Cliente da loja e da mesa (fictício) | conta criada na loja, Parte 1 | Celular 3 (ou o seu) |

- Uma pessoa pode fazer mais de um papel, trocando de usuário.
- Há só um atendente de teste. Se quiser dois atendentes ao mesmo tempo, crie um em **Funcionários** com nome fictício.
- O cliente usa sempre nome, telefone, e-mail e endereço **inventados** (ex.: "Ana Teste", telefone (31) 90000-0001,
  "Rua Exemplo, 100").

## Aparelhos

- [ ] Computador do caixa, computador da gerência, 2 ou 3 celulares Android, 1 ou 2 tablets.
- [ ] Som ligado e volume alto nos tablets e celulares.
- [ ] Tela sem apagar sozinha nos tablets (Android: Configurações → Tela → Tempo limite da tela → 30 minutos).
- [ ] Todos na internet.
- [ ] Uma folha de papel para a **conta do dinheiro** (Parte 6): anote cada pagamento em dinheiro que o caixa receber.

---

## Parte 1. Preparação (uma vez, antes do ensaio)

### 1A. Conferir que a homologação está com a versão nova

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1A.1 | Você | Abra a gestão e entre com o seu login | Chega à tela **Hoje** | [ ] |
| 1A.2 | Você | Abra o endereço do totem | Abre a tela do totem, com a marca de **dados de exemplo** | [ ] |
| 1A.3 | Você | Abra a loja | Abre o cardápio. Em telas de pagamento aparece "Ambiente de teste" | [ ] |

Se o totem não abrir, a homologação ainda não recebeu a versão com ele: pule a Parte 4 e avise no chat.

### 1B. Pix de mentira (simulador)

A homologação **já usa o simulador do Pix**: não há nada para ligar no servidor.

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1B.1 | Você | Separe o **código de teste da homologação** (o mesmo que você usa para testar o pagamento online; ele fica no servidor) | Código em mãos. Não escreva aqui | [ ] |
| 1B.2 | Sócio | **Configurações → Loja online → Pagamento online**: confira **Aceitar pagamento online** ligado | Aparece "Ligado: aparece o botão Pagar com Pix." | [ ] |
| 1B.3 | Sócio | Na mesma tela, em **Loja e horários**, confira que a loja online não está pausada e está no horário | "A loja online não está pausada." | [ ] |

Na loja online, o botão **Simular pagamento (teste)** pede o código de teste. No caixa da gestão, o mesmo botão não pede.
Se você não tiver o código, peça ao Claude como achá-lo no servidor. **Nunca mande o código no chat.**

### 1C. Regra do motoboy e bairros (pendência dos sócios)

Os sócios ainda vão decidir os valores de verdade. Para o ensaio, use **valores de teste**; na produção vale o que os
sócios decidirem. Cada salvar vira uma versão nova, com quem salvou e quando: nada se apaga.

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1C.1 | Sócio | **Configurações → Loja online → Bairros atendidos**: cadastre 2 bairros de teste (ex.: "Bairro Teste 1", taxa R$ 5,00; "Bairro Teste 2", taxa R$ 8,00), com o tempo de entrega | Os 2 bairros aparecem em "Bairros atendidos" | [ ] |
| 1C.2 | Sócio | Confira que **Entrega no endereço** e **Retirar na loja** estão ligados | "Ligada: aparece a opção Entrega." e "Ligada: aparece a opção Retirar na loja." | [ ] |
| 1C.3 | Sócio | **Configurações → Motoboys → Pagamento dos motoboys**: escolha o formato (ex.: valor por entrega, R$ 8,00 de teste) e responda "A tentativa não entregue conta?" | A regra fica **Definida**. Se escolher "por bairro", todo bairro ativo precisa de valor | [ ] |

Se usar bairros de teste, depois do ensaio desative-os (eles vão para "Bairros desativados").

### 1D. Produtos de teste com ficha técnica e estoque

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1D.1 | Gerente | Em **Produtos**, separe (ou crie) 4 produtos: um hambúrguer (ex.: X-Salada), um café (ex.: Café expresso), um salgado (ex.: Coxinha) e uma bebida em lata | Os 4 ativos, com preço, à venda no salão e na loja online | [ ] |
| 1D.2 | Gerente | Em **Fichas técnicas**, confira a ficha de cada um (ex.: X-Salada com pão e carne) | Fichas completas | [ ] |
| 1D.3 | Gerente | Em **Estoque da cozinha**, dê entrada no estoque **em uso** para uns 10 de cada | Saldos anotados aqui: carne ____ pão ____ café ____ | [ ] |
| 1D.4 | Gerente | Deixe a **Coxinha** com pouco estoque: só para **2 unidades** (é ela que vai "acabar" na Parte 5) | Saldo da massa/recheio para 2 coxinhas | [ ] |
| 1D.5 | Gerente | No item principal da coxinha, toque em **Mudar linhas** (Linhas de reposição) e ponha a **Linha saudável** acima do saldo atual | A situação do item fica **Repor** | [ ] |
| 1D.6 | Gerente | **Produção agora → O que está à venda agora** | Os 4 produtos aparecem **À venda** | [ ] |

### 1E. Tablets da cozinha, caixa e motoboy

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1E.1 | Gerente | No **próprio tablet**: **Configurações → Cozinha e previsão → Estações**, dê um nome e toque **Cadastrar ESTE aparelho como estação** | O tablet passa a mostrar **Equipe da cozinha** | [ ] |
| 1E.2 | Cozinheira | No tablet, toque na própria foto e digite o código da cozinha. Toque em **Ativar som** | A foto fica no alto com **(ativa)** | [ ] |
| 1E.3 | Caixa | **Caixa: início do turno**: marque a lista, conte o fundo de troco (ex.: 2 notas de R$ 50 e 5 de R$ 10) e toque **Abrir o caixa** | "Caixa aberto. Bom turno!" Anote o fundo na folha: R$ ______ | [ ] |
| 1E.4 | Motoboy | No celular 2, entre com `teste.motoboy` e abra **Minhas entregas** | A tela abre (vazia por enquanto) | [ ] |

### 1F. Convênio, desconto de funcionário e Clube

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1F.1 | Sócio | **Convênios de empresas**: cadastre uma empresa fictícia ("Empresa Teste Ltda") com 1 pessoa fictícia na lista ("Carla Teste") | O convênio aparece como vigente | [ ] |
| 1F.2 | Gerente | **Funcionários** → `teste.atendente`: confira a chave **Desconto de funcionário** em "sim" | Chave em "sim" | [ ] |
| 1F.3 | Você | **Clube E-MOTION**: veja se o Clube está ligado | Anote: ligado / desligado. Desligado: pule os passos do Clube | [ ] |
| 1F.4 | Cliente | No celular 3, abra a loja, crie uma conta com e-mail inventado. O código de entrada aparece **na própria tela** (Ambiente de teste) | Conta criada | [ ] |
| 1F.5 | Cliente | Se o Clube estiver ligado: em "Sua conta", entre no Clube com dados fictícios | A conta passa a ser do Clube | [ ] |

### 1G. Totem (só se a Parte 1A.2 abriu)

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1G.1 | Sócio | **Configurações → Totens → Totens de autoatendimento → Parear totem**. Nome: "Totem do ensaio". Toque **Gerar código** | Aparece o **Código de pareamento** e "No totem, toque em Parear e digite este código" | [ ] |
| 1G.2 | Sócio | Espere o código vencer | "Este código venceu. Toque em Gerar outro código." | [ ] |

Ainda **não dá para terminar o pareamento**: a tela do totem que recebe o código chega com os PRs do totem que estão
abertos (veja "O que ainda não dá para ensaiar").

Problema: ______________________________________________

---

## Parte 2. Balcão e mesas

### 2A. Abrir a conta e enviar rodadas

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2A.1 | Atendente | **Mesas** → uma mesa **Livre** → **Abrir pedido** → 1 X-Salada + 1 Café expresso → **Enviar** | "Enviado para a cozinha" e a previsão de quando fica pronto | [ ] |
| 2A.2 | Cozinheira | Olhe o tablet | Em poucos segundos o pedido aparece, com campainha | [ ] |
| 2A.3 | Atendente | Na mesma mesa, lance mais 1 Coxinha (segunda rodada) → **Enviar** | Só a coxinha vai para a cozinha. O X-Salada e o café **não** aparecem de novo | [ ] |
| 2A.4 | Atendente | Recarregue a página e toque **Enviar** de novo | Nada novo vai para a cozinha (nenhum ticket repetido) | [ ] |
| 2A.5 | Atendente | **Novo pedido** → Tipo **Balcão**, nome para chamar "Bia Teste" → 1 Café expresso → **Enviar** | O pedido do balcão vai para a cozinha com o nome "Bia" | [ ] |

### 2B. Cozinha prepara e marca Pronto

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2B.1 | Cozinheira | No cartão da mesa, toque **Iniciar** em cada item | O item vai para **Em preparo**, com o tempo correndo | [ ] |
| 2B.2 | Atendente | Abra o pedido | O item mostra "Em preparo" | [ ] |
| 2B.3 | Cozinheira | Toque **Pronto** em cada item | O cartão mostra **Tudo pronto** | [ ] |
| 2B.4 | Gerente | **Produção agora** | O pedido andou de coluna (fila → em preparo → pronto) | [ ] |

### 2C. Atendente marca Entregue

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2C.1 | Atendente | Aparece **Pronto para buscar** → toque **Peguei** | A mesa vai para a faixa **A entregar** | [ ] |
| 2C.2 | Atendente | Leve à mesa e toque **Entregue** | A mesa sai de **A entregar**. Ainda **não** está paga | [ ] |
| 2C.3 | Atendente | **Ver a comanda** → **Pedir a conta** | "Conta pedida: o caixa já vê esta comanda em destaque." | [ ] |

### 2D. Caixa marca Pago (dinheiro, cartão, Pix)

Faça três contas diferentes (abra mais duas mesas como na 2A, com 1 item cada, e marque Entregue).

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2D.1 | Caixa | **Receber** → aba **Esperando pagamento** → **Receber** na mesa 1 → **Dinheiro**; em "O cliente deu", um valor maior | O sistema calcula o troco. "conta paga e pedido fechado". Anote o valor na folha | [ ] |
| 2D.2 | Caixa | Mesa 2 → **Débito** (ou **Crédito**) → escolha a **Bandeira** e escreva um número de comprovante inventado (ex.: 123456) | Conta paga. Nada é cobrado: a maquininha não está ligada ao sistema | [ ] |
| 2D.3 | Caixa | Mesa 3 → **Pix** → **Gerar Pix** | "Pix de teste: este código não vale em banco nenhum." | [ ] |
| 2D.4 | Caixa | Toque **Simular pagamento (teste)** | O Pix aparece como recebido e a conta fecha | [ ] |
| 2D.5 | Atendente | Tente achar um botão de marcar Pago no celular do atendente | Não existe: **só o caixa marca Pago** | [ ] |
| 2D.6 | Caixa | Receba uma conta de mesa **antes** do atendente marcar Entregue | Aparece "Pago, aguardando entrega": o pedido só fecha com Entregue **e** Pago | [ ] |

### 2E. Dividir a conta

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2E.1 | Atendente | Mesa nova com 3 itens, enviados e entregues | — | [ ] |
| 2E.2 | Caixa | Na conta, **Dividir a conta** → **A conta em partes iguais** → **Acrescentar pessoa** até ter 2 | "Conta dividida." e "A conta está dividida: toque em Receber ao lado de quem vai pagar." | [ ] |
| 2E.3 | Caixa | Receba a Pessoa 1 em dinheiro e a Pessoa 2 no Pix (simular) | Cada parte paga separada; a soma das partes é o total exato | [ ] |
| 2E.4 | Caixa | Em outra mesa, divida por **Cada item entre quem consumiu** | Cada pessoa paga só os itens dela | [ ] |

### 2F. Cancelar um item

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2F.1 | Atendente | Mesa nova: 1 Café expresso → Enviar. **Antes** da cozinha iniciar: **Ver a comanda** → no café, **Alterar** → Motivo "Cliente trocou" → "Ainda não começou: volta ao estoque" → **Tirar 1x** | O café aparece como **1 tirado**, R$ 0,00 na conta | [ ] |
| 2F.2 | Supervisor | **Alertas** | O aviso da alteração: o item, quem alterou e o motivo | [ ] |
| 2F.3 | Gerente | **Alterações de pedidos** | A alteração aparece, com quem, quando e o motivo | [ ] |
| 2F.4 | Gerente | **Estoque da cozinha** → café → **Histórico** | Uma linha "Usado (venda)" e uma "Devolvido (pedido cancelado)": nada foi apagado | [ ] |

### 2G. Clube na mesa pelo QR ("Confirmar com o atendente")

Só se o Clube estiver ligado (1F.3).

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2G.1 | Supervisor | **Mesas** → uma mesa aberta → **Gerar QR Code da mesa** | Aparecem o QR e o link | [ ] |
| 2G.2 | Cliente | No celular 3, leia o QR. Em "É do Clube E-MOTION?", toque **Entrar na minha conta** e entre | "Seu Clube E-MOTION está nesta mesa." | [ ] |
| 2G.3 | Cliente | Escolha 1 Café expresso e toque **Confirmar com o atendente** | "Pronto! O atendente foi avisado e vem confirmar com você." Nada vai sozinho para a cozinha | [ ] |
| 2G.4 | Atendente | O celular vibra. Abra a mesa → **Conferir com o cliente** → envie | Só agora o café vai para a cozinha, com o desconto do Clube | [ ] |
| 2G.5 | Caixa | Receba essa conta | O desconto do Clube aparece na conta | [ ] |

### 2H. Convênio

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2H.1 | Atendente | Mesa nova: 1 X-Salada para "Carla Teste" + 1 Café para outra pessoa → enviar e entregar | — | [ ] |
| 2H.2 | Caixa | Na conta: **Desconto ou cortesia** → Tipo **Convênio** → escolha "Empresa Teste Ltda", escreva o nome como está na lista e marque **só o X-Salada** | O convênio vale só para o item da Carla | [ ] |
| 2H.3 | Caixa | Receba a parte da Carla em **Fatura da empresa** e o café em dinheiro | Conta paga; a parte da Carla vai para a fatura da empresa | [ ] |
| 2H.4 | Financeiro | **Faturas das empresas** | A compra da Carla aparece na fatura da Empresa Teste | [ ] |

### 2I. Desconto de funcionário

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2I.1 | Atendente | Mesa (ou balcão) para o próprio atendente: 1 Café → enviar e entregar | — | [ ] |
| 2I.2 | Caixa | Na conta: **Desconto ou cortesia** → Tipo **Funcionário**. O **próprio funcionário** digita o usuário e a senha dele, na frente do caixa | "Desconto de funcionário aplicado." (padrão 15% sobre os itens) | [ ] |
| 2I.3 | Caixa | Tente o mesmo com uma senha errada | Recusado | [ ] |
| 2I.4 | Gerente | **Consumo dos funcionários** | A compra com desconto aparece no nome do atendente | [ ] |

Problema: ______________________________________________

---

## Parte 3. Loja online

### 3A. Pedido de retirada com Pix de mentira

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 3A.1 | Cliente | Na loja, ponha 1 X-Salada no carrinho, escolha **Retirar na loja**, preencha nome e telefone inventados | O total é calculado na tela | [ ] |
| 3A.2 | Cliente | Toque **Pagar com Pix** | Aparece o Pix com "Ambiente de teste: este Pix é de mentira e nada é cobrado." e o **Link do pedido** | [ ] |
| 3A.3 | Cozinheira | Olhe o tablet **antes** de simular o pagamento | O pedido **não** aparece: sem pagamento confirmado, nada vai para a cozinha | [ ] |
| 3A.4 | Cliente | Digite o **código de teste da homologação** e toque **Simular pagamento (teste)** | "Pedido confirmado" | [ ] |
| 3A.5 | Cozinheira | Olhe o tablet | Agora o pedido aparece, uma vez só | [ ] |
| 3A.6 | Cliente | Toque **Simular pagamento (teste)** de novo, ou recarregue a página | Nada muda: nenhum ticket novo, nenhuma baixa nova | [ ] |

### 3B. Acompanhar pelo link

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 3B.1 | Cliente | Copie o **Link do pedido** e abra em outra aba (ou outro celular) | Abre **Etapas do pedido**, **Cada item** e a previsão | [ ] |
| 3B.2 | Cozinheira | **Iniciar** e depois **Pronto** | O link muda de etapa sozinho, sem recarregar | [ ] |
| 3B.3 | Cliente | Se quiser: no cartão **Avisos no celular**, **Avisar no celular** → Permitir | Chega um aviso a cada etapa (no Android, pelo Chrome) | [ ] |
| 3B.4 | Cliente | Confira que nenhum nome de funcionário aparece no link | Nenhum nome da equipe | [ ] |

### 3C. Entrega com motoboy

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 3C.1 | Cliente | Novo pedido: 1 X-Salada, **Entrega**, escolha "Bairro Teste 1", endereço inventado → **Pagar com Pix** → código de teste → **Simular pagamento (teste)** | Pedido confirmado; a taxa do bairro aparece no total | [ ] |
| 3C.2 | Cozinheira | **Iniciar** → **Pronto** | — | [ ] |
| 3C.3 | Atendente | **Peguei** → leve a sacola ao caixa → **Levei ao caixa** | O pedido vai para **Para sair** no caixa | [ ] |
| 3C.4 | Caixa | **Motoboys** → na linha "Entrega: Ana" toque **Marcar** → escolha o motoboy de teste → **Montar a saída** | "Saída montada para ..." e o celular do motoboy toca | [ ] |
| 3C.5 | Motoboy | **Minhas entregas** → **Aceitar a saída** → **Saí** | "Boa entrega! O cliente já vê que o pedido saiu." | [ ] |
| 3C.6 | Cliente | Abra o link do pedido | Aparece o **Código da entrega** (4 números) | [ ] |
| 3C.7 | Motoboy | **Entregue** → em **Código do cliente**, digite um código errado | Recusa e diz quantas tentativas restam | [ ] |
| 3C.8 | Motoboy | Digite o código certo | "Entregue: Ana." O cliente vê Entregue no link | [ ] |
| 3C.9 | Todos | Faça um segundo pedido de entrega e erre o código **3 vezes** | "Código travado: 3 erros seguidos. Ligue para o caixa..." | [ ] |
| 3C.10 | Caixa | **Motoboys** → **Com motoboy** → **Cliente sem o código** (ou a liberação do código travado) → escolha a opção, escreva o que o cliente disse → **Confirmar** | O motoboy vê "O caixa falou com o cliente e liberou: pode tocar Entregue sem o código." O caixa **nunca** vê o código | [ ] |
| 3C.11 | Motoboy | Role até **Meu dia** | **Entregas feitas** e **Tempo médio** | [ ] |

### 3D. Prestação de contas do motoboy

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 3D.1 | Caixa | **Motoboys** → **Prestação de contas** → abra a do motoboy de teste | As entregas terminadas aparecem | [ ] |
| 3D.2 | Caixa | Toque **Fechar a prestação** | A prestação vai para "Fechadas nas últimas 24 horas". Fechar **não** marca Pago | [ ] |
| 3D.3 | Financeiro | **A pagar aos motoboys** | O valor do motoboy aparece, calculado pela regra de teste da 1C.3 | [ ] |

### 3E. Devolução quando um item acaba

O caso: o cliente pagou online, mas a cozinha descobre que o item acabou. A gerência cancela e o dinheiro volta sozinho
pelo provedor (aqui, o simulador).

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 3E.1 | Cliente | Novo pedido de retirada: 1 Coxinha → Pix → código de teste → **Simular pagamento (teste)** | Pedido confirmado. Anote o número do pedido: ______ | [ ] |
| 3E.2 | Cozinheira | No celular da loja: **Visão geral** → na Coxinha, **Acabou** | "saiu de todos os canais" | [ ] |
| 3E.3 | Gerente | **Devoluções online** → **Cancelar pedido online** → número do pedido → motivo da loja ("item acabou") → diga se o material serve → **Cancelar o pedido** | O pedido fica cancelado e a devolução vai para o provedor | [ ] |
| 3E.4 | Cliente | Abra o link do pedido | "Pagamento a devolver" e, logo depois, "Pagamento devolvido" | [ ] |
| 3E.5 | Gerente | **Devoluções online** → aba **Devolvidas** | A devolução aparece, com quem cancelou, quando e o porquê | [ ] |
| 3E.6 | Cozinheira | **Visão geral** → na Coxinha, **Voltou** | O estoque volta a decidir sozinho se ela está à venda | [ ] |

Problema: ______________________________________________

---

## Parte 4. Totem (só com dados de exemplo, por enquanto)

**Atenção:** hoje o totem da homologação mostra **dados de exemplo** (está escrito na tela). Nenhum pedido feito nele
chega à cozinha, ao estoque ou ao caixa. Esta parte serve para a equipe ver as telas e o caminho do cliente. O ensaio
de verdade do totem volta para este roteiro quando os PRs abaixo entrarem.

| # | Quem | Passo | Resultado esperado | OK | Depende de |
|---|---|---|---|---|---|
| 4.1 | Cliente | Abra o totem, toque na tela, escolha **Comer aqui** ou **Para levar**, monte um pedido | As telas seguem o protótipo; "Chamar atendente" em todas | [ ] | já dá (exemplo) |
| 4.2 | Cliente | Toque **Tenho o app** (ou **Conectar com o app**) e veja o QR | Depois de uns segundos aparece **"Você é Ana?"** com **Sou eu** / **Não sou eu** (Ana é de exemplo) | [ ] | já dá (exemplo) |
| 4.3 | Cliente | Toque **Sou eu** | O nome aparece no topo e o totem volta para "Onde você vai comer?" | [ ] | já dá (exemplo) |
| 4.4 | Cliente | Pague no Pix do totem | Tela do Pix de exemplo e a **senha** do pedido | [ ] | real: PR 443 (T2a) e T2b |
| 4.5 | Você | Abra a TV de retirada (`/painel`) | As senhas em "Preparando" e "Pronto" (de exemplo) | [ ] | real: T2a, T2b e T4 |
| 4.6 | Cozinheira | Veja se o pedido do totem chegou ao tablet | **Não chega** hoje (é de exemplo) | [ ] | PR 443 (T2a) |
| 4.7 | Sócio | Revogue o "Totem do ensaio" em **Configurações → Totens** | O totem sai da lista de ativos | [ ] | já dá |
| 4.8 | Você | Aviso de totem sem sinal | Ainda não existe | — | PR 440 (T1b) |

Problema: ______________________________________________

---

## Parte 5. Estoque

### 5A. Cada pedido baixou uma vez só

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 5A.1 | Gerente | **Estoque da cozinha** → carne → **Histórico** | Uma linha **"Usado (venda)"** para cada X-Salada enviado nas Partes 2 e 3 | [ ] |
| 5A.2 | Gerente | Compare com os pedidos: os reenvios (2A.4), a simulação repetida (3A.6), o Iniciar, o Pronto e o Pago | **Nenhum** deles criou linha nova | [ ] |
| 5A.3 | Gerente | Confira o pedido online pago: a baixa aparece só **depois** do pagamento confirmado | Nenhum "Usado (venda)" antes do Simular pagamento | [ ] |
| 5A.4 | Gerente | Compare o saldo de agora com o anotado na 1D.3 | Saldo inicial − (ficha × pedidos) + devoluções = saldo de agora | [ ] |

### 5B. O que está à venda muda sozinho

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 5B.1 | Atendente | Venda Coxinhas até gastar o estoque da 1D.4 | Depois da última, o atendente não consegue mais lançar a Coxinha e ela some da venda na loja online | [ ] |
| 5B.2 | Gerente | **Produção agora → O que está à venda agora** | A Coxinha aparece como **Esgotado no estoque** (ninguém digitou nada) | [ ] |
| 5B.3 | Gerente | Dê entrada na Coxinha em **Estoque da cozinha** | Ela volta a ficar **À venda** sozinha, no salão e na loja | [ ] |
| 5B.4 | Gerente | (Opcional) Deixe pouco estoque **em uso** e mais no **guardado**, e venda | Consome do em uso e, quando falta, do guardado, sozinho | [ ] |

### 5C. Aviso de repor

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 5C.1 | Gerente | **Hoje** → **Precisa de você** | Aparece o item abaixo da linha (1D.5), com o botão **Repor** | [ ] |
| 5C.2 | Gerente | **Compras do estoque** → **Reposição** | O item aparece com o fornecedor e a sugestão **Pedir** | [ ] |
| 5C.3 | Você | Sino de **Alertas** | O aviso de reposição chegou | [ ] |

Problema: ______________________________________________

---

## Parte 6. Fechamento do caixa e relatórios

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 6.1 | Caixa | Some na folha: fundo de troco + dinheiro recebido − sangrias | Esperado (papel): R$ ______ | [ ] |
| 6.2 | Caixa | **Caixa: início do turno** → **Fechar o caixa**: conte a gaveta (de mentira, pelos números da folha), diga quanto fica de troco e o número do envelope (ex.: F1) | "Caixa fechado." O sistema **não** mostra quanto deveria haver | [ ] |
| 6.3 | Gerente | **Cofre** → **Para recontar** → o envelope → recontar → **Gravar a recontagem** | Recontagem gravada | [ ] |
| 6.4 | Gerente | **Fechamentos do caixa** → **Para conferir** → o fechamento | Mostra o esperado, o contado e a diferença. O esperado bate com a folha (6.1) | [ ] |
| 6.5 | Gerente | Se houver diferença, escreva a justificativa → **Conferir o fechamento** | "Fechamento conferido." | [ ] |
| 6.6 | Gerente | **Hoje** | As vendas do dia e a lista **Precisa de você** | [ ] |
| 6.7 | Sócio | **Relatório de vendas** → **Hoje** → **Vendas por canal** | Mesa, Balcão, Retirada e Delivery separados, com os pedidos do ensaio | [ ] |
| 6.8 | Sócio | **Faturamento** → **Este mês** | O fechamento conferido entra sozinho em **Recebido nos caixas** | [ ] |
| 6.9 | Caixa | Procure **Contas** ou **Faturamento** no menu do caixa | Não aparecem: o caixa não vê o financeiro | [ ] |
| 6.10 | Gerente | **Histórico de pedidos** → abra um pedido do ensaio | Linha do tempo com cada passo, hora e quem fez | [ ] |

Problema: ______________________________________________

---

## Parte 7. Se algo der errado

1. **Não tente consertar no sistema.** Pare naquele passo e anote.
2. Tire uma **foto da tela** (print).
3. Mande no chat:
   - o **número do passo** (ex.: "3C.7");
   - a **hora** em que aconteceu (do relógio do aparelho);
   - **quem fez** (o login de teste, ex.: `teste.caixa`) e em qual aparelho;
   - o que apareceu e o que era esperado.
4. **Na foto e no chat, nunca:** senha, código do autenticador, código de teste da homologação.
5. Se for possível, siga para o próximo passo que não depende daquele.

Lembrete: **nada é real**. O Pix é de mentira, o cartão não cobra, a nota é de mentira e os dados são fictícios. Não há
risco para a loja nem para clientes. Tudo fica registrado com autor e hora, e nada se apaga: o que deu errado também é
útil para corrigir.

---

## O que ainda não dá para ensaiar

| O quê | Por quê | Quando |
|---|---|---|
| **Nota fiscal de verdade** | Depende do contador (regime, códigos, contingência). A homologação usa o simulador | No fim do sistema, com a lista única do contador (`docs/contador/pendencias-consolidadas.md`) |
| **Pix de verdade** | Depende da conta e do acesso de produção no banco (Itaú). Hoje só o simulador | Quando o banco liberar |
| **Maquininha de verdade ligada ao sistema** | Depende da adquirente escolhida. Hoje o cartão do balcão é só o registro do comprovante | Depois das respostas das adquirentes |
| **Produção (no ar)** | Depende do domínio e do servidor de produção | Depois de "Publique tudo" |
| **Totem de verdade** | Ainda em construção: pedido real e Pix (PR 443, T2a), senha do dia (T2b), TV com dados reais (T4), aviso sem sinal (PR 440, T1b), terminar o pareamento na tela do totem, desconto e pontos com confirmação no celular (T3b parte 2), cartão no totem (T5, adquirente) | Este roteiro ganha a parte real do totem quando eles entrarem |
| **Textos do jurídico** (Clube, privacidade) | O jurídico ainda vai responder (lista única `docs/juridico/pendencias-consolidadas.md`) | No fim do sistema |

---

## Checklist final do Portão 3

O ensaio está aprovado quando todos os itens estiverem marcados:

- [ ] Parte 1: preparação feita, com bairros e regra do motoboy de teste.
- [ ] Parte 2: mesa e balcão do começo ao fim; dinheiro, cartão e Pix; dividir; cancelar item; Clube na mesa (se ligado);
      convênio; desconto de funcionário.
- [ ] Parte 3: pedido online com Pix de mentira; link do pedido; entrega com código e prestação de contas; devolução.
- [ ] Parte 4: telas do totem vistas (com dados de exemplo).
- [ ] Parte 5: cada pedido baixou **uma vez só**; o "à venda" mudou sozinho; o aviso de repor chegou.
- [ ] Parte 6: fechamento conferido e batendo com a folha; Hoje e Relatório de vendas por canal certos.
- [ ] Todos os problemas anotados foram mandados no chat e corrigidos (ou o Claude explicou por que não são problema).
- [ ] Ensaio repetido nos passos que falharam, depois da correção.

**Com tudo marcado, o sistema fica pronto para um "Publique tudo" no futuro.** Antes do ar ainda faltam, e ficam para o
fim: o **domínio**, o **servidor de produção**, o **contador** e o **jurídico**. As outras duas partes do Portão 3
(revisão de segurança da área pública e teste de carga) ficam com o Claude e o revisor.

Quem participou (só o primeiro nome): ______________________________  Data: ____/____

## Depois do ensaio

- [ ] Desative os bairros de teste (se usou) em **Configurações → Loja online**.
- [ ] Volte a Coxinha e a linha de reposição ao normal.
- [ ] Feche o que ficou aberto (mesas, caixa).
- [ ] Mande no chat a foto deste roteiro preenchido.
