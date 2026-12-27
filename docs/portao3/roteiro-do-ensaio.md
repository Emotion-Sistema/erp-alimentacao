# Portão 3: roteiro do ensaio com pedidos de teste

Versão de 27/12/2026 (substitui a de 25/12/2026). Para o responsável e a equipe fazerem **com as próprias mãos na
homologação**. Há uma versão para imprimir em A4: `docs/portao3/roteiro-do-ensaio.html` (abra no Chrome e use Imprimir).

O Portão 3 (`docs/03-roteiro-de-fases.md`) tem três partes: revisão de segurança da área pública, teste de carga e
**ensaio com pedidos reais de teste**. Este roteiro é só a terceira parte. As duas primeiras ficam com o Claude e o
revisor.

**O que mudou desde 25/12:** o totem agora usa os **dados de verdade** da homologação (o mesmo cardápio, estoque, cozinha e
caixa), o Pix do totem tem o botão **Simular pagamento (teste)** na gestão, a tela final do totem tem o QR do
**Acompanhe**, todo pedido que o cliente busca ganha **senha** (balcão, totem e retirada pela loja online) e a **TV de
retirada** mostra as senhas e o **"Mesa 12"** quando a comida da mesa fica pronta.

**O que é "pedido real de teste":** o pedido passa pelo caminho de verdade do sistema (atendente, cozinha, estoque,
caixa, loja online, totem, TV, motoboy), mas **nada é real**: a homologação usa o Pix de mentira (simulador), a nota
fiscal de mentira e dados fictícios. Nenhum dinheiro se mexe, nenhuma nota vai para a Receita, nenhum cliente de verdade
recebe nada.

**Tempo:** de 4 a 5 horas com 4 ou 5 pessoas (a Parte 4, do totem e da TV, leva cerca de 1 hora). Pode ser feito em dias
diferentes. Faça a Parte 1 (preparação) primeiro. Depois dela, cada parte funciona sozinha, mas a Parte 6 (fechamento)
fica por último.

**Como anotar:** em cada passo, marque `[x]` quando o resultado for o esperado. Se não for, escreva em "Problema" o número
do passo e siga a Parte 7.

**Nunca escreva neste papel:** senha, código do aplicativo autenticador, código de teste da homologação, código de
pareamento do totem ou da TV, nem dado de pessoa de verdade.

---

## Endereços da homologação

| Para quê | Endereço |
|---|---|
| Gestão (computador, celular do atendente, tablet da cozinha, celular do motoboy) | https://gestao.187-53-114-38.sslip.io |
| Loja online e comanda pela mesa (QR Code) | https://loja.187-53-114-38.sslip.io |
| Site institucional | https://site.187-53-114-38.sslip.io |
| Totem de autoatendimento (dados de verdade da homologação) | https://totem.187-53-114-38.sslip.io |
| Parear o totem (só na preparação) | https://totem.187-53-114-38.sslip.io/parear |
| TV de retirada (senhas e mesas prontas) | https://totem.187-53-114-38.sslip.io/painel |

Use o **Google Chrome** em todos os aparelhos. Para entrar com outro usuário no mesmo aparelho, use uma aba anônima ou
saia pelo menu da conta antes. **Exceção:** no aparelho do totem e na TV, use uma aba normal (não anônima), senão o
pareamento se perde quando a aba fecha.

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
| Cliente da loja, da mesa e do totem (fictício) | conta criada na loja, Parte 1 | Celular 3 (ou o seu) |

- Uma pessoa pode fazer mais de um papel, trocando de usuário.
- Há só um atendente de teste. Se quiser dois atendentes ao mesmo tempo, crie um em **Funcionários** com nome fictício.
- O cliente usa sempre nome, telefone, e-mail e endereço **inventados** (ex.: "Ana Teste", telefone (31) 90000-0001,
  "Rua Exemplo, 100").
- **Quem cuida do totem e da TV na gestão** (parear, revogar e o Simular pagamento do Pix do totem) são os sócios. Nos passos
  abaixo, "Sócio" é você ou `teste.socio.gerente`. O gerente (não sócio) e o caixa não veem essas telas.

## Aparelhos

- [ ] Computador do caixa, computador da gerência, 2 ou 3 celulares Android, 1 ou 2 tablets da cozinha.
- [ ] **Totem:** 1 tablet (ou celular grande) **em pé**, só para o totem, no Chrome.
- [ ] **TV de retirada:** uma TV com navegador, ou um notebook ou computador com a tela à vista, no Chrome.
- [ ] Som ligado e volume alto nos tablets, celulares e na TV.
- [ ] Tela sem apagar sozinha nos tablets, no totem e na TV (Android: Configurações → Tela → Tempo limite da tela → 30 minutos).
- [ ] Todos na internet. No totem, saiba onde desligar e religar o Wi-Fi (Parte 4G).
- [ ] Uma folha de papel para a **conta do dinheiro** (Parte 6): anote cada pagamento em dinheiro que o caixa receber.

---

