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

## Revisão do PR 683 (aprovado, com ajustes antes de juntar)
1. **Foto só:** o retrato é REPEATABLE READ e READ ONLY (como o painel do caixa). Teste novo: um envio forçado entre a
   leitura da comanda e a da conta (`entreAsLeituras`, só nos testes) não entra na conta; o retrato sai inteiro do momento
   anterior. Sem a transação, vermelho.
2. **Versão:** além das rodadas enviadas e da contagem, entram a soma das quantidades e o maior id dos itens que valem, o
   último cancelamento, o último desconto do caixa, a última divisão e a taxa de serviço. Teste com o retrato guardado para
   desconto do caixa, cancelamento depois do envio, tirar um e lançar outro e mudar a quantidade; uma sabotagem por parte
   (cada uma vermelha no próprio passo).
3. **Seu total (defeito antigo):** sem divisão, ignorava o desconto do caixa (Ana R$ 91,00 + Bia R$ 10,00 = R$ 101,00 numa
   conta de R$ 88,88; o da Ana subia porque o desconto do caixa substitui o do Clube). Agora é sempre a parte do celular na
   conta do caixa (a de quem pediu cada item, ou a da divisão), sem o serviço, com ou sem divisão, mais a estimativa do que ele
   marcou e ainda não foi. A página diz "(sem o serviço)" quando há serviço. Antes, com divisão, o serviço entrava; sem, não.
4. **Rótulo:** "Mesa:" virou "Conta da mesa até agora:" (antes do 1º envio, o R$ 0,00 não confunde).

## O que ficou pendente / riscos aceitos
- O que não muda a versão (a etapa na cozinha, a entrega, o pagamento) aparece em até 2 s a mais, sempre de um retrato só.
- A parte do celular é a do pagador com o nome dele, como o caixa cobra: dois celulares com o mesmo nome, ou item lançado pelo
  atendente com esse nome, ficam juntos, como na conta do caixa.

## 👉 Ficou para o responsável
Nada.

## Skills usadas / skill que valeria criar
`pagina-publica`, `checklist-pr`.
