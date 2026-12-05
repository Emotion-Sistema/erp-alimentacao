# Roteiro de testes: E11 a E18

Versão de 05/12/2026 (a de 04/12 ia até a E16; entraram o caixa, E17, e o fechamento, E18). Cobre o que foi feito desde a última vez que você testou:

| Etapa | O que é |
|---|---|
| E11 | Pedido e baixa do estoque |
| E12 | O que está à venda |
| E13 | Aplicativo do atendente e QR da mesa |
| E14 | Telas da cozinha |
| E15 | Aviso de pronto, entrega e histórico |
| E16 | Previsão de tempo |
| E17 | Caixa: abrir, receber, dividir a conta, desconto e conta do funcionário |
| E18 | Fechamento do caixa: conferência do gerente, cofre, autorização pelo celular, alertas |

Tempo estimado: **3 a 4 horas** na primeira vez. Pode fazer em dias diferentes: cada bloco é independente
depois da Parte A (preparação).

**Como anotar.** Em cada passo, marque `[x]` quando der certo. Se der errado, escreva em "Problema" o que
apareceu na tela (de preferência com uma foto da tela). Depois mande este arquivo, ou as fotos, no chat.

---

## 1. Endereços

| Para quê | Endereço |
|---|---|
| Gestão (computador, celular do atendente e tablet da cozinha) | https://gestao.187-53-114-38.sslip.io |
| Página do cliente pelo QR da mesa | O link sai na hora de gerar o QR (começa com `https://loja.187-53-114-38.sslip.io/mesa/`) |

- É a **homologação**: dados de teste, nada vale de verdade e nada vai para o ar.
- Ela recebe sozinha o que entra na versão principal. A E16 entrou hoje.
- Use o **Google Chrome** em todos os aparelhos.

## 2. Aparelhos

| Aparelho | Quem "faz o papel" | Obrigatório? |
|---|---|---|
| Computador | Gerente (e você, como dono) | Sim |
| Celular 1 | Atendente | Sim |
| Tablet 1 | Cozinha: tela **Por tipo** (Hambúrgueres) | Sim |
| Celular 2 | Cliente da mesa (QR) e depois Atendente 2 | Sim |
| Tablet 2 | Cozinha: tela **Geral** (ou **Elevador**) | Recomendado. Sem ele, use o Tablet 1 e troque a tela quando o roteiro pedir. |

**Não esqueça:**
- [ ] Som ligado e volume alto nos tablets e nos celulares.
- [ ] Os aparelhos com a tela sem apagar sozinha. No Android: Configurações → Tela → Tempo limite da tela → 30 minutos.
- [ ] Todos na internet.
- [ ] Use **uma aba anônima** quando precisar entrar com outro usuário no mesmo aparelho. Ou saia do usuário pelo menu da conta antes de trocar.

## 3. Usuários para criar

Crie pelo **computador**, entrando com o seu login de dono. Caminho: **Gestão → Funcionários**.
- Use nomes fictícios, como na tabela.
- Anote a senha inicial de cada um.
- Para cozinheira e auxiliar, defina também o **código de 4 números**. Não pode repetir número nem ser sequência: nada de 1111 ou 1234.

| Nome | Usuário (para entrar) | Cargo | Código de 4 números | Usado em |
|---|---|---|---|---|
| Teste Gerente | teste.gerente | Gerente geral | não precisa | Computador |
| Teste Supervisor | teste.supervisor | Supervisor | não precisa | Liberar venda sem estoque, gerar QR |
| Teste Atendente | teste.atendente | Atendente | não precisa | Celular 1 |
| Teste Atendente Dois | teste.atendente2 | Atendente | não precisa | Celular 2 (E15) |
| Teste Cozinheira | teste.cozinheira | Cozinheira | ex.: 4827 | Tablet 1 |
| Teste Auxiliar | teste.auxiliar | Auxiliar de cozinha | ex.: 5913 | Tablet 2 |
| Teste Caixa | teste.caixa | Caixa | não precisa | Computador do caixa (E17 e E18) |