## Parte 1. Preparação (uma vez, antes do ensaio)

### 1A. Conferir que a homologação está com a versão nova

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1A.1 | Você | Abra a gestão e entre com o seu login | Chega à tela **Hoje** | [ ] |
| 1A.2 | Você | Abra o endereço do totem num aparelho que ainda não foi pareado | "**Este totem está fora do ar agora**" e "Faça seu pedido no caixa, por favor." Está certo: o totem só funciona depois de pareado (1G) | [ ] |
| 1A.3 | Você | Abra o endereço da TV de retirada | "**TV desligada do sistema**" e o botão **Parear esta TV**. Está certo: a TV só mostra senhas depois de pareada (1G). Não aparece "Dados de exemplo" | [ ] |
| 1A.4 | Você | Abra a loja | Abre o cardápio. Em telas de pagamento aparece "Ambiente de teste" | [ ] |

Se o totem abrir mostrando "Dados de exemplo", a homologação ainda está com a versão antiga: pule a Parte 4 e avise no chat.

### 1B. Pix de mentira (simulador)

A homologação **já usa o simulador do Pix** (na loja, no caixa e no totem): não há nada para ligar no servidor.

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1B.1 | Você | Separe o **código de teste da homologação** (o mesmo que você usa para testar o pagamento online; ele fica no servidor) | Código em mãos. Não escreva aqui | [ ] |
| 1B.2 | Sócio | **Configurações → Loja online → Pagamento online**: confira **Aceitar pagamento online** ligado | Aparece "Ligado: aparece o botão Pagar com Pix." | [ ] |
| 1B.3 | Sócio | Na mesma tela, em **Loja e horários**, confira que a loja online não está pausada e está no horário | "A loja online não está pausada." | [ ] |

Onde fica o **Simular pagamento (teste)** em cada lugar:
- **Loja online:** na tela do Pix do cliente. Pede o código de teste da homologação.
- **Caixa da gestão:** na tela do Pix do caixa. Não pede o código.
- **Totem:** na gestão, em **Configurações → Totens e TVs → Totens de autoatendimento**, seção **Pix dos totens (teste)**.
  Só o sócio vê. Não pede o código. Cada toque fica registrado com quem tocou e quando.

O QR do Pix é de mentira: **não tente pagar com o app do banco**. Se você não tiver o código de teste, peça ao Claude como
achá-lo no servidor. **Nunca mande o código no chat.**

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
| 1D.1 | Gerente | Em **Produtos**, separe (ou crie) 4 produtos: um hambúrguer (ex.: X-Salada), um café (ex.: Café expresso), um salgado (ex.: Coxinha) e uma bebida em lata. Em cada um, confira a marca **Vende no totem** | Os 4 ativos, com preço, à venda no salão, na loja online e no totem | [ ] |
| 1D.2 | Gerente | Em **Fichas técnicas**, confira a ficha de cada um (ex.: X-Salada com pão e carne) | Fichas completas | [ ] |
| 1D.3 | Gerente | Em **Estoque da cozinha**, dê entrada no estoque **em uso** para uns 10 de cada | Saldos anotados aqui: carne ____ pão ____ café ____ | [ ] |
| 1D.4 | Gerente | Deixe a **Coxinha** com pouco estoque: só para **2 unidades** (é ela que vai "acabar" na Parte 5) | Saldo da massa/recheio para 2 coxinhas | [ ] |
| 1D.5 | Gerente | No item principal da coxinha, toque em **Mudar linhas** (Linhas de reposição) e ponha a **Linha saudável** acima do saldo atual | A situação do item fica **Repor** | [ ] |
| 1D.6 | Gerente | **Produção agora → O que está à venda agora** | Os 4 produtos aparecem **À venda** | [ ] |

Anote o preço do Café expresso, para voltar ao normal depois da Parte 4G: R$ ______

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

### 1G. Parear o totem e a TV

O código de pareamento aparece só uma vez, vale 10 minutos e serve uma vez só. **Digite direto no aparelho, sem anotar.**

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 1G.1 | Sócio | **Configurações → Totens e TVs → Totens de autoatendimento → Parear totem**. Nome: "Totem do ensaio". Toque **Gerar código** | Aparece o código e "No totem, toque em Parear e digite este código:" | [ ] |
| 1G.2 | Sócio | No aparelho do totem, abra o endereço de **Parear o totem**, digite o código em **Código do totem** e toque **Parear** | "Pronto: este aparelho é o Totem do ensaio." Logo depois abre a tela de descanso: "Peça aqui. Sem fila.", com os produtos de verdade | [ ] |
| 1G.3 | Sócio | Na gestão, toque **Pronto** e olhe a lista dos totens | O "Totem do ensaio" aparece na lista | [ ] |
| 1G.4 | Sócio | Na mesma tela, veja a seção **Maquininhas dos totens** | "O pagamento com cartão no totem não está ligado neste servidor." Está certo assim na homologação (veja "O que ainda não dá") | [ ] |
| 1G.5 | Sócio | **Configurações → Totens e TVs → TVs de senhas → Parear TV**. Nome: "TV do ensaio". Toque **Gerar código** | Aparece o código e "Na TV, abra o painel de senhas, toque em Parear esta TV e digite este código:" | [ ] |
| 1G.6 | Sócio | Na TV, abra o endereço da **TV de retirada**, toque **Parear esta TV**, digite o código e confirme | A TV mostra as colunas **Preparando** e **Pronto**, com a hora no alto. Sem "Dados de exemplo" | [ ] |
| 1G.7 | Sócio | Na TV, toque **Ligar som** | O botão some. A TV vai tocar um "plim" quando uma senha ficar pronta | [ ] |
| 1G.8 | Sócio | (Opcional) Gere um código de totem e espere 10 minutos sem usar | "Este código venceu. Toque em Gerar outro código." | [ ] |

