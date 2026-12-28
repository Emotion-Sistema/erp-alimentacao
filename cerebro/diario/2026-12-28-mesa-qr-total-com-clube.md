# 2026-12-28: o "Mesa:" do QR com o Clube (a conta do caixa)

- Assunto da sessão: defeito achado pelo revisor no PR 678 (já existia antes dele): na página da mesa pelo QR, a linha
  "Mesa: R$ …" não descontava o Clube (prato de R$ 45,50 com 10%: a página dizia R$ 45,50, o caixa cobrava R$ 40,95).
- Branch / PR: `fix/mesa-qr-total-com-clube`. Sem migração, sem permissão nova, sem hipótese nova.

## Causa
`verMesaPublica` mandava como "Mesa" o `contas.total` da `montarComanda`: a soma dos preços cheios de todos os itens (os
enviados e os ainda não enviados) mais o serviço. É uma conta paralela, que não sabe do Clube, dos prêmios, do desconto do
caixa nem da divisão. O caixa cobra pelo `calcularConta`.

## O que foi feito
- O "Mesa" agora é o `totalCentavos` do `calcularConta` (a mesma função do caixa). Como no caixa, só o que já foi para a
  cozinha entra; com itens ainda na rodada aberta a página diz "na conta só o que já foi para a cozinha".
- `retratoDaComanda`: a comanda, a conta do caixa, os prêmios e o "para outra pessoa" lidos numa foto só do banco
  (REPEATABLE READ). O servidor da loja guarda o retrato (era só a comanda) por até 2 s. O desconto do Clube por item e os
  prêmios da página saem dele (a mesma fonte do caixa), e o caso especial da conta dividida do PR 678 deixou de ser preciso.
- A versão da comanda (rodadas enviadas e itens que valem; uma consulta pelos índices): a leitura confere a cada vez e, se o
  atendente enviou, lançou ou tirou um item, lê um retrato novo na hora. Isso resolve os dois pontos pedidos:
  - o prêmio tirado pelo atendente: antes o prêmio era lido na hora e a comanda era a guardada, e o item podia aparecer com
    preço cheio no "Seu total" por até 2 s; agora some na leitura seguinte, e nunca aparece com preço cheio;
  - a linha "Desconto do Clube previsto" que sumia por até 2 s depois do envio: a leitura seguinte ao envio já traz o item
    na cozinha com o desconto, coerente com a prévia (que é lida na hora).
- Testes contra PostgreSQL real (`clube-mesa.teste.ts`, bloco "o Mesa do celular é a conta do caixa"): sem Clube e com
  serviço; com Clube (R$ 40,95), também com o retrato guardado e a prévia depois do envio; conta dividida; prêmio, também
  tirado pelo atendente com o retrato guardado. Sabotagens vermelhas e desfeitas: o "Mesa" pela soma da comanda (o defeito,
  4 testes vermelhos); a leitura sem conferir a versão (4 vermelhos, inclusive o B1 e o L4 do PR 678).
- O teste L4 do PR 678 ("celular tirado") esperava ver, no outro celular, o item do tirado: era o retrato velho. O atendente
  tira o celular e os itens dele da rodada aberta, e agora a leitura já mostra isso.

## O que ficou pendente / riscos aceitos
- O que não muda a versão (a etapa na cozinha, um cancelamento depois do envio, o desconto do caixa, o pagamento) aparece em
  até 2 s a mais, sempre de um retrato só (nunca mistura dois momentos).
- "Seu total" sem divisão continua sem a parte do serviço (é a soma dos itens do celular); com serviço, o "Mesa" tem o
  serviço e diz "(com N% de serviço)". Não mudou aqui; anotar se o responsável quiser a parte de cada um com o serviço.

## 👉 Ficou para o responsável
Nada.

## Skills usadas / skill que valeria criar
`pagina-publica`, `checklist-pr`.