- [ ] Os 7 usuários criados, com as senhas anotadas.
- [ ] Os códigos da cozinheira e do auxiliar definidos.
- Dono e administrador entram com o código do aplicativo autenticador (segundo fator). Os outros cargos, não.

Problema: ______________________________________________

## 4. Parte A: preparação (faça uma vez, no computador)

Entre como **Teste Gerente** ou como você (dono).

### A1. Produtos de teste
Você precisa de 3 produtos. Se não houver parecidos, crie em **Cadastros → Produtos**:

| Produto | Tipo de produção | Tempo de preparo | Ficha técnica |
|---|---|---|---|
| X-Salada (ou outro hambúrguer) | Hambúrgueres | 10 min | Sim, com pão e carne |
| Café expresso | Cafeteria | 3 min | Sim, com café |
| Produto sem ficha (ex.: "Teste sem ficha") | Pratos e grelhados | 10 min | **Não** |

- [ ] Os 3 produtos existem, ativos e com preço.
- [ ] A ficha do X-Salada e a do café estão completas, em **Fichas técnicas**.

### A2. Estoque
Em **Estoque**, dê entrada no estoque **em uso**:
- carne e pão para uns 10 X-Salada;
- café para uns 10 cafés.
- [ ] Entradas feitas. No Novo pedido, os 3 produtos aparecem **à venda**.

### A3. Turnos e tipos de produção
- [ ] **Gestão → Turnos**: os dois turnos da casa estão lá (08h-15h30 e 15h30-23h30).
- [ ] **Cadastros → Tipos de produção**: existem Hambúrgueres, Pratos e grelhados e Cafeteria. No fim da página aparecem as seções novas "Capacidade em cada turno" e "Previsão de tempo".

### A4. Tablets da cozinha
Faça isto **no próprio tablet**.
1. Abra o endereço da gestão e entre como **Teste Gerente**.
2. Vá em **Estações** e cadastre o tablet com um nome: "Tablet Chapa" no Tablet 1, "Tablet Geral" no Tablet 2.

Ao cadastrar, o login do gerente sai daquele aparelho, e ele passa a ser a tela da cozinha.

3. Pelo **computador**, em **Estações**, no cartão de cada tablet, use **Escolher a tela**:
   - Tablet Chapa: "Por tipo de produto", marque Hambúrgueres e salve.
   - Tablet Geral: "Geral" e salve.
4. Em cada tablet, a pessoa toca na **própria foto** e digita o **código**:
   - Tablet 1: Teste Cozinheira.
   - Tablet 2: Teste Auxiliar.
5. Toque em **Ativar som**.

- [ ] Os dois tablets mostram a tela certa, com o nome da pessoa e o som ativado.

Problema: ______________________________________________

---

## 5. Parte B: E12, o que está à venda

| # | Passo | O que deve acontecer | OK |
|---|---|---|---|
| B1 | Tablet ou computador como cozinha: **Produção → "O que está à venda agora"** → **Acabou** no X-Salada | O X-Salada fica "Acabou" | [ ] |
| B2 | Celular 1 (Teste Atendente): **Novo pedido** numa mesa | O X-Salada tem o selo **Acabou** e não deixa lançar | [ ] |
| B3 | Volte e toque em **Voltou** no X-Salada | No atendente, o X-Salada volta a ser vendido | [ ] |

Problema: ______________________________________________

## 6. Parte C: E11, pedido e baixa do estoque