Problema: ______________________________________________

---

## Parte 2. Balcão e mesas

### 2A. Abrir a conta e enviar rodadas

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2A.1 | Atendente | **Mesas** → uma mesa **Livre** → **Abrir pedido** → 1 X-Salada + 1 Café expresso → **Enviar**. Anote o número da mesa: ____ | "Enviado para a cozinha" e a previsão de quando fica pronto | [ ] |
| 2A.2 | Cozinheira | Olhe o tablet | Em poucos segundos o pedido aparece, com campainha | [ ] |
| 2A.3 | Atendente | Na mesma mesa, lance mais 1 Coxinha (segunda rodada) → **Enviar** | Só a coxinha vai para a cozinha. O X-Salada e o café **não** aparecem de novo | [ ] |
| 2A.4 | Atendente | Recarregue a página e toque **Enviar** de novo | Nada novo vai para a cozinha (nenhum ticket repetido) | [ ] |
| 2A.5 | Atendente | **Novo pedido** → Tipo **Balcão**, nome para chamar "Bia Teste" (deixe **Mostrar o primeiro nome na TV** desmarcado) → 1 Café expresso → **Enviar** | O pedido do balcão vai para a cozinha. No tablet, o cartão mostra **Senha** e um número (ex.: "Senha 012") | [ ] |
| 2A.6 | Você | Olhe a TV | A senha do balcão aparece em **Preparando**, só o número, sem nome. A mesa da 2A.1 **não** aparece no Preparando | [ ] |

Anote o número da senha do balcão (não é segredo): ______

### 2B. Cozinha prepara e marca Pronto

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2B.1 | Cozinheira | No cartão da mesa, toque **Iniciar** em cada item | O item vai para **Em preparo**, com o tempo correndo | [ ] |
| 2B.2 | Atendente | Abra o pedido | O item mostra "Em preparo" | [ ] |
| 2B.3 | Cozinheira | Toque **Pronto** em cada item | O cartão mostra **Tudo pronto** | [ ] |
| 2B.4 | Gerente | **Produção agora** | O pedido andou de coluna (fila → em preparo → pronto) | [ ] |
| 2B.5 | Você | Olhe a TV | Em **Pronto** aparece **Mesa** e o número da mesa (ex.: "Mesa 12"), com "O atendente leva até a mesa". Toca o "plim". Nenhum nome, nenhum item | [ ] |
| 2B.6 | Cozinheira | No pedido do balcão (2A.5), **Iniciar** e **Pronto** | Na TV, a senha da Bia passa de **Preparando** para **Pronto** | [ ] |

Se a cozinha usa o **Elevador** (estação que sobe a comida), a senha e a mesa só vão para o Pronto quando a comida subir, não
no "Pronto" da chapa. Está certo assim.

### 2C. Atendente marca Entregue

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2C.1 | Atendente | Aparece **Pronto para buscar** → toque **Peguei** | A mesa vai para a faixa **A entregar** | [ ] |
| 2C.2 | Atendente | Leve à mesa e toque **Entregue** | A mesa sai de **A entregar**. Ainda **não** está paga | [ ] |
| 2C.3 | Você | Olhe a TV | A mesa saiu do Pronto (se ninguém tocar Entregue, ela sai sozinha 5 minutos depois de ficar pronta) | [ ] |
| 2C.4 | Atendente | Entregue também o pedido da Bia | A senha da Bia sai do Pronto da TV | [ ] |
| 2C.5 | Atendente | **Ver a comanda** da mesa → **Pedir a conta** | "Conta pedida: o caixa já vê esta comanda em destaque." | [ ] |

### 2D. Caixa marca Pago (dinheiro, cartão, Pix)

Faça três contas diferentes (abra mais duas mesas como na 2A, com 1 item cada, e marque Entregue).

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 2D.1 | Caixa | **Receber** → aba **Esperando pagamento** → **Receber** na mesa 1 → **Dinheiro**; em "O cliente deu", um valor maior | O sistema calcula o troco. "conta paga e pedido fechado". Anote o valor na folha | [ ] |
| 2D.2 | Caixa | Mesa 2 → **Débito** (ou **Crédito**) → escolha a **Bandeira** e escreva um número de comprovante inventado (ex.: 123456) | Conta paga. Nada é cobrado: a maquininha do balcão não está ligada ao sistema | [ ] |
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

