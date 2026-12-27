# 27/12/2026: falha solta no teste da fila da TV (hora com os dígitos do valor)

- CI do PR 643 (job 160977790219, "Testes (parte 2 de 3)"): `painel-fila.teste.ts` > "a resposta: só senha, hora do pronto, modo e
  origem..." caiu com `not to contain '790'`. Causa: o teste procurava os valores (R$ 7,90 = "790", R$ 25,90 = "2590") como texto
  solto no JSON inteiro, e as horas da resposta (`lidoEm`, `prontoEm`, ISO com milissegundos) às vezes terminam em ".790Z".
  Chance por execução: cerca de (1 + prontos com hora) em 1.000 (milissegundos 790 em alguma das horas); "2590" não cabe numa hora
  ISO, só numa senha a partir da 2.590ª do dia (o banco do teste é só dele).
- Correção (só no teste): `dadoInternoNaFila` confere as horas pela forma (ISO estrita) e as senhas contra as dadas pela casa
  (`pedido_senha`), tira as duas da busca e procura os proibidos em todo o resto (inclusive campo a mais). Casos fixos: hora e senha
  com "790" (a busca antiga acusava; a nova não) e seis sabotagens (valor em campo a mais, no fim da hora, no lugar da hora, no lugar
  da senha, produto na origem, nome num campo a mais), todas acusadas.
- Prova: com a hora da resposta forçada a ".790", o teste antigo ficou vermelho e o novo verde; com o valor posto na resposta, o novo
  ficou vermelho.
- Procurado o mesmo padrão nos outros testes de resposta pública (acompanhe, acompanhar, painel, totem): os demais procuram textos
  ou números de 8 dígitos ou mais, ou a resposta não tem hora; nada mais com esse risco.
