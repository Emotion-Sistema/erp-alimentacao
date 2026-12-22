# Perguntas para as adquirentes: maquininha integrada ao totem da E-MOTION

Preparado em 22/12/2026 a partir da pesquisa `reports/Totem de alto padrão no Brasil.md` e da decisão 0066.

## Como usar
1. Mande a parte **"O que a E-MOTION precisa"** e as perguntas ao comercial de cada adquirente (sugestão: Mercado Pago e
   Cielo, que têm documentação pública de totem; Stone, Rede e Getnet, se quiser comparar).
2. Peça as respostas **por escrito**, com o **link da documentação técnica** de cada ponto. Resposta só falada não vale
   para decidir.
3. Peça que o comercial encaminhe o bloco **"Para a equipe técnica"** a quem cuida de integração.
4. Me mande as respostas: eu confiro a documentação de cada uma e preencho a tabela de comparação do fim.

As perguntas marcadas com ★ são **eliminatórias**: se a resposta for "não", a adquirente não serve para o totem.

---

## O que a E-MOTION precisa (texto para mandar)

> Somos a E-MOTION (cafeteria, almoço e hamburgueria, em Juiz de Fora, MG). Temos sistema próprio de pedidos e vamos
> colocar **totens de autoatendimento**, de pé, em que o próprio cliente monta o pedido e paga sozinho, sem atendente.
> Queremos uma maquininha (ou pinpad) ao lado do totem, **comandada pelo nosso sistema**: o sistema manda o valor, o
> cliente paga no aparelho e o resultado volta para o sistema sozinho. O pedido só vai para a cozinha depois da
> confirmação de vocês. Precisamos aceitar **crédito, débito (chip e aproximação) e vale-refeição/alimentação**, ter
> **cancelamento e devolução pelo sistema** e um **extrato diário** para conferência. Queremos a proposta técnica e
> comercial para isso, começando com 1 a 2 totens.

---

## 1. O essencial (eliminatórias)
1. ★ Vocês têm solução oficial para **totem de autoatendimento sem atendente**, integrada a um **sistema próprio** do
   lojista (não ao sistema de vocês)? Qual o nome do produto e o link da documentação?
2. ★ O nosso sistema consegue **mandar o valor** para o aparelho e **receber o resultado** (aprovado ou recusado) sem
   ninguém digitar nada no aparelho?
3. ★ Aceita **chip e aproximação** (cartão, celular e relógio), **crédito e débito**, no mesmo aparelho?
4. ★ Aceita **vale-refeição e vale-alimentação** no mesmo aparelho e pelo mesmo comando do sistema? Quais bandeiras de
   vale (por exemplo Alelo, Pluxee, Ticket, VR, Ben, Caju, Flash)? Precisa de contrato separado com cada uma?
5. ★ O resultado do pagamento chega ao nosso sistema por um **aviso autenticado de vocês** (servidor para servidor)?
   Como provamos que o aviso veio mesmo de vocês (assinatura, chave, certificado)?
6. ★ Dá para **consultar a situação** de um pagamento pelo nosso sistema a qualquer momento (para quando o aviso não
   chegar)?

## 2. Para a equipe técnica (integração)
7. O modelo é **comandado pela nuvem** (nosso servidor fala com o servidor de vocês, que fala com o aparelho), por
   **TEF com pinpad** ligado ao totem, ou **aplicativo no aparelho** (SmartPOS)? Se houver mais de um, qual recomendam
   para totem sem atendente e por quê?
8. Existe um **modo de autoatendimento** no aparelho (sem menu de operador, bloqueado para o cliente não sair da tela de
   pagamento)? Como se ativa?
9. Cada cobrança aceita uma **referência nossa única** (o número do pedido) e recusa a mesma referência duas vezes? Se
   nosso sistema mandar o mesmo pedido de novo (queda de rede), cobra duas vezes?
10. Quais são os **estados** de um pagamento (criado, no aparelho, aprovado, recusado, cancelado, expirado...)? Existe
    prazo para o cliente pagar depois que o valor aparece no aparelho?
11. Dá para **cancelar pelo sistema** uma cobrança que está no aparelho e o cliente desistiu?
12. Se cair a internet **no meio** de um pagamento, o que acontece? Como descobrimos depois se foi aprovado?
13. O aparelho funciona **sem internet** (modo contingência)? Para totem, preferimos que **não** aprove sem internet:
    dá para desligar isso?
14. Existe **ambiente de teste** (sandbox) com cartões de teste e avisos de teste? Precisa de homologação com vocês
    antes de ir para produção? Quanto tempo leva?
15. Quais **aparelhos** servem para totem (modelos exatos)? Algum tem suporte ou caixa para fixar no totem? Funciona
    ligado na tomada o dia todo?
16. O comprovante do cartão: o aparelho **imprime**, ou podemos mostrar na tela do totem / mandar por QR? O que vocês
    exigem de comprovante?
17. Dá para saber pelo sistema se o aparelho está **ligado, conectado e com papel**? (queremos avisar a equipe quando
    o totem parar)