Para a Parte 4D (repetir o último pedido no totem), faça os pedidos desta parte **entrando na conta** criada na 1F.4.

### 3A. Pedido de retirada com Pix de mentira

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 3A.1 | Cliente | Na loja, ponha 1 X-Salada no carrinho, escolha **Retirar na loja**, preencha nome e telefone inventados | O total é calculado na tela | [ ] |
| 3A.2 | Cliente | Toque **Pagar com Pix** | Aparece o Pix com "Ambiente de teste: este Pix é de mentira e nada é cobrado." e o **Link do pedido** | [ ] |
| 3A.3 | Cozinheira | Olhe o tablet **antes** de simular o pagamento | O pedido **não** aparece: sem pagamento confirmado, nada vai para a cozinha | [ ] |
| 3A.4 | Cliente | Digite o **código de teste da homologação** e toque **Simular pagamento (teste)** | "Pedido confirmado" | [ ] |
| 3A.5 | Cozinheira | Olhe o tablet | Agora o pedido aparece, uma vez só, com a **Senha** | [ ] |
| 3A.6 | Cliente | Toque **Simular pagamento (teste)** de novo, ou recarregue a página | Nada muda: nenhum ticket novo, nenhuma baixa nova | [ ] |
| 3A.7 | Você | Olhe a TV | A senha do pedido da loja aparece em **Preparando**, com o símbolo do app, sem nome | [ ] |

### 3B. Acompanhar pelo link

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 3B.1 | Cliente | Copie o **Link do pedido** e abra em outra aba (ou outro celular) | Abre **Sua senha**, **Etapas do pedido**, **Cada item** e a previsão | [ ] |
| 3B.2 | Cozinheira | **Iniciar** e depois **Pronto** | O link muda de etapa sozinho, sem recarregar. Na TV, a senha vai para **Pronto** com "Retire no caixa" | [ ] |
| 3B.3 | Cliente | Se quiser: no cartão **Avisos no celular**, **Avisar no celular** → Permitir | Chega um aviso a cada etapa (no Android, pelo Chrome) | [ ] |
| 3B.4 | Cliente | Confira que nenhum nome de funcionário aparece no link | Nenhum nome da equipe | [ ] |
| 3B.5 | Atendente | **Pronto para buscar** → **Peguei** → **Entregue** | A senha sai do Pronto da TV | [ ] |

### 3C. Entrega com motoboy

O pedido de entrega **não tem senha** e **não vai para a TV**: quem leva é o motoboy.

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 3C.1 | Cliente | Novo pedido: 1 X-Salada, **Entrega**, escolha "Bairro Teste 1", endereço inventado → **Pagar com Pix** → código de teste → **Simular pagamento (teste)** | Pedido confirmado; a taxa do bairro aparece no total | [ ] |
| 3C.2 | Cozinheira | **Iniciar** → **Pronto** | Nada aparece na TV | [ ] |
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
| 3E.2 | Cozinheira | No celular da loja: **Visão geral** → na Coxinha, **Acabou** | "saiu de todos os canais" (também some do totem) | [ ] |
| 3E.3 | Gerente | **Devoluções online** → **Cancelar pedido online** → número do pedido → motivo da loja ("item acabou") → diga se o material serve → **Cancelar o pedido** | O pedido fica cancelado e a devolução vai para o provedor | [ ] |
| 3E.4 | Cliente | Abra o link do pedido | "Pagamento a devolver" e, logo depois, "Pagamento devolvido" | [ ] |
| 3E.5 | Gerente | **Devoluções online** → aba **Devolvidas** | A devolução aparece, com quem cancelou, quando e o porquê | [ ] |
| 3E.6 | Cozinheira | **Visão geral** → na Coxinha, **Voltou** | O estoque volta a decidir sozinho se ela está à venda | [ ] |

Problema: ______________________________________________

---

## Parte 4. Totem e TV de retirada (dados de verdade)

O totem da homologação usa o **mesmo cardápio, estoque, cozinha e caixa** das outras partes. Todo pedido pago nele vai para
a cozinha, baixa o estoque uma vez e ganha senha. O pagamento é **só por Pix** na homologação (o cartão aparece "Em breve",
veja "O que ainda não dá"). Quem "paga" o Pix do totem é o Sócio, na gestão, pelo **Simular pagamento (teste)** (1B).

Precisa da Parte 1G (totem e TV pareados). Deixe a TV à vista durante toda esta parte.

A tela final do totem (a da senha) **volta sozinha ao início em 20 segundos**: leia o QR do Acompanhe logo que ela aparecer.

