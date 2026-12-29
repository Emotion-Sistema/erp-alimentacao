# 2026-12-29: quitação da fatura com chave repetida e prévia do Clube na hora da loja

- Assunto: dois achados anotados (faxina da fase 3, `2026-12-26-faxina-fase-3.md`, e a prévia do Clube). Branch
  `fix/g1-fatura-e-previa-clube`. Sem migração.

## O que foi feito
- **Quitação da fatura do convênio** (`quitarFatura`, `packages/dominio/src/convenios-fatura.ts`): a 2ª leitura da chave
  (depois da trava do convênio) só olhava se a chave existia. Dois envios juntos com a mesma chave, de outra pessoa ou
  para outra fatura do mesmo convênio, passavam pela 1ª leitura e o 2º respondia "deu certo" sem gravar nada (a tela
  mostraria a fatura como se o pagamento tivesse entrado). Agora a 2ª leitura usa a mesma `chaveRepetida` da 1ª: de
  quem é e de qual fatura; outra pessoa ou outra fatura = "Chave já usada.". A mesma chave ao mesmo tempo na fatura de
  OUTRO convênio (outra trava) já era barrada pela chave única do banco, mas chegava como erro do banco; agora chega
  como "Chave já usada.". Nunca houve pagamento em dobro (a chave única garante); o defeito era a resposta.
- **Prévia do desconto do Clube na gestão** (aba "Desconto do app"): usava o dia e a hora do aparelho; o valor cobrado
  usa a hora do servidor no fuso da loja. Agora o `GET /api/clube` (rota que já existia) manda `agoraNaLoja` (dia,
  hora e segundo na loja, pelo banco), e a tela conta o tempo desde a resposta com `performance.now()`, que não segue o
  relógio do aparelho. Sem a hora na resposta, a prévia fica vazia (não cai no relógio do aparelho).

## Testes
- `convenios.teste.ts`: quitação com a mesma chave ao mesmo tempo (trava do convênio segurada por uma 3ª conexão até as
  duas esperarem): outra pessoa e outra fatura = uma grava, a outra recusa; toque duplo de verdade paga uma vez; outro
  convênio = "Chave já usada." pela chave única. Sabotagens: 2ª leitura antiga = vermelho; sem traduzir o erro do banco
  = vermelho.
- `clube.teste.ts`: `agoraNaLoja` confere com o banco no fuso da unidade, com o relógio do processo errado. Sabotagem:
  fuso UTC = vermelho.
- `apps/gestao/testes/clube-previa-hora-da-loja.teste.ts`: aparelho no domingo 03:00, loja na quarta 12:00 = a prévia
  mostra o desconto; virada de minuto, dia e semana. Sabotagem: voltar ao relógio do aparelho = vermelho.

## Lição
Toda chave de "toque duplo" lida duas vezes (antes e depois da trava) precisa da MESMA conferência nas duas leituras.
