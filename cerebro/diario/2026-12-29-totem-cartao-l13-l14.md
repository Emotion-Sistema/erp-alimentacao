# 29/12/2026: totem, cartão, L13 e L14 (antes de ligar o cartão real)

Branch `fix/totem-cartao-l13-l14`, sem migração, sem hipótese nova (só ajustes da H305 e da L12 na 0066).

- **L13:** na janela de 60 s da H305 (o "Pagar com cartão" sem resposta, ex.: 504 do proxy), o Pix e o Recomeçar dizem "Estamos
  conferindo o pagamento no cartão. Espere N s e tente de novo, ou chame o atendente." (L3 da revisão: sem prometer 1 minuto) Fora da janela, o texto é o
  de antes. Erro novo `ConferindoOCartao` em `apps/totem/fonte/servidor.ts` (continua `sem_resposta`, status 0); o Recomeçar
  (`app/partes/pix.ts`) usa a frase dele.
- **L14:** a marca de "sem confirmação" é por pedido: `vezDoPedido` (o `novoPedido` aumenta), o número guardado em cada "Pagar" e
  o dono de cada cobrança (`donos`; a tela assume a que a retomada mostrou). Saiu o contador `naRetomada`.
- Testes: unidade (L13; L14 com a retomada de A segurada no cancelar enquanto B paga; Pagar que acaba depois de zerar o pedido) e
  tela (L13). Sabotagens: o código da `main` com os testes novos (3 vermelhos, o de B na linha da marca), a marca sem conferir o
  número (vermelho), a porta sem conferir o número (L12 e L14 vermelhos), a janela com o texto antigo (tela vermelha).

## Revisão do PR 696 (reprovado; corrigido no mesmo PR)
- **B1:** o Recomeçar, a porta do Pagar e a revisão marcam sempre o cartão sem confirmação que descobrem (o perdido pela chave, ou o
  guardado no aparelho), seja de quem for: depois de a página reabrir ou de a internet cair e voltar, pode ser a mesma pessoa. Só a
  retomada no descanso segue a regra do dono (L12). A tela também respeita o `semConfirmacao` que o Recomeçar devolve.
- **B2:** o teste "a senha de antes chega com a conta" pausa o relógio 200 ms à frente (com nova tentativa), como o painel-servidor.
- **L1 e L2:** o `assumir` implícito saiu; a tela chama `assumida(id)` ao mostrar a cobrança da retomada, e ela troca de dono.
- **L3:** a frase da espera diz "Espere N s".
- Testes novos: unidade (B1 nos 4 casos, guardada no aparelho, L1/L2 nos 2 casos, a não mostrada, retomada segurada no `ultima`
  enquanto B paga) e tela (B1: reinício e queda de rede, pelo Recomeçar e pelo Pix). Sabotagens vermelhas e desfeitas.

## 2ª revisão do PR 696 (corrigido no mesmo PR)
- **B1 (resto):** o cancelar do "Pagar com cartão" que respondeu depois de o pedido zerar (internet caiu e voltou) marca se há
  pedido em montagem; no descanso vazio não marca e guarda a chave para a retomada (`cancelarCartao(id, { descarte: { alguemAli } })`).
- **L4:** a tela lê a marca da fonte no fim de cada Pagar.
- Testes: unidade (os dois casos do descarte) e tela (B1 nos dois casos; L4 com o Pix vencido). Sabotagens vermelhas e desfeitas.
- Com a máquina sobrecarregada (carga 35 a 52), o navegador caiu ("Target crashed") 2 vezes no teste L4; repetido, passou. O
  build do totem levou 4,5 min (o `webServer` espera 5 min): rodei a suíte de tela com o servidor já montado (`REUSAR_SERVIDOR=1`).
- PostgreSQL próprio na porta 5547 (UTF-8, `erp` superusuário), em `/var/lib/postgresql/l13-totem`.