18. Há limite de pedidos por minuto, de valor ou de chamadas ao sistema de vocês?

## 3. Devoluções e problemas
19. Dá para **devolver (estornar) pelo sistema**, sem ir ao aparelho? Valor **inteiro** e **parcial**? Débito, crédito e
    vale também?
20. Quanto tempo o dinheiro leva para voltar ao cliente em cada caso (crédito, débito, vale)?
21. A devolução também chega por **aviso** e pode ser **consultada**?
22. Como funciona contestação (chargeback) em venda **sem atendente**? Muda alguma regra ou responsabilidade?
23. Se o cliente for cobrado duas vezes por falha de vocês, quem devolve e em quanto tempo?

## 4. Pix
24. O aparelho também cobra **Pix** (QR na tela do aparelho ou por aproximação)? O resultado volta pelo mesmo aviso?
25. Podemos usar o nosso próprio Pix (QR grande na tela do totem, pelo nosso banco) e a maquininha só para cartão e vale?
    Há alguma obrigação de passar o Pix por vocês?

## 5. Conferência e dinheiro na conta
26. Existe **extrato por API ou arquivo diário** com cada venda, devolução, taxa e data de repasse, com a **nossa
    referência** (número do pedido) em cada linha?
27. Em quantos dias cai o dinheiro de cada forma (débito, crédito à vista, vale)? Há antecipação automática?
28. O repasse do vale-refeição é feito por vocês ou por cada empresa de vale?

## 6. Segurança e dados
29. O dado do cartão fica **só no aparelho de vocês** (nosso sistema e o totem nunca veem número de cartão)? Isso nos
    deixa fora de obrigações de certificação de cartão (PCI)? O que precisamos assinar ou cumprir?
30. O aparelho tem **câmera ou leitura de rosto**? Se tiver, dá para desligar? (não vamos usar biometria)
31. Que dados do cliente vocês nos mandam (nome, CPF, final do cartão)? Onde ficam guardados?

## 7. Acessibilidade
32. O aparelho tem recursos de acessibilidade (áudio, fone, teclas com relevo, ponto no 5, alto contraste)?
33. A altura e a posição do aparelho podem ser ajustadas para cadeirante?

## 8. Condições (a negociação é sua; aqui só o que precisamos saber para comparar)
34. Taxa de cada forma: débito, crédito à vista, vale-refeição, vale-alimentação e Pix. Muda por bandeira?
35. Aparelho: aluguel ou compra? Valor, prazo de troca em defeito e aparelho reserva.
36. Há mensalidade, taxa de integração ou de homologação para o totem?
37. Existe fidelidade, multa de saída ou exclusividade (por exemplo, obrigar a usar só vocês no caixa também)?
38. Suporte técnico: horário (inclui almoço e noite, fim de semana?), canal e prazo de atendimento.
39. Podemos fazer um **piloto** de 30 dias com 1 totem antes de assinar?

---

## Tabela para comparar as respostas

| Pergunta | Mercado Pago | Cielo | Stone | Rede | Getnet |
|---|---|---|---|---|---|
| 1 ★ Solução oficial de totem com sistema próprio | | | | | |
| 2 ★ Sistema manda o valor e recebe o resultado | | | | | |
| 3 ★ Chip e aproximação, crédito e débito | | | | | |
| 4 ★ Vale-refeição e alimentação (quais) | | | | | |
| 5 ★ Aviso autenticado | | | | | |
| 6 ★ Consulta de situação | | | | | |
| 9 Referência única, sem cobrança dupla | | | | | |
| 13 Dá para impedir aprovação sem internet | | | | | |
| 14 Ambiente de teste e prazo de homologação | | | | | |
| 19 Devolução pelo sistema (inteira/parcial) | | | | | |
| 26 Extrato diário com nossa referência | | | | | |
| 29 Cartão só no aparelho (fora do PCI) | | | | | |
| 34 Taxas (débito / crédito / vale / Pix) | | | | | |
| 35 Aparelho: aluguel ou compra, valor | | | | | |
| 37 Fidelidade ou multa | | | | | |
| 39 Piloto de 30 dias | | | | | |

**O que já sabemos pela pesquisa (22/12/2026, a confirmar com cada uma):**
- **Mercado Pago Point:** documentação pública de integração pela nuvem ("API de Orders"): o sistema cria a cobrança,
  o aparelho recebe, o resultado volta por aviso; cita crédito, débito, vale-refeição, vale-alimentação e Pix nos
  aparelhos Point Smart 1 e 2 e Point Pro 2 e 3. O "modo autoatendimento" apareceu só num resumo de busca, não na
  documentação lida.
- **Cielo Conecta:** documentação pública com o caso "autoatendimento (totem)"; pede pinpad homologado (ABECS 2.12 ou
  superior) e terminal homologado pela Cielo. O portal antigo não é atualizado desde 24/06/2026.
- **Stone, Rede, Getnet:** sem documentação pública de totem encontrada; só por parceria.
- **Taxas e aluguel:** não pesquisados.
