# 2026-12-31: o worker sem identidade, sessão e permissão, e só com as funções dele (Segurança S11a)

- Assunto: achado grave da revisão do PR 790. Como `erp_worker`, o revisor criou uma sessão de sócio para o gerente geral
  (token próprio, segundo fator já conferido) e a gestão aceitou. Pedido do coordenador: tirar do worker a escrita em
  identidade, sessão e permissão e inverter a regra das funções; o resto (dinheiro) pode ir para a S11b.
- Branch: `fix/seg-s11-worker-sem-identidade`. Sem migração (regras de permissão em `papeis-regras.ts`, reaplicadas a cada
  implantação); a 0235 ficou livre.

## O que foi feito
- 32 tabelas de identidade, sessão e permissão sem escrita do worker, fora 3 escritas exatas (limpeza dos códigos, fim do
  código de funcionário, o "enviado" do celular da mesa).
- Funções: das SECURITY DEFINER fora de gatilho, o worker executa só as 27 da lista `FUNCOES_DO_WORKER`; saíram 43; uma nova
  nasce sem ele.
- A lista saiu de uma bateria-sonda (tudo tirado, cada recusa registrada no PostgreSQL) e do caminho do código.
- Adendo S11a na decisão 0011; o ensaio confere as listas exatas (funções e onde o worker grava).

## Testes
- `worker-sem-identidade.teste.ts` (5). 6 sabotagens vermelhas.
- 146 arquivos com o papel do worker: na primeira rodada 2 falhas (a maquininha simulada, que o worker cancela quando a ordem
  fica incerta, e a medida antiga do `clube_presentes_dar`), corrigidas.

## Pendências
- S11b: as outras 245 tabelas em que o worker grava sem usar (principalmente dinheiro), com o mesmo método e olhando os
  métodos das classes dos provedores.