| # | Passo | O que deve acontecer | OK |
|---|---|---|---|
| C1 | No computador, anote o saldo de carne em **Estoque** | Número anotado: ______ | [ ] |
| C2 | Celular 1: Mesas → uma mesa livre → lançar **1 X-Salada** → **Enviar** | Mensagem "Enviado para a cozinha" | [ ] |
| C3 | No Estoque, confira a carne | Baixou **uma vez só** a quantidade da ficha | [ ] |
| C4 | Reabra o pedido e toque Enviar de novo, ou recarregue a página | **Não** baixa de novo e **não** cria outro pedido na cozinha | [ ] |
| C5 | Lance 1 **Teste sem ficha** e envie | Vai para a cozinha normalmente e **não** baixa nada do estoque | [ ] |
| C6 | No Estoque, deixe a carne com menos do que 1 ficha (lance uma perda) e tente enviar 1 X-Salada | Aparece que falta estoque e que **o supervisor ou o gerente pode liberar com a senha** | [ ] |
| C7 | Digite o usuário e a senha do **Teste Supervisor** e toque em **Liberar e enviar** | Envia. Baixa o que havia, sem ficar negativo. Fica registrado quem liberou | [ ] |
| C8 | Tente liberar com o usuário do **Teste Atendente** | Recusado | [ ] |

Problema: ______________________________________________

Depois de C8, dê entrada de carne de novo para continuar.

## 7. Parte D: E13, atendente e QR da mesa

| # | Passo | O que deve acontecer | OK |
|---|---|---|---|
| D1 | Celular 1: **Mesas** | Mapa com as mesas; ocupadas aparecem diferentes | [ ] |
| D2 | Abra uma mesa e lance 2 itens. Marque só 1 em "Enviar agora" e envie | Só o marcado vai para a cozinha; o outro fica na comanda | [ ] |
| D3 | Num item já enviado, toque em **Alterar** e escreva o motivo | Pede o motivo; o supervisor recebe um aviso | [ ] |
| D4 | Computador, como gerente: **Gestão → Alterações de pedidos** | A alteração aparece, com quem, quando e o motivo | [ ] |
| D5 | Como **Teste Supervisor**: **Mesas** → uma mesa → **Gerar QR Code da mesa** | Aparece o QR e o link | [ ] |
| D6 | Celular 2: abra o link (ou leia o QR) e entre com um nome (ex.: "Ana") | Abre o cardápio da mesa | [ ] |
| D7 | No Celular 2, marque 1 Café expresso e toque em **Encerrei** | — | [ ] |
| D8 | Celular 1 (atendente), na mesma mesa: **Conferir** → **Enviar os de Ana** | O café vai para a cozinha | [ ] |
| D9 | No Celular 2, toque em **Chamar o atendente** | O atendente recebe o aviso | [ ] |

Problema: ______________________________________________

## 8. Parte E: E14, telas da cozinha

| # | Passo | O que deve acontecer | OK |
|---|---|---|---|
| E1 | Celular 1: mesa nova → 1 X-Salada + 1 Café expresso → Enviar | Em até uns 3 s o X-Salada aparece no **Tablet Chapa** com campainha. O café **não** aparece nele | [ ] |
| E2 | Tablet Chapa: **Iniciar** no X-Salada | Fica verde e o relógio mostra quanto falta | [ ] |
| E3 | Celular 1: abra o pedido | O item mostra "Em preparo" | [ ] |
| E4 | Tablet Chapa: **Pronto** → **Desfazer** (em até 30 s) → **Pronto** de novo | Desfazer volta para "Em preparo"; depois fica Pronto | [ ] |
| E5 | Computador: **Produção** | O pedido andou de coluna (Na fila → Em preparo → Pronto) | [ ] |
| E6 | Deixe um pedido novo sem tocar por 3 min, depois por 6 min | Fica amarelo aos 3 min e vermelho aos 6 | [ ] |
| E7 | (Opcional) Tablet 2 na tela **Elevador**: toque em Enviar num pedido pronto | O pedido sai do elevador | [ ] |

Problema: ______________________________________________

## 9. Parte F: E15, aviso de pronto, entrega e histórico

