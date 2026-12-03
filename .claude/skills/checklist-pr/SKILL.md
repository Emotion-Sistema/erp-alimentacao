---
name: checklist-pr
description: Preparar e revisar pull requests do ERP antes de pedir merge. Use sempre que for abrir, atualizar ou revisar um PR, ou quando o responsável disser que uma entrega terminou.
---

# Checklist de PR

Monte a descrição do PR com:

- **O que mudou** (3 a 6 linhas) e **por quê**.
- **Evidência:** testes executados e resultado real. Não afirmar o que não rodou.
- **Dinheiro/estoque/permissão:** quais regras foram tocadas e quais testes as cobrem.
- **Migrações:** presentes? reversíveis? testadas?
- **Ajuda nos campos:** todo campo novo de digitar ou escolher usa o componente `Campo.tsx` com explicação e exemplo (decisão 0012); a tela com formulário tem o botão "Mostrar todos os exemplos" e entra no teste `ajuda-nos-campos.spec.ts`.
- **Segredos:** nenhum token, senha, certificado ou `.env` incluído.
- **Documentação e cérebro:** `docs/` e `cerebro/00-estado-atual.md` atualizados.
- **👉 Como o responsável confere:** passos simples para validar na homologação, sem ler código.
- **Risco e reversão:** o que pode dar errado e como desfazer.
- **Pendências** conhecidas.

Com CI verde e checklist completo você pode juntar o PR na `main` (homologação).
**Exceção (decisão 0032):** se você é OBRA, não junte, não ligue junção automática e não toque
`cerebro/00-estado-atual.md`: escreva o diário, ponha o veredito do revisor na descrição e mande
`PRONTO PARA JUNTAR` ao maestro.
Nada vai para a branch `producao` sem o responsável escrever "Publique tudo".