### 4A. Pedido para levar, sem conta, com Pix

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 4A.1 | Cliente | No totem, toque na tela de descanso | "Olá! Onde você vai comer?" com **Comer aqui** e **Levar**, e o cartão "Tem o app E-MOTION?" | [ ] |
| 4A.2 | Cliente | Toque **Levar**. No cardápio, escolha 1 X-Salada → **Adicionar** | Volta ao cardápio; embaixo aparecem o total e a quantidade de itens | [ ] |
| 4A.3 | Cliente | Toque **Ver pedido** (embaixo) e, em "Seu pedido", **Continuar** | "Como podemos te chamar?" (opcional) com **Mostrar meu primeiro nome na TV** desmarcado | [ ] |
| 4A.4 | Cliente | Toque **Pular, só a senha** | "Como você quer pagar?" com o total, **Pix** e **Cartão** com "Em breve. Por enquanto, pague com Pix ou no caixa" | [ ] |
| 4A.5 | Cliente | Toque **Pix** | "Pague com Pix", o valor, o QR, "Vence em" com o relógio descendo (15 minutos) e "Aguardando a confirmação do banco…" | [ ] |
| 4A.6 | Cozinheira | Olhe o tablet **antes** do pagamento | O pedido **não** aparece: sem Pix pago, nada vai para a cozinha | [ ] |
| 4A.7 | Sócio | Gestão: **Configurações → Totens e TVs → Totens de autoatendimento → Pix dos totens (teste)** | O Pix do "Totem do ensaio" aparece, com o valor e **Esperando o Pix** | [ ] |
| 4A.8 | Sócio | Toque **Simular pagamento (teste)** | "Pago no banco de teste e confirmado pelo sistema. O Totem do ensaio mostra a senha." (ou "A confirmação do sistema ainda não chegou...": espere alguns segundos) | [ ] |
| 4A.9 | Cliente | Olhe o totem | "**Pedido confirmado!**", a **Senha** grande, "Fica pronto por volta de", "Quando ficar pronto, retire no caixa" e "Pago com Pix" | [ ] |
| 4A.10 | Cliente | Na mesma tela, veja o que **não** aparece | Nenhum botão de WhatsApp, e-mail ou imprimir, nem QR da nota (entram depois) | [ ] |
| 4A.11 | Cozinheira | Olhe o tablet | O pedido aparece **uma vez só**, com a mesma **Senha** do totem | [ ] |

Anote a senha do totem (não é segredo): ______

### 4B. Acompanhe pelo celular, TV e entrega

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 4B.1 | Cliente | Na tela final do totem (antes dos 20 s), aponte a câmera do celular para o QR **Acompanhe pelo celular** | Abre na loja **Acompanhe seu pedido**, com **Sua senha** (a mesma do totem) e a previsão | [ ] |
| 4B.2 | Cliente | Confira o que a página mostra | Só a senha e a situação (e quantos pedidos estão na frente). Nenhum nome, item ou valor | [ ] |
| 4B.3 | Você | Olhe a TV | A senha do totem está em **Preparando**, sem nome | [ ] |
| 4B.4 | Cozinheira | **Iniciar** → **Pronto** | Na TV, a senha vai para **Pronto** com "Retire no caixa", com o "plim". O Acompanhe muda sozinho | [ ] |
| 4B.5 | Atendente | **Pronto para buscar** → **Peguei** → **Entregue** | A senha sai do Pronto da TV | [ ] |
| 4B.6 | Gerente | **Histórico de pedidos** → procure o pedido | Aparece com o canal **Totem** e a senha na coluna **Senha**. Ninguém do caixa precisou marcar Pago: quem confirma é o Pix | [ ] |

### 4C. Comer aqui com a conta do app, desconto e pontos do Clube, "Combina com"

Precisa da conta da 1F.4 entrada na loja, no celular 3. O desconto e a troca de pontos só aparecem se o Clube estiver ligado
(1F.3) e a conta tiver direito.

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 4C.1 | Cliente | No totem, no cartão "Tem o app E-MOTION?", toque **Tenho o app** | Aparece um QR com "Aponte a câmera do celular" e "Ele vale 2 minutos e uma vez só" | [ ] |
| 4C.2 | Cliente | No celular 3, leia o QR | Abre na loja "Conectar ao Totem do ensaio?" com o seu primeiro nome. Toque **Conectar** | [ ] |
| 4C.3 | Cliente | Olhe o totem | Abre a pergunta com **Sou eu** e **Não sou eu**. Toque **Sou eu** | [ ] |
| 4C.4 | Cliente | Olhe o totem | "Conectado ao seu app", só o primeiro nome (e os pontos, se a conta for do Clube). Nenhum e-mail ou telefone | [ ] |
| 4C.5 | Cliente | Toque **Comer aqui**. Abra o X-Salada | Abre o produto, com os alérgenos | [ ] |
| 4C.6 | Cliente | Veja se aparece **Combina com · os mais pedidos juntos** | Aparecem produtos que saíram junto com o X-Salada nas Partes 2 e 3 (ex.: o Café). Nunca uma sobremesa. Com poucos pedidos na homologação, pode não aparecer: anote aqui ____ | [ ] |
| 4C.7 | Cliente | Se aparecer, toque num deles → **Adicionar** na folha que abre. Depois **Adicionar** o X-Salada | Os dois vão para o pedido | [ ] |
| 4C.8 | Cliente | Toque **Ver pedido** | "Seu pedido", com **Comer aqui** e o total. Com o Clube: "Você ganha ... pontos quando o pedido for pago" | [ ] |
| 4C.9 | Cliente | Se aparecer o desconto do Clube "(confirme no seu celular)", toque **Confirmar no celular** | O totem mostra **2 números** | [ ] |
| 4C.10 | Cliente | No celular 3, na página do totem, digite os 2 números e toque **Usar** | No celular: "Confirmado no celular. No totem, toque em Continuar para pagar." No totem: "Confirmado no seu celular" e o desconto no total | [ ] |
| 4C.11 | Cliente | **Continuar** → **Pular, só a senha** → **Pix** | O Pix sai com o valor **já com o desconto** | [ ] |
| 4C.12 | Sócio | **Pix dos totens (teste)** → **Simular pagamento (teste)** | O totem mostra a senha e "Quando ficar pronto, o atendente leva até a sua mesa" | [ ] |
| 4C.13 | Cliente | Com o Clube: no celular 3, abra **Sua conta** na loja | Os pontos do pedido entraram. A página do totem no celular já não está conectada (o totem desconecta sozinho ao pagar) | [ ] |
| 4C.14 | Você | Olhe a TV | A senha em **Preparando**; quando a cozinha tocar **Pronto**, vai para **Pronto** com "O atendente leva até a mesa" | [ ] |