| # | Passo | O que deve acontecer | OK |
|---|---|---|---|
| F1 | Celular 1: envie 1 Café expresso. Na tela da cafeteria (ou no Tablet Geral), marque **Pronto** | No Celular 1 aparece a faixa **"Pronto para buscar"** | [ ] |
| F2 | Celular 1: **Peguei** → **Entregue** | A faixa some e o item mostra "Entregue" | [ ] |
| F3 | Celular 2 como **Teste Atendente Dois**. Celular 1 envia outro café, a cozinha marca Pronto, e **ninguém** toca em Peguei por 60 s | Depois de 60 s o aviso aparece **também no Celular 2** | [ ] |
| F4 | No Celular 2, tente marcar Entregue sem ter tocado em Peguei | Não deixa: só quem pegou marca Entregue | [ ] |
| F5 | Celular 1: menu → **Histórico** → toque num pedido | Linha do tempo: cada passo com hora e quem fez; atrasos em vermelho | [ ] |
| F6 | Computador: **Gestão → Histórico de pedidos** → busque pelo número → abra → **Imprimir** e **Baixar planilha** | Imprime e baixa o arquivo | [ ] |

Problema: ______________________________________________

## 10. Parte G: E16, previsão de tempo

| # | Passo | O que deve acontecer | OK |
|---|---|---|---|
| G1 | Celular 1: **Novo pedido** | No topo, a fila de agora (ex.: "Cozinha: sem fila" ou "10 a 15 min") | [ ] |
| G2 | Lance 1 X-Salada **sem enviar** | Aparece "Se enviar agora: 10 a 15 min, pronto por volta de HH:MM" (10 min de preparo + 2 de elevador) | [ ] |
| G3 | Envie | O envio mostra a previsão e o horário | [ ] |
| G4 | Envie mais 2 X-Salada de outra mesa e olhe o primeiro pedido de novo | Os novos esperam o primeiro; a previsão deles é maior | [ ] |
| G5 | **Tablet Geral**: num pedido da fila, toque **Dar prioridade** | O cartão sobe para o topo com a etiqueta **Prioridade**. O tablet mostra qual tipo está mais demorado | [ ] |
| G6 | Celular 1: abra o pedido que perdeu a vez | A previsão fica **vermelha** com "prometido para HH:MM: avise o cliente". Chega um aviso urgente se piorou 5 min ou mais | [ ] |
| G7 | Celular 2 pelo QR da mesa (Parte D): envie um item da mesa | O cliente vê "previsto para HH:MM", quantos pedidos estão na frente e a etapa de cada item. **Nenhum nome de funcionário** aparece | [ ] |
| G8 | Computador: **Cadastros → Tipos de produção → Capacidade em cada turno → Ajustar** em Hambúrgueres; ponha 2 no turno de agora e salve | A tabela mostra 2. Pedidos novos de hambúrguer passam a sair 2 por vez (a previsão cai) | [ ] |
| G9 | Mesma página, **Previsão de tempo**: mude o elevador para 3 min e salve; depois volte para 2 | Mensagem "Ajustes da previsão de tempo salvos." | [ ] |
| G10 | Entre como **Teste Supervisor** na mesma página | Vê tudo, mas **sem** Ajustar e sem Salvar | [ ] |
| G11 | Computador: **Produção** → "Fila de agora" e "Prometido x realizado" | Mostra quantos ficaram prontos no prazo, quantos atrasaram e os mais atrasados | [ ] |

Problema: ______________________________________________

**O que é normal na E16:**
- A previsão é sempre arredondada **para cima**: "10 a 15 min".
- O tempo **real** de cada prato só começa a valer depois de **20 preparos** marcados (Iniciar e Pronto). Até lá vale o tempo do cadastro.
- "Prometido x realizado" só conta pedidos enviados depois de hoje.

## 11. Parte H: E17, caixa

Use o **computador** como caixa (entre como **Teste Caixa**, menu **Caixa**) e o **Celular 1** como atendente.

