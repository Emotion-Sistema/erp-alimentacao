# Pendências do contador: tudo num lugar só

- Montado em: 25/12/2026, a partir do que já estava escrito no repositório (decisões, cérebro, página de andamento e
  PR 428). **Nada aqui é regra fiscal nova.** Cada item é uma pergunta que já existia, com a fonte.
- Decisão do responsável (25/12/2026): "quando terminarmos tudo que está programado para o sistema eu vejo todas as
  pendências que cabem ao contador e retorno". Este arquivo é o que vai ao contador no fim.
- Como ler cada item: **Pergunta** (em palavras simples), **Por que importa**, **O que o sistema faz hoje** (a hipótese
  atual) e **Fonte** (arquivo e item).
- Quando o contador responder: marque o item na lista do fim, e a resposta vira mudança numa decisão em `docs/decisoes/`
  (o Claude faz). Até lá, nada muda no sistema.
- Leituras do Claude sobre o regulamento de MG (itens da parte D) são só leitura, **não confirmadas**: por isso viraram
  perguntas.

## Já respondido

| # | Pergunta | Resposta | Quem e quando | Fonte |
|---|---|---|---|---|
| R1 | O desconto do Clube aparece na nota como desconto no item? | **Sim** | Contador ao responsável, 25/12/2026 | 0072 H19; 0048 H10 (PR 428, ainda aberto) |
| R2 | O prêmio trocado por pontos aparece na nota como desconto no item? | **Sim** | Contador ao responsável, 25/12/2026 | 0072 H19; 0048 H10 (PR 428) |
| R3 | Os pontos que o cliente ainda não usou precisam aparecer na contabilidade? | **Não** | Contador ao responsável, 25/12/2026 | 0072 H14, H57; PR 428 |
| R4 | Estado da loja | **Minas Gerais** (Juiz de Fora) | Responsável | `cerebro/empresa/perfil.md`; `cerebro/para-voce-fazer.md` (item do contador, 25/12) |

O que o sistema já fez com R1 a R3 (PR 428, branch `fix/nota-desconto-por-item`, migração 0117, ainda não juntado): cada
desconto vai na nota **no item a que pertence**; os pontos em aberto continuam só como número na gestão, fora do
financeiro. O que ainda falta confirmar disso está nos itens B1 a B3.

## A. Nota fiscal (NFC-e) e campos

**A1. Regime tributário da empresa** (Simples Nacional ou outro).
- Por que importa: muda os códigos de cada produto e o que a nota leva.
- Hoje: o campo "regime" existe em Configurações → Nota fiscal, vazio, "a definir com o contador".
- Fonte: 0048 "O que falta do dono e do contador"; página de andamento, "Mensagem da nota fiscal" (contador, item 1);
  RC-06 "Confirmar antes de especificar".

**A2. Qual documento sai em cada venda** (NFC-e ou NF-e; NFS-e só se houver serviço de fato).
- Por que importa: o sistema não pode presumir o documento por haver salão, delivery ou taxa de serviço.
- Hoje: nenhum documento real; só o emissor de simulação (homologação).
- Fonte: 0048 "O que falta" (contador); RC-06 "Primeira versão".

**A3. Códigos fiscais de cada produto** (NCM, CFOP, CST ou CSOSN e origem) e quais são obrigatórios de verdade.
- Por que importa: sem eles a nota não é autorizada.
- Hoje: os 4 campos existem na aba Fiscal do produto, opcionais, só o formato é conferido; nenhum valor preenchido. Sem
  os 4, o sistema recusa a nota antes de ir ao emissor.
- Fonte: 0048 H5 e seção 6; página, "Mensagem da nota fiscal" (contador, item 2).

**A4. Qual emissor de notas (provedor fiscal por API) usar**, escolhido junto com o contador.
- Por que importa: a parte 2 da E20 (nota de verdade) depende dele.
- Hoje: só o simulador; nada contratado ("nada contratado sem comparar custos").
- Fonte: 0048 "O que falta" (dono, com o contador); RC-06; `cerebro/para-voce-fazer.md` item E20 de 08/12.

**A5. Quem numera as notas** (o emissor ou o sistema), qual série e qual o último número usado hoje.
- Por que importa: número repetido ou pulado é problema fiscal.
- Hoje: o padrão é o emissor numerar; o sistema também sabe numerar sem buraco, se for o caso.
- Fonte: 0048 seção 5 e "O que falta"; página, "Mensagem da nota fiscal" (dono, item 2).