## 3ª revisão do PR 696 (corrigido no mesmo PR)
- **B1:** o Recomeçar (`resolverSemResposta`) resolve também o cartão guardado no aparelho (na maquininha: cancela; sem
  confirmação: marca; pago: o fim). A retomada com pedido em montagem (`soNaTela`) marca o cartão guardado sem confirmação; só a do
  descanso segue a exceção do L12.
- **L1:** a frase "O total mudou..." lê a marca da fonte. **L2:** a resposta tardia do Pagar que já diz "sem confirmação" segue a
  regra do descarte (`pagarComCartao(..., { alguemAli })`).
- Testes: unidade (Recomeçar direto com o guardado sem confirmação e na maquininha em 3 respostas; retomada com `soNaTela` e
  depois Recomeçar ou Pagar; retomada do descanso; L2 nos 2 casos) e tela (Recomeçar direto; retomada de 5 s e Recomeçar;
  retomada, Pix e Recomeçar). Sabotagens vermelhas e desfeitas por cópia de segurança.

- Merge da `main` (PRs 713 e 731) sem conflito. Os testes de tela "a senha de antes chega com a conta", "... com o próximo cliente
  montando o pedido" (`servidor-reiniciou.spec.ts:126`, da `main`) e os do cartão guardado agora param o relógio ANTES do pagamento
  (`pararORelogio`). Causa: com o relógio correndo sozinho, a consulta de 2 s gastava a falha da volta antes do reinício. Provado
  com uma espera real de 3 s antes do reinício: a versão antiga falha e a nova passa.

## 4ª revisão do PR 696 (corrigido no mesmo PR)
- **B1:** o fim que o Recomeçar acha traz `deAntes` (pela chave e pelo número do pedido, ou pelo dono da guardada). De antes: a
  janela "Senha do pedido anterior" com o modo dela, e o pedido de agora continua; nunca a senha com a revisão e o modo de agora.
- **L1:** teste de tela próprio da frase "O total mudou" (a retomada marca na fonte sem avisar a tela; a tentativa sozinha do Pagar
  acha o total mudado). Os relógios da tela foram alinhados em passos de meio segundo, esperando a rede a cada passo.
- Testes: unidade (guardado pago e devolvido, Pagar perdido de antes da página, do pedido zerado e desta tela; guardado deste
  pedido) e tela (guardado pago e devolvido; L1). Sabotagens vermelhas e desfeitas por cópia de segurança.

## 5ª revisão do PR 696 (corrigido no mesmo PR; decisão do coordenador)
- **B1:** o fim só é "desta tela" se a cobrança for do pedido como ele está agora. `resolverSemResposta({ pedido, totalCentavos,
  comConta })` compara com a tentativa (o mesmo pedido, número, total, conta e entrada), no "Pagar" perdido e no cartão guardado. O
  pedido aumentado ou trocado depois do "Pagar" perdido vira "senha de antes" por cima; o antigo só avisa nos dois caminhos.
- Testes: unidade (aumentou, trocou o item com o mesmo total, total mudou, nada mudou; no "Pagar" perdido e no cartão guardado; sem
  total; com a conta) e tela (aumentou, trocou, nada mudou, antigo pelo Recomeçar). Sabotagem "só pelo número": 8 vermelhos na
  unidade e 2 na tela; desfeita por cópia de segurança.


## Depois do 696 (PR só de testes, branch fix/totem-testes-entrada-e-antigo)
- `apps/totem/testes/fonte-servidor-recomecar.teste.ts` (fetch de mentira, sem banco). L1: a conferência da "entrada" da conta no
  fim do "Pagar" perdido (A paga com a conta e a resposta se perde; A sai, B liga a conta com o mesmo carrinho e total: fim de antes).
  L2: o pago há mais de 30 min pelo Recomeçar só avisa (31 min: antigo; 29 min: a senha deste pedido). Sabotagens (tirar a
  entrada; tirar o antigo) ficaram vermelhas e foram desfeitas. Na tela, a troca de conta já faz outro pedido (os prêmios zeram),
  por isso o L1 é de unidade.