| # | Passo | O que deve acontecer | OK |
|---|---|---|---|
| H1 | **Caixa → Início do turno**: marque a lista, escolha o terminal e conte o troco (ex.: 2 notas de R$ 50 e 5 de R$ 10) | O sistema soma R$ 150,00. Toque **Abrir o caixa** | [ ] |
| H2 | Depois de aberto, olhe a tela | Ela **não mostra** o valor do troco nem quanto deveria haver na gaveta | [ ] |
| H3 | Celular 1: lance 2 cafés numa mesa, envie e toque **Pedir a conta** | No caixa, em **Receber**, a mesa aparece destacada como "conta pedida" | [ ] |
| H4 | Caixa: abra a conta, receba **parte em Pix** e **o resto em dinheiro**, dando uma nota maior | O troco aparece certo; a conta fica **Paga** | [ ] |
| H5 | Noutra mesa com 3 itens: **Dividir a conta → em partes iguais** entre 2 pessoas; receba a parte de cada um | Cada parte bate no centavo; a conta só fecha quando as duas pagam | [ ] |
| H6 | Numa conta: **Desconto → Funcionário**; o **Teste Atendente** digita o próprio usuário e senha | Entram 15% de desconto. O caixa não consegue dar desconto de funcionário para si mesmo | [ ] |
| H7 | Pague uma compra com a forma **Conta do funcionário** (o funcionário confirma com a senha). Depois, em **Caixa → Conta do funcionário**, receba uma parte | O saldo devedor diminui. Em **Minha conta**, o funcionário vê o extrato | [ ] |
| H8 | Entre no Celular 1 como **Teste Atendente** e tente achar onde marcar Pago | Não existe: **só o caixa marca Pago** | [ ] |

Problema: ______________________________________________

## 12. Parte I: E18, fechamento do caixa

Precisa do caixa aberto (Parte H). Use o **computador** (Teste Caixa) e o **celular** como gerente (Teste Gerente).

| # | Passo | O que deve acontecer | OK |
|---|---|---|---|
| I1 | Caixa: **Sangria** de R$ 40,00, motivo "Cofre", **número do envelope** (ex.: A0001), com o usuário e a senha do **Teste Supervisor** | A sangria entra. A tela mostra o lançamento, mas **sem o valor** | [ ] |
| I2 | Caixa: nova **Sangria** de R$ 10,00 com outro envelope, mas toque **Pedir ao gerente pelo celular** (sem senha) | Aparece "Esperando a resposta…" | [ ] |
| I3 | Celular como **Teste Gerente**: **Atendimento → Autorizações**, toque **Aprovar** | No caixa, a sangria entra sozinha com a aprovação do gerente | [ ] |
| I4 | Computador como **Teste Gerente**: **Gestão → Fechamentos do caixa → Caixas abertos agora → Contagem surpresa**; conte o dinheiro da gaveta | O sistema mostra quanto deveria haver e a diferença **só para o gerente** | [ ] |
| I5 | Caixa: **Fechar o caixa**. Conte o dinheiro **com R$ 20,00 a menos**, deixe R$ 100,00 de troco e digite o número de um envelope novo | Mensagem "Caixa fechado". O caixa **não vê** quanto deveria haver | [ ] |
| I6 | Gerente: abra os avisos | Chega um **alerta** de diferença acima da tolerância (R$ 2,00) | [ ] |
| I7 | **Gestão → Fechamentos do caixa**: abra o fechamento | Mostra fundo, esperado, contado, diferença, Pix e cartão por bandeira, sangrias e envelopes. Escreva a justificativa e toque **Conferir o fechamento** | [ ] |
| I8 | **Gestão → Cofre**: toque **Recontar** num envelope e conte | O valor declarado só aparece **depois** de gravar. Se não bater, pede uma observação e alerta o dono | [ ] |
| I9 | Abra o caixa de novo e deixe a tela **parada 5 minutos** | A tela bloqueia e só volta com a **senha do Teste Caixa**. Esc e recarregar não tiram o bloqueio | [ ] |
| I10 | Feche marcando **Passagem de caixa** (todo o dinheiro fica para o próximo operador) | Fecha sem envelope; quem abrir depois conta o mesmo valor | [ ] |
| I11 | Gerente: **Fechamentos do caixa → Resumo do dia** | Mostra o recebido por forma, descontos, estornos e diferenças do dia | [ ] |

Problema: ______________________________________________