**A6. Combo e adicionais: como aparecem na nota.**
- Por que importa: o combo é um produto com vários itens dentro.
- Hoje: a nota leva a linha vendida (o combo, com o NCM do produto combo).
- Fonte: 0048 H9.

**A7. CPF na nota: entra? Quando?**
- Por que importa: muda as telas do caixa, da loja e do totem.
- Hoje: não existe ainda ("CPF na nota espera o contador"). No totem, se o contador pedir, seria digitado só para aquela
  nota, sem cadastro. (Na entrega em domicílio, ver D1.)
- Fonte: 0048 "O que falta" (contador); 0066 "Análises de 16/12"; RC-21 §5a; `cerebro/00-estado-atual.md` (25/12, 9h45).

## B. Desconto e cortesia

O contador respondeu só sobre o Clube e o prêmio (R1, R2). O resto do desconto no item é hipótese:

**B1. Cortesia na nota (H10a).**
- Pergunta: a cortesia vai 100% nos itens da cortesia (as unidades dadas, pelo preço da unidade)?
- Por que importa: diz em que produto o desconto aparece.
- Hoje: assim (PR 428).
- Fonte: 0048, seção "Desconto no item", H10a (PR 428).

**B2. Desconto da conta inteira repartido entre os itens (H10b).**
- Pergunta: o desconto do caixa (em % ou em valor) e o de funcionário podem ser repartidos entre os itens na proporção
  do valor de cada um, com o centavo que sobra do arredondamento indo para os primeiros itens da conta?
- Por que importa: a soma dos descontos dos itens tem de fechar com o desconto da nota.
- Hoje: assim (exemplo: R$ 6,01 de desconto em itens de R$ 10,01, R$ 40,06 e R$ 9,99 = R$ 1,01, R$ 4,01 e R$ 0,99).
- Fonte: 0048, seção "Desconto no item", H10b (PR 428).

**B3. Em que campo do XML vai o desconto do item** no emissor real.
- Por que importa: hoje o desconto por item existe só dentro do sistema e no simulador.
- Hoje: nada inventado; fica para a integração (parte 2 da E20).
- Fonte: PR 428, "Pendências"; 0048 H10 (texto do PR 428).

**B4. Conta de valor zero (tudo cortesia).**
- Pergunta: a conta toda em cortesia, sem valor, fica sem nota?
- Por que importa: hoje o sistema não pede nota nesse caso.
- Hoje: conta de valor zero não pede nota (H1, "a nota nasce no Pago", mantida pelo responsável em 18/12).
- Fonte: 0048 H1.

## C. Convênio e conta do funcionário

**C1. Convênio na nota** (a parte que a empresa paga na fatura).
- Por que importa: o almoço é lançado na conta da empresa, sem pagamento na hora.
- Hoje: vai como valor separado, pela forma do sistema; no desconto por item, nos itens do convênio, na proporção do
  valor das unidades (H10a).
- Fonte: 0048 H10 e "Desconto no item" (H10a); 0047 "Pendências"; 0059 "Pendências".

**C2. Nota do convênio: por refeição ou uma no mês? E o prazo?**
- Por que importa: muda quando e quantas notas saem.
- Hoje: a nota nasce no Pago de cada conta.
- Fonte: RC-07 sugestões, S9 ("Decidir com o contador").

**C3. Crédito que sobra no mês na fatura do convênio** (estornos maiores que o consumo).
- Pergunta: o crédito abate a próxima fatura ou vira devolução à empresa?
- Por que importa: hoje a fatura fica negativa e o crédito não passa para o mês seguinte.
- Hoje: "sem valor a receber"; nada passa sozinho.
- Fonte: 0047 "Pendências" (H8): "falta decidir com o responsável e o contador".

**C4. Guarda dos dados das pessoas do convênio depois do fim do acordo** (prazo legal).
- Por que importa: diz quando os dados podem ser apagados de vez.
- Hoje: ficam enquanto o acordo existir; nada é apagado.
- Fonte: 0047 H7 ("fica para o responsável decidir com o contador"). Ver também o arquivo do jurídico, item J6.5.