### 4D. Repetir o último pedido

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 4D.1 | Cliente | No totem, conecte a mesma conta (4C.1 a 4C.3) e escolha **Levar** | No alto do cardápio: "Ana, repetir seu último pedido?" (com o primeiro nome da conta), a lista com quantidade e nome, **sem preço** | [ ] |
| 4D.2 | Cliente | Toque **Repetir** | "Seu último pedido foi para o pedido". Os itens entram com o preço de hoje | [ ] |
| 4D.3 | Cliente | Toque no nome, no alto | "Sair da sua conta?" e "O pedido continua aqui, mas sem pontos nem desconto do Clube." Toque **Sair**: o nome some do alto e o pedido continua | [ ] |
| 4D.4 | Cliente | Toque **Recomeçar** (no alto) | "Pedido cancelado" e "Nada foi cobrado." | [ ] |

### 4E. Chamar atendente

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 4E.1 | Cliente | No totem, monte um pedido e toque **Chamar atendente** (no alto) | "Já avisamos a equipe" e "Alguém vem até você. Seu pedido continua aqui." | [ ] |
| 4E.2 | Atendente e Supervisor | Olhe o sino | Chega "**Totem chamou**", com o nome do totem, a hora e onde o cliente está. Nenhum nome de cliente | [ ] |
| 4E.3 | Cliente | Toque **Chamar atendente** de novo | "A equipe já foi chamada". Nenhum aviso novo chega | [ ] |
| 4E.4 | Atendente | **Alertas** → no aviso do totem, **Resolver** | O aviso sai. Para o supervisor, ele aparece resolvido, com o nome de quem atendeu | [ ] |
| 4E.5 | Cliente | Toque **Recomeçar** | "Pedido cancelado" e "Nada foi cobrado." | [ ] |

### 4F. Senha para todos, de uma vez na TV

Confira o que as Partes 2, 3 e 4 já mostraram. Se algum item não aconteceu, anote o número do passo.

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 4F.1 | Você | Balcão (2A.5), totem (4A, 4C) e retirada da loja (3A) | Todos ganharam senha, e todas entraram na TV | [ ] |
| 4F.2 | Você | Mesa (2A.1) e entrega (3C) | A mesa **não** tem senha e aparece só no Pronto, como "Mesa" e o número. A entrega não aparece na TV | [ ] |
| 4F.3 | Você | A TV em qualquer momento | Nunca aparece nome, item, valor ou número do pedido. A senha sai do Pronto no Entregue ou 5 minutos depois de pronta | [ ] |
| 4F.4 | Sócio | **TVs de senhas** → na "TV do ensaio", **Revogar** e confirme | Na TV: "TV desligada do sistema", sem nenhuma senha na tela | [ ] |
| 4F.5 | Sócio | Pareie a TV de novo, como na 1G.5 e na 1G.6 (a TV revogada não volta: é um pareamento novo) | Ela volta a mostrar as senhas | [ ] |