**O que é normal na E18:**
- O caixa nunca vê quanto deveria haver na gaveta: só o gerente, o dono, o administrador e o financeiro veem os fechamentos.
- Diferença de até R$ 2,00 o sistema confere sozinho; acima disso, alerta e espera o gerente.
- Às 23h40 chega ao gerente e ao dono um alerta com o resumo do caixa do dia.
- Pix e cartão aparecem como o caixa lançou; a conferência automática com o banco e a maquininha vem na E19.

## 13. No fim

- [ ] Volte a capacidade de Hambúrgueres para **em branco** em todos os turnos, se não quiser manter.
- [ ] Feche os pedidos de teste que ficaram abertos.
- [ ] Feche o caixa de teste (Parte I) e confira o fechamento.
- [ ] Mande no chat este arquivo preenchido, ou as fotos dos problemas.

---

## 14. Perguntas para a gerência da empresa

Leve para a gerência (dono ou gerente geral) e escreva a resposta embaixo de cada uma. Onde houver um
número já sugerido, basta escrever "ok" se ele servir.

**Cozinha e produção**

1. **(E14) Quem usa a tela da cafeteria?** Hoje é quem tem cargo de cozinha (cozinheira ou auxiliar). Se for outra pessoa, como um barista, criamos o cargo.
   Resposta: ______________________________________________
2. **(E14) Cores da tela da cozinha.** Servem?
   - Esperando na fila: amarelo com **3 min** e vermelho com **6 min**.
   - Em preparo: amarelo com 70% do tempo e vermelho quando passa.
   - O supervisor é avisado com **5 min** sem ninguém tocar.

   Resposta: ______________________________________________
3. **(E14 e E16) Tempo de preparo e tipo de cada produto do cardápio** (hambúrguer, prato/grelhado, porção, salgado, almoço, cafeteria). Pode ser uma lista simples: produto, tipo e minutos.
   Resposta: ______________________________________________
4. **(E16) Quantos itens de cada tipo saem ao mesmo tempo em cada turno?** Ex.: Hambúrgueres: 4 de manhã, 6 à noite.
   Resposta: ______________________________________________
5. **(E16) A capacidade de cada turno fica fixa** (igual todo dia), **ou a casa prefere dizer a cada dia quantas pessoas estão na cozinha?** Hoje está fixa.
   Resposta: ______________________________________________
6. **(E16) Números da previsão.** Servem?
   - Conferência e elevador: **2 min**.
   - Embalagem na retirada: **2 min**.
   - Avisar o atendente quando a previsão piorar **5 min**.
   - Avisar o gerente com fila de **60 min**.
   - Pedido "tudo junto": avisar quando uma parte pronta espera a outra há **5 min**.

   Resposta: ______________________________________________

**Atendimento**

7. **(E15) 60 segundos.** Se o atendente que enviou não tocar "Peguei" em 60 s, o aviso vai para todos os atendentes. Serve?
   Resposta: ______________________________________________
8. **Números reais das mesas** (como estão pintados ou colados) e **quantos lugares tem a Bancada**.
   Resposta: ______________________________________________

**Estoque e compras**

9. **Quem cuida do estoque em cada turno e quem cuida das compras?**
   Resposta: ______________________________________________
10. **Prazo de entrega dos fornecedores** (em dias, por fornecedor principal) e **os itens que não podem faltar nunca.**
    Resposta: ______________________________________________

**Funcionários**

11. **Conta do funcionário** (o que ele consome com 15% de desconto e paga depois): fecha no fim do mês? Tem limite de valor? Alguém já desconta do salário?
    Resposta: ______________________________________________

**Sorveteria 60 Sabores** (perguntar à franqueadora)

12. Quando o caixa da E-MOTION sair do Mollsales, o sorvete precisa continuar sendo vendido no Mollsales? O sistema deles exporta as vendas ou tem integração (API)? O contrato permite integrar?
    Resposta: ______________________________________________

**Caixa, pagamentos e fechamento** (acrescentado em 05/12/2026, para a E18 e a E19)

