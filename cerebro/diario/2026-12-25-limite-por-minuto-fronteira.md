# 2026-12-25: testes de limite que atravessavam a virada do minuto

- Assunto da sessão: falha intermitente no CI "Base" do PR 431 (`clube-api.teste.ts:190`, "CEP: limite por IP e por
  aparelho por minuto (30)": `expected 200 to be 429`).
- Branch / PR: `fix/limite-por-minuto-fronteira`.

## O que foi pedido
Achar a causa da falha (o PR 431 não mexia nisso), decidir se o erro era do sistema ou do teste, corrigir os testes com o
mesmo padrão e provar com sabotagem.

## O que foi feito
- Causa confirmada: os limites contam por janela fixa, o minuto do relógio do banco (`date_trunc('minute', now())` em
  `limitarRequisicoes`). A rajada de 30 do CEP começou às 12:39:59,9 e terminou depois de 12:40:00: a contagem
  recomeçou e o 31º passou. Reproduzido 3 de 3 com a virada forçada entre o 15º e o 16º pedido.
- Testes passados para `naMesmaJanela` (rajada numa janela só, do zero a cada vez):
  - `apps/loja/testes/clube-api.teste.ts`: CEP (30) e cópia dos dados (5);
  - `apps/loja/testes/ofertas-api.teste.ts`: descadastro (30);
  - `apps/loja/testes/avisos-api.teste.ts`: as 4 rajadas (tinham só a espera "passou do segundo 55", sem conferir depois);
  - `packages/dominio/testes/mesa-qr.teste.ts`: o teste direto de `limitarRequisicoes`;
  - o mesmo padrão em janelas maiores (hora, 10 minutos, dia): `cep.teste.ts`, `clube-alergias.teste.ts` (2),
    `clube-comanda.teste.ts` (4), `clube-membro.teste.ts` (2).
- Decisão 0053, H6: registrado como o limite conta e o que acontece na virada.

## O que foi decidido (e por quê)
- Erro do TESTE, não do sistema (hipótese registrada na 0053 H6 para o "ok"). A janela fixa deixa a mesma origem fazer
  até o dobro do teto em poucos segundos na virada (medido: 49 CEPs do mesmo IP em 0,36 s com teto de 30), mas nunca mais
  que o dobro em 60 s seguidos; quem tenta adivinhar esbarra nos tetos por hora e por dia. Trocar por janela deslizante
  mexe em todos os limites públicos: só com decisão nova.

## O que ficou pendente
- Nada no código. A hipótese da 0053 H6 espera o "ok".

## O que deu errado ou surpreendeu
- Ao recriar o banco de teste, o PostgreSQL compartilhado recusou uma vez com "out of shared memory" (53200; várias
  obras recriando bancos ao mesmo tempo). A espera de `recriarBancoDeTeste` (6 tentativas) não bastou; na segunda
  execução passou. É contenção da máquina, não do código.

## 👉 Ficou para o responsável
- Dar o "ok" (ou não) para a forma de contar os limites por minuto (decisão 0053, H6).

## Skills usadas / skill que valeria criar
- `checklist-pr`.