### 4G. Casos de erro: preço que muda, Recomeçar no pagamento, internet que cai

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 4G.1 | Cliente | No totem: **Levar** → 1 Café expresso → **Ver pedido** → **Continuar** → **Pular, só a senha**. Pare em "Como você quer pagar?" | O total aparece. Não toque em nada ainda | [ ] |
| 4G.2 | Gerente | **Produtos** → Café expresso → em **Preço (R$)** (o da loja), aumente R$ 1,00 → salve | Preço novo salvo | [ ] |
| 4G.3 | Cliente | No totem, toque **Pix** | "**O total mudou para R$ ...** Confira o pedido..." e "Nada foi cobrado." O totem volta para "Seu pedido" com o valor novo. **Nenhum QR** aparece | [ ] |
| 4G.4 | Sócio | **Pix dos totens (teste)** | Nenhum Pix novo do totem na lista | [ ] |
| 4G.5 | Cliente | Em "Seu pedido", **Continuar** → **Pular, só a senha** → **Pix** | Agora o Pix sai, com o valor novo | [ ] |
| 4G.6 | Cliente | Na tela do Pix, toque **Recomeçar** (no alto) | "Pedido cancelado" e "Nada foi cobrado." | [ ] |
| 4G.7 | Sócio | **Pix dos totens (teste)** | Esse Pix **não** está mais na lista: não dá para pagar um pedido cancelado | [ ] |
| 4G.8 | Gerente | **Produtos** → Café expresso → volte o preço anotado na 1D | Preço de volta ao normal | [ ] |
| 4G.9 | Cliente | Novo pedido até a tela do Pix. O Sócio toca **Simular pagamento (teste)** e, **logo em seguida**, o cliente toca **Recomeçar** | O pagamento não se perde: o totem mostra a **senha** (pode passar antes por "Não deu para cancelar agora... Se você já pagou, espere a senha aqui."). Nunca "Pedido cancelado" | [ ] |
| 4G.10 | Cozinheira | Olhe o tablet | Esse pedido aparece **uma vez só** | [ ] |
| 4G.11 | Cliente | No totem, no início (sem pedido), **desligue o Wi-Fi** do aparelho | "Este totem está fora do ar agora" e "Faça seu pedido no caixa, por favor." Sem "Chamar atendente" | [ ] |
| 4G.12 | Cliente | Religue o Wi-Fi | O totem volta sozinho para a tela de descanso (pode levar alguns segundos) | [ ] |
| 4G.13 | Cliente | Novo pedido até a tela do Pix. **Desligue o Wi-Fi** do totem | "Este totem está fora do ar agora" e "Já pagou com Pix? **Espere aqui:** a senha aparece quando a internet voltar." | [ ] |
| 4G.14 | Sócio | Com o totem ainda sem internet: **Pix dos totens (teste)** → **Simular pagamento (teste)** | O Pix é pago e confirmado pelo sistema | [ ] |
| 4G.15 | Cliente | Religue o Wi-Fi do totem | Aparece a **senha** desse pedido. A cozinha recebe uma vez só | [ ] |
| 4G.16 | Gerente | (Opcional, só no horário da loja) Deixe o totem **sem internet por 4 minutos** | Gerente e sócios recebem "**Totem sem sinal**". Ao religar, chega "**Totem voltou**" | [ ] |
| 4G.17 | Cliente | (Opcional) Gere um Pix e espere 15 minutos sem pagar | "O tempo do Pix acabou" e "Nada foi cobrado." com **Gerar novo Pix** | [ ] |

Problema: ______________________________________________

---

## Parte 5. Estoque

### 5A. Cada pedido baixou uma vez só

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 5A.1 | Gerente | **Estoque da cozinha** → carne → **Histórico** | Uma linha **"Usado (venda)"** para cada X-Salada enviado nas Partes 2, 3 e 4 | [ ] |
| 5A.2 | Gerente | Compare com os pedidos: os reenvios (2A.4), a simulação repetida (3A.6), o Recomeçar depois de pagar (4G.9), a internet que caiu (4G.15), o Iniciar, o Pronto e o Pago | **Nenhum** deles criou linha nova | [ ] |
| 5A.3 | Gerente | Confira os pedidos pagos online e no totem: a baixa aparece só **depois** do pagamento confirmado | Nenhum "Usado (venda)" antes do Simular pagamento. Os pedidos cancelados no totem (4D.4, 4E.5, 4G.6) não baixaram nada | [ ] |
| 5A.4 | Gerente | Compare o saldo de agora com o anotado na 1D.3 | Saldo inicial − (ficha × pedidos) + devoluções = saldo de agora | [ ] |

### 5B. O que está à venda muda sozinho

| # | Quem | Passo | Resultado esperado | OK |
|---|---|---|---|---|
| 5B.1 | Atendente | Venda Coxinhas até gastar o estoque da 1D.4 | Depois da última, o atendente não consegue mais lançar a Coxinha e ela some da venda na loja online e no totem | [ ] |
| 5B.2 | Gerente | **Produção agora → O que está à venda agora** | A Coxinha aparece como **Esgotado no estoque** (ninguém digitou nada) | [ ] |
| 5B.3 | Gerente | Dê entrada na Coxinha em **Estoque da cozinha** | Ela volta a ficar **À venda** sozinha, no salão, na loja e no totem | [ ] |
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
| 6.7 | Sócio | **Relatório de vendas** → **Hoje** → **Vendas por canal** | Mesa, Balcão, Retirada, Totem e Delivery separados, com os pedidos do ensaio | [ ] |
| 6.8 | Sócio | **Faturamento** → **Este mês** | O fechamento conferido entra sozinho em **Recebido nos caixas** | [ ] |
| 6.9 | Caixa | Procure **Contas** ou **Faturamento** no menu do caixa | Não aparecem: o caixa não vê o financeiro | [ ] |
| 6.10 | Gerente | **Histórico de pedidos** → abra um pedido do ensaio | Linha do tempo com cada passo, hora e quem fez | [ ] |