13. **Qual maquininha a loja usa hoje?** A operadora (Stone, Cielo, Rede, PagBank, Mercado Pago, outra) e, se possível, o modelo do aparelho (está escrito nele ou no contrato). Serve para saber se dá para ligar a maquininha ao sistema e o valor do cartão entrar sozinho.
    Resposta: ______________________________________________
14. **Em qual banco ou empresa a loja recebe o Pix hoje?** Serve para o Pix entrar sozinho no sistema (o pedido fica pago quando o dinheiro cai).
    Resposta: ______________________________________________
15. **Se a maquininha ou o banco de hoje não permitirem ligar ao sistema, a casa aceita trocar de operadora ou abrir conta em outro lugar?** (Só depois de comparar custos; nada é contratado sem a sua decisão.)
    Resposta: ______________________________________________
16. **Fechamento com o supervisor no caixa.** A ideia: o supervisor conta o dinheiro sem ver quanto deveria haver; o dinheiro vai num envelope numerado e lacrado para o cofre; o gerente reconta o envelope depois, também sem ver o esperado, e o sistema avisa o gerente e o dono se algo não bater. **De quantos em quantos dias o gerente consegue recontar os envelopes?**
    Resposta: ______________________________________________
17. **Quem guarda a chave (ou o segredo) do cofre?**
    Resposta: ______________________________________________
18. **Autorizações** (sangria, desconto, estorno) com o supervisor no caixa: vão **só para o gerente** (aprovar pelo celular) ou **também para outro supervisor** que esteja no turno?
    Resposta: ______________________________________________
19. **Diferença no fechamento:** a partir de quanto o sistema deve alertar o gerente e o dono? Sugestão: acima de R$ 2,00.
    Resposta: ______________________________________________
20. **O gerente geral vê o movimento do dia e os fechamentos, mas não o financeiro do mês** (contas a pagar, faturamento do mês, contabilidade), que fica com o dono, o administrador e o financeiro. **Está certo?** Ou o gerente também deve ver o faturamento do mês?
    Resposta: ______________________________________________

**Fechamento do caixa: o que já está no sistema e precisa do seu "ok"** (acrescentado em 05/12/2026, depois da E18)

21. **Valor das sangrias antes de recontar.** Hoje o gerente geral consegue ver o valor de cada sangria (na auditoria e no relatório do fechamento) antes de recontar o envelope no Cofre. **Esconder esse valor até a recontagem, ou deixar como está?**
    Resposta: ______________________________________________
22. **Alertas ao gerente e ao dono.** Servem estes números? Mesmo operador com diferença acima da tolerância **3 vezes em 30 dias**; **5 descontos ou estornos** no dia pelo mesmo operador; estorno **até 10 minutos** depois do pagamento; caixa aberto há **12 horas**; conta pedida e **não paga há 30 minutos**.
    Resposta: ______________________________________________
23. **Conta sem pagar** conta a partir de **"Pedir a conta"** (na mesa é normal comer depois de o prato chegar). **Está certo?** Ou deve contar também no balcão a partir da entrega?
    Resposta: ______________________________________________
24. **Bloqueio da tela do caixa** depois de **5 minutos** parado. Serve?
    Resposta: ______________________________________________
25. **Autorização pelo celular:** vale **10 minutos** e vai ao **supervisor e ao gerente geral** (dono e administrador acompanham, mas não aprovam). Serve?
    Resposta: ______________________________________________

---

## 15. Pendências do sistema (para você saber)

Ficou para as próximas etapas, de propósito:

- **Reabrir uma conta já fechada** (paga e entregue): depende da nota fiscal (E20), porque reabrir uma conta com nota emitida pede cancelar ou corrigir a nota. A regra é combinada com o contador.
- **Pix e cartão entrando sozinhos no sistema:** E19 (Pix) e maquininha integrada. Dependem das perguntas 13 a 15.
- **Caixa lançar pedido de balcão direto no caixa**, recibo e espelho da conta para o cliente.
- **Dividir a conta pelo celular do cliente**, com o aceite dos outros da mesa.
- **Fechamento no financeiro:** cada fechamento conferido já gera o registro para o financeiro; a tela do financeiro é a E21.