**C5. Conta do funcionário na nota** (compra lançada para pagar depois).
- Por que importa: o pagamento acontece depois da venda.
- Hoje: vai como valor separado, pela forma do sistema.
- Fonte: 0048 H10; RC-13 §3a ("como aparece na nota fiscal, confirmar com o contador"); 0038 "Fica para depois".

**C6. Desconto em folha de pagamento** e acerto de quem é desligado com saldo na conta.
- Por que importa: são regras trabalhistas; o sistema não decide sozinho.
- Hoje: não existe; o desligado com saldo aparece em destaque para o financeiro, e o acerto é feito fora do sistema.
- Fonte: RC-13 §3a; 0044 H8; 0038 "Fica para depois"; `cerebro/para-voce-fazer.md` ("Conta do funcionário: ... Alguém já
  desconta do salário (se sim, confirmar com o contador)?").

**C7. Sobra do desconto de funcionário da loja online sobre a taxa de entrega** (H10c).
- Pergunta: como aparece na nota a parte do desconto que passa do valor dos produtos (quase sempre zero)?
- Por que importa: o desconto de funcionário da loja online vale também sobre a entrega.
- Hoje: fica fora dos itens, num campo próprio (`descontoForaDosItensCentavos`).
- Fonte: 0048, seção "Desconto no item", H10c (PR 428).

## D. Delivery e motoboy (MG)

Leitura do regulamento de MG (RICMS/2023, Anexo V) feita pelo Claude, **a confirmar**: (a) NFC-e na entrega em
domicílio só se a loja vender só dentro de MG (art. 27, §5º); (b) a nota da entrega identifica o cliente (CPF) e o
endereço (art. 29, VIII, a, item 3); (c) a nota leva a forma de pagamento e o troco (art. 29, VIII, d); (d) depois de
autorizada, a nota não muda (art. 32), e o cancelamento só vale se a mercadoria não saiu, no prazo do Ajuste SINIEF 19/16
(art. 40). Fontes: página de andamento, pendência "Contador (guardado para o fim do sistema): nota no delivery e no pagar
na entrega (MG)"; `cerebro/para-voce-fazer.md` (item do contador, 25/12); `docs/referencias/fontes-oficiais.md`.

**D1. CPF e endereço do cliente em todo pedido de entrega.**
- Pergunta: confirma que precisa do CPF em todo pedido de entrega?
- Por que importa: hoje a loja online só pede CPF de quem entra no Clube.
- Hoje: nenhum CPF no pedido comum.
- Fonte: página, pendência E29 do contador, pergunta 1; `cerebro/para-voce-fazer.md` (25/12).

**D2. A loja vende só dentro de MG?** (condição da NFC-e na entrega, art. 27, §5º, leitura a confirmar)
- Por que importa: se não, a NFC-e pode não servir para a entrega.
- Hoje: entrega só para os bairros cadastrados.
- Fonte: página, pendência E29 do contador, item (a).

**D3. Quando emitir a nota no "pagar na entrega".**
- Pergunta: a NFC-e pode sair no Pago (quando o motoboy volta e presta contas ao caixa), ou precisa sair antes de o
  pedido sair da loja, com a forma de pagamento escolhida?
- Por que importa: a comida circula antes do Pago.
- Hoje: o código pede a nota no Pago do caixa, como no balcão (H72); o pagar na entrega nasce desligado.
- Fonte: 0073 "Pendências da parte 5", pergunta 1; 0073 H72; página, pendência E29, pergunta 2. Ver a contradição 1 no
  fim.

**D4. O cliente paga na porta com outra forma** (a nota saiu com "cartão" e ele paga em dinheiro).
- Pergunta: o que fazer? Cancelar e emitir de novo, ou outro caminho?
- Por que importa: pela leitura do art. 40, não daria para cancelar, porque a comida já saiu.
- Hoje: nada fiscal além da E20.
- Fonte: página, pendência E29, pergunta 2; `cerebro/00-estado-atual.md` (24/12, 22h42, "Fiscal do pagar na entrega").

**D5. MG aceita o evento de conciliação financeira (NT 2023.004)?**
- Por que importa: seria um jeito de corrigir a forma de pagamento sem cancelar a nota; o regulamento de MG não cita o
  evento.
- Hoje: não usado.
- Fonte: página, pendência E29, pergunta 3; `cerebro/para-voce-fazer.md` (25/12).

**D6. Taxa de entrega na nota** (no pedido pago online e no recebido na porta).
- Por que importa: entra no total da conta.
- Hoje: a nota leva a taxa de entrega como campo próprio; como ela aparece (frete) é do contador e do emissor.
- Fonte: 0057 "A conta do pedido online bate com o pago"; 0073 "Pendências da parte 5", pergunta 5; página, pendência
  E29, pergunta 4.

**D7. Pix na maquininha: vai na nota como Pix ou como cartão?**
- Por que importa: a forma de pagamento é campo da nota.
- Hoje: o caixa marca a forma que o motoboy recebeu.
- Fonte: 0073 "Pendências da parte 5", pergunta 3; página, pendência E29, pergunta 5.

**D8. Cartão na maquininha avulsa do motoboy (sem ligação com o sistema).**
- Pergunta: além da bandeira e do número do comprovante, o que a nota pede (o tipo "não integrado", o CNPJ da
  credenciadora)?
- Por que importa: o caixa digita esses dados na prestação de contas.
- Hoje: o caixa digita a bandeira e o número do comprovante.
- Fonte: 0073 "Pendências da parte 5", pergunta 2.

**D9. Troco na nota.**
- Pergunta: o cliente deu mais e o motoboy devolveu o troco; a nota precisa do troco?
- Por que importa: pela leitura do art. 29, VIII, d, a nota leva o troco.
- Hoje: o caixa registra só o valor do pedido.
- Fonte: 0073 "Pendências da parte 5", pergunta 4; página, pendência E29, item (c).

## E. Taxa de serviço

**E1. Como a taxa de serviço aparece na nota, se um dia for ligada.**
- Por que importa: a taxa não é desconto e fica à parte.
- Hoje: a casa não cobra (resposta de 25/11/2026); o sistema deixa ligar numa configuração; vai como valor separado.
- Fonte: 0048 H10; PR 428 "Pendências"; `docs/04-pendencias.md`, nº 42.

## F. Clube e pontos

Nada em aberto além do que já está em B (as perguntas do Clube foram respondidas: R1 a R3).

## G. Totem

**G1. Como entregar a nota ao cliente no totem**: QR na tela, impressa, ou por WhatsApp ou e-mail?
- Por que importa: o totem mostra o comprovante sempre.
- Hoje: hipótese H26 (aprovada): número do pedido na tela, nota por QR na tela (WhatsApp ou e-mail como opção) e
  impressão para quem quiser; "a forma da nota depende do contador".
- Fonte: 0066 H26; `cerebro/para-voce-fazer.md` ("Totens: perguntar ao contador como a nota deve ser entregue");
  `cerebro/frentes/totens.md` seção 8; `cerebro/frentes/totens-passagem.md` (contador).

**G2. CPF na nota no totem.**
- Por que importa: o totem funciona sem app e sem CPF (H4).
- Hoje: se o contador pedir, o CPF é digitado só para aquela nota, sem cadastro.
- Fonte: 0066 "Análises de 16/12"; `cerebro/para-voce-fazer.md` (mesmo item de G1). Ver também A7.

## H. Sobremesa servida depois

**H1. A nota pode sair no pagamento já com a sobremesa que será entregue depois?**
- Por que importa: no totem a sobremesa é paga junto, mas vai para a cozinha mais tarde (até 45 minutos).
- Hoje: hipótese H23 (aprovada, "confirmar com o contador"): a nota sai no pagamento, com a sobremesa.
- Fonte: 0066 H23; `cerebro/para-voce-fazer.md` ("Totens (sobremesa depois, H23)"); `cerebro/frentes/totens.md`.

## I. Cancelamento e contingência

**I1. Prazo para cancelar uma nota** (em minutos).
- Por que importa: sem prazo configurado o sistema não cancela.
- Hoje: prazo configurável, vazio.
- Fonte: 0048 H6 e "O que falta" (contador).

**I2. Número de nota rejeitada ou que ficou sem nota: reusar ou inutilizar?**
- Por que importa: número pulado precisa de tratamento fiscal.
- Hoje: o reenvio usa a mesma referência e o mesmo número (H4); o número que ficou sem nota vai para a lista "a
  inutilizar", que fica com o contador (H11, mantida pelo responsável em 18/12).
- Fonte: 0048 H4, H11, seção 5 e "O que falta".

**I3. Conta estornada depois de a nota ser autorizada.**
- Por que importa: o dinheiro voltou, mas a nota existe.
- Hoje: a nota autorizada não é cancelada sozinha; o sistema avisa a gerência, que cancela (H3, mantida em 18/12).
- Fonte: 0048 H3 e "O que falta"; 0058 (devolução online segue a regra da conta reaberta).

**I4. Reabrir uma conta já fechada (Pago e Entregue) que tem nota emitida.**
- Por que importa: reabrir pede cancelar ou corrigir a nota.
- Hoje: conta fechada não se reabre; conta paga e não entregue se corrige com o estorno.
- Fonte: 0039 "Fica para depois (E18)".

**I5. Contingência: o que a loja pode usar quando a internet cai.**
- Por que importa: a venda não pode parar.
- Hoje: o estado "em contingência" existe, mas nenhuma regra de contingência está ligada.
- Fonte: 0048 "O que falta" (contador); RC-06; página, "Mensagem da nota fiscal" (contador, item 4).

## J. Certificado A1 e CSC

**J1. A empresa já pode emitir NFC-e? Qual o CSC (o de teste e o oficial)?**
- Por que importa: sem habilitação e CSC não há NFC-e.
- Hoje: nada recebido; o banco recusa ambiente que não seja homologação.
- Fonte: página, "Mensagem da nota fiscal" (contador, item 3); 0048 "O que falta"; `cerebro/para-voce-fazer.md` item E20.

**J2. Certificado digital A1 da empresa** (pedido ao dono, com o contador).
- Por que importa: assina as notas.
- Hoje: nada recebido. Vai só para o cofre do servidor, por um caminho seguro; **nunca** por e-mail, WhatsApp ou chat.
- Fonte: 0048 "O que falta" (dono); página, "Mensagem da nota fiscal" (dono, item 4).

**J3. Programa que emite a nota hoje, série e número da última nota** (pedido ao dono).
- Por que importa: o sistema novo continua a numeração sem repetir.
- Hoje: nada recebido.
- Fonte: página, "Mensagem da nota fiscal" (dono, item 2); 0048 "O que falta".

## K. Formato do XML e relatórios

**K1. O que a contabilidade precisa receber todo mês, em que formato, para qual sistema e com que frequência.**
- Por que importa: define o pacote mensal para o escritório.
- Hoje: hipótese "PDF com planilhas e XML, mensal" (RC-15, pacote para a contabilidade); a área do contador (acesso de
  leitura) é evolução do RC-06.
- Fonte: `docs/04-pendencias.md`, nº 43; RC-15; RC-06 "Evolução", item 2; página, "Mensagem da nota fiscal" (contador,
  item 5); `cerebro/para-voce-fazer.md` ("Pedir à contabilidade a lista do que ela precisa receber todo mês").

**K2. Compras: o que vale para a contabilidade a nota com CNPJ (com XML) e o cupom comum (sem XML).**
- Por que importa: a lista de compras lê os dois, mas o valor contábil de cada um é do contador.
- Hoje: os dois valem igual só para estoque, lista e preços.
- Fonte: `cerebro/frentes/lista-de-compras.md` ("O que cada um vale para a contabilidade é pergunta para o contador").

**K3. Por quanto tempo guardar os pedidos** (tempo de guarda).
- Por que importa: diz o que pode ser apagado e quando.
- Hoje: nada é apagado (RC-17).
- Fonte: RC-17 "Privacidade e guarda" ("definido com o contador e o cliente"). Ver também o jurídico, item J6.5.

## L. Sorveteria (60 Sabores)

**L1. A sorveteria tem CNPJ próprio ou é o mesmo da casa?**
- Por que importa: muda o fiscal e a soma do financeiro.
- Hoje: hipótese "CNPJ e caixa separados"; o sorvete fica no sistema da franquia.
- Dado novo (29/12/2026, responsável): a razão social da casa é "CAFETERIA GRILL HAMBURGUERIA E SORVETERIA STATION LTDA"
  (CNPJ 66.776.259/0001-37) e cita "SORVETERIA". A sorveteria 60 Sabores (franquia, RC-11) está no mesmo CNPJ ou tem CNPJ
  próprio?
- Fonte: `docs/04-pendencias.md`, nº 33; RC-11; página, "Mensagem da nota fiscal" (dono, item 3); 0048 "O que falta"
  (dono).

**L2. Totem na sorveteria: quem emite a nota do sorvete?**
- Por que importa: hoje este sistema não vende nem emite nota do sorvete.
- Hoje: adiado; depende da franqueadora e do contador.
- Fonte: 0066 "Análises de 16/12" (ideia nº 22); `cerebro/ideias-do-cliente.md`, ideia 22.

## M. Outros

**M1. Impostos para a calculadora de preço de venda.**
- Por que importa: a calculadora usa "impostos informados pelo contador".
- Hoje: não informados.
- Fonte: RC-16 (tabela, "Preço de venda").

**M2. Textos que a fonte manda ao "jurídico ou contador"**: o modelo de autorização de uso de imagem dos funcionários e
o texto de privacidade do Clube. Estão no arquivo do jurídico (itens J6.3 e J1), para não repetir.
- Fonte: 0055; RC-21 "Pendências"; `cerebro/para-voce-fazer.md`.

## Lista para marcar (o responsável marca conforme o contador responde)

- [ ] A1 Regime tributário
- [ ] A2 Documento de cada venda (NFC-e, NF-e)
- [ ] A3 NCM, CFOP, CST/CSOSN e origem de cada produto
- [ ] A4 Emissor de notas (provedor)
- [ ] A5 Quem numera, série e último número
- [ ] A6 Combo e adicionais
- [ ] A7 CPF na nota
- [ ] B1 Cortesia no item
- [ ] B2 Desconto da conta inteira repartido
- [ ] B3 Campo do XML do desconto do item
- [ ] B4 Conta de valor zero sem nota
- [ ] C1 Convênio na nota
- [ ] C2 Nota do convênio por refeição ou mensal
- [ ] C3 Crédito que sobra na fatura do convênio
- [ ] C4 Guarda dos dados do convênio
- [ ] C5 Conta do funcionário na nota
- [ ] C6 Desconto em folha e desligado com saldo
- [ ] C7 Sobra do desconto de funcionário sobre a entrega
- [ ] D1 CPF e endereço em todo pedido de entrega
- [ ] D2 A loja vende só dentro de MG
- [ ] D3 Quando emitir no pagar na entrega
- [ ] D4 Cliente paga diferente na porta
- [ ] D5 Evento de conciliação financeira em MG
- [ ] D6 Taxa de entrega na nota
- [ ] D7 Pix na maquininha
- [ ] D8 Cartão na maquininha avulsa
- [ ] D9 Troco na nota
- [ ] E1 Taxa de serviço, se ligada
- [ ] G1 Nota no totem (QR, impressa)
- [ ] G2 CPF na nota no totem
- [ ] H1 Nota com a sobremesa servida depois
- [ ] I1 Prazo de cancelamento
- [ ] I2 Número rejeitado ou sem nota
- [ ] I3 Estorno depois da nota
- [ ] I4 Reabrir conta com nota
- [ ] I5 Contingência
- [ ] J1 Habilitação NFC-e e CSC
- [ ] J2 Certificado A1 (do dono)
- [ ] J3 Emissor de hoje, série e última nota (do dono)
- [ ] K1 Pacote mensal para a contabilidade
- [ ] K2 Nota com CNPJ e cupom comum nas compras
- [ ] K3 Tempo de guarda dos pedidos
- [ ] L1 CNPJ da sorveteria
- [ ] L2 Nota do sorvete no totem
- [ ] M1 Impostos para a calculadora de preço

## Pontos que não batem entre as fontes (para o responsável ver; nada foi decidido)
1. **Momento da nota no pagar na entrega.** `cerebro/00-estado-atual.md` (24/12, 22h42) diz que a proposta "emitir
   NFC-e na saída; forma escolhida; ... Pix como Pix" foi **aprovada pelo responsável** e só falta o contador. A decisão
   0073 (H72 e "Pendências da parte 5") e o código pedem a nota **no Pago, na volta do motoboy**, e perguntam ao contador
   se pode ser assim. Fica para a resposta de D3, D4 e D7.
2. **Perguntas do Clube já respondidas ainda aparecem abertas** em `cerebro/para-voce-fazer.md` (itens de 19/12 e 22/12)
   e nas "Pendências" da 0072 na `main` (o PR 428, que corrige a 0072, ainda está aberto).
3. **Envio eletrônico da nota em MG:** a 0066 (H26) diz "MG permite envio eletrônico por opção do cliente", mas a mesma
   frase e a lista do responsável deixam a forma da nota para o contador (G1). Não foi conferido aqui.