Problema: ______________________________________________

---

## Parte 7. Se algo der errado

1. **Não tente consertar no sistema.** Pare naquele passo e anote.
2. Tire uma **foto da tela** (print).
3. Mande no chat:
   - o **número do passo** (ex.: "4G.9");
   - a **hora** em que aconteceu (do relógio do aparelho);
   - **quem fez** (o login de teste, ex.: `teste.caixa`) e em qual aparelho;
   - o que apareceu e o que era esperado.
4. **Na foto e no chat, nunca:** senha, código do autenticador, código de teste da homologação, código de pareamento.
5. Se for possível, siga para o próximo passo que não depende daquele.

Lembrete: **nada é real**. O Pix é de mentira, o cartão não cobra, a nota é de mentira e os dados são fictícios. Não há
risco para a loja nem para clientes. Tudo fica registrado com autor e hora, e nada se apaga: o que deu errado também é
útil para corrigir.

---

## O que ainda não dá para ensaiar

| O quê | Por quê | Quando |
|---|---|---|
| **Cartão no totem** | A tela do cartão já existe, mas na homologação a maquininha de mentira (simulador) **não está ligada** no servidor: o botão Cartão aparece "Em breve" e a gestão diz "O pagamento com cartão no totem não está ligado neste servidor." A maquininha de verdade (Mercado Pago Point) espera a parte 2 do cartão, pelo nosso sistema, sem a chave no totem | Quando a homologação ligar o simulador do cartão, este roteiro ganha os passos do cartão |
| **Mesa ou bancada escolhida no totem** | No "Comer aqui" do totem ainda não se escolhe a mesa: a tela final diz "o atendente leva até a sua mesa", sem número, e a TV mostra só a senha | Quando o pedido do totem gravar o lugar |
| **Comprovante do totem** (nota por QR, WhatsApp, e-mail, imprimir) | Depende do contador, da impressora do totem e do canal de mensagem | No fim do sistema |
| **Senha na tela do atendente e do caixa, e comprovante impresso da senha no balcão** | Hoje a senha do balcão aparece no tablet da cozinha, na TV e no Histórico, mas não na tela de quem lança o pedido | Próximos passos do plano "senha para todos" |
| **Nome na TV** | A escolha "Mostrar meu primeiro nome na TV" já fica gravada, mas a TV ainda mostra só a senha | Num passo seguinte da TV |
| **Aviso no celular com a senha** | Ainda não construído | Último passo do plano "senha para todos" |
| **Nota fiscal de verdade** | Depende do contador (regime, códigos, contingência). A homologação usa o simulador | No fim do sistema, com a lista única do contador (`docs/contador/pendencias-consolidadas.md`) |
| **Pix de verdade** | Depende da conta e do acesso de produção no banco (Itaú). Hoje só o simulador | Quando o banco liberar |
| **Maquininha do balcão ligada ao sistema** | Depende da adquirente escolhida. Hoje o cartão do balcão é só o registro do comprovante | Depois das respostas das adquirentes |
| **Produção (no ar)** | Depende do domínio e do servidor de produção | Depois de "Publique tudo" |
| **Textos do jurídico** (Clube, privacidade) | O jurídico ainda vai responder (lista única `docs/juridico/pendencias-consolidadas.md`) | No fim do sistema |

---

## Checklist final do Portão 3

O ensaio está aprovado quando todos os itens estiverem marcados:

- [ ] Parte 1: preparação feita, com bairros e regra do motoboy de teste, totem e TV pareados.
- [ ] Parte 2: mesa e balcão do começo ao fim; senha do balcão e "Mesa" na TV; dinheiro, cartão e Pix; dividir; cancelar
      item; Clube na mesa (se ligado); convênio; desconto de funcionário.
- [ ] Parte 3: pedido online com Pix de mentira e senha; link do pedido; entrega com código e prestação de contas; devolução.
- [ ] Parte 4: pedido do totem do começo ao fim com o Simular pagamento; Acompanhe pelo QR; conta do app, pontos e desconto
      (se o Clube estiver ligado); repetir o último pedido; Chamar atendente; a TV com todas as senhas; preço que muda,
      Recomeçar no pagamento e internet que cai sem cobrar errado.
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
- [ ] Confira que o preço do Café expresso voltou ao normal (4G.8).
- [ ] Feche o que ficou aberto (mesas, caixa).
- [ ] Se o totem e a TV do ensaio não forem ficar na loja: **Revogar** cada um em **Configurações → Totens e TVs**.
- [ ] Mande no chat a foto deste roteiro preenchido.
