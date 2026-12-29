# 2026-12-29: testes de tela do totem que caíam com a máquina carregada

- Assunto da sessão: achar a causa das falhas de `servidor-reiniciou.spec.ts:78` e `servidor-desconto.spec.ts:56` (vistas pelo
  revisor também na main, com a máquina carregada) e do `painel.spec.ts:84` (visto na suíte do PR 696).
- Branch / PR: `fix/testes-tela-totem-lentos`. Só teste; nada do totem muda; nada publicado.

## O que foi feito
- Reproduzido com uma sonda temporária (fora do PR) que deixa a CPU do navegador 6x mais lenta (`Emulation.setCPUThrottlingRate`).
- Causa (defeito dos TESTES, não do totem): o relógio da página corria sozinho (`clock.install` sem pausa). Os testes contavam
  com esperas da tela que, com a máquina lenta, venciam antes da hora:
  - `servidor-reiniciou` "pago, reiniciou e a volta falhou": a nova tentativa da volta (5 s) saía sozinha enquanto o teste ia ao
    Pagar; a senha de antes aparecia antes do toque no Pix (por cima do pedido, ou na tela de pronto). Erro:
    `getByRole('alertdialog', { name: 'Senha do pedido anterior' })` não encontrado (ou clique preso, elemento solto do DOM).
  - `servidor-reiniciou` "o próximo cliente desiste" (achado na mesma rodada, mesma causa): a senha de antes vinha por cima do
    "Voltar ao início" (`<div class="veu">` interceptava o toque).
  - `servidor-desconto` "a conta sai pelo celular": o aviso "Sua conta saiu deste totem" fica 2,2 s e a conta é conferida de 5 em
    5 s; com o relógio solto, o aviso já tinha sumido quando o teste olhava. Erro: `getByRole('status').filter({ hasText: 'Sua conta
    saiu deste totem' })` não encontrado.
- Correção: `pararORelogio(page)` em `ajudas.ts` (o mesmo `pauseAt` +200 ms com até 5 tentativas do `painel-servidor.spec.ts`).
  Nos dois testes da volta, o relógio para antes do pagamento, e depois de reabrir anda 1 ms por vez até a primeira pergunta da
  volta falhar (ela sai num `setTimeout(0)`). No do desconto, o relógio para depois de a Ana entrar e anda de 1 em 1 s até o aviso.
- `painel.spec.ts:84`: a branch do PR 696 não tem o PR 713 (que já corrigiu esse teste). Com o arquivo de antes do 713: 5/10
  falhas (11,9 a 13,1 s, a 051 não entra em "Preparando"); com o da main: 0/20 (CPU 6x e 12x). Basta atualizar a branch do 696.

## O que deu errado ou surpreendeu
- Com 4 navegadores ao mesmo tempo a memória da máquina acaba e o kernel mata o Chromium ("Target crashed"): é falta de memória
  da máquina compartilhada, não defeito. As provas foram feitas com 1 navegador.
- O primeiro `next build` morreu sem mensagem ("Failed to type check"): o kernel matou o processo por memória (dmesg). O segundo passou.

## 👉 Ficou para o responsável
Nada.

## Skills usadas / skill que valeria criar
checklist-pr.
