# Tela de Categorias

O guia completo (regra, mapa dos arquivos, contratos da API, testes) está em
`../horarios/LEIA-ME.md`: as duas telas dividem a grade de 7 dias, as abas e os dados.

| Arquivo | Faz |
|---|---|
| `page.tsx` | Página (servidor): confere `cadastros.ver` e passa `podeGerenciar` (`cadastros.gerenciar`). |
| `ListaDeCategorias.tsx` | Lista padrão (decisão 0042, parte 11a): visões Todas, No cardápio e Desativadas, busca sem acento, Colunas, ordem do cardápio, situação agora, o interruptor "Ativa" (desativar e reativar com "Desfazer") e, no celular, cartões e o "+". |
| `JanelaDaCategoria.tsx` | Gaveta: aba Dados (nome, descrição, posição no cardápio com `../PosicaoNaLista.tsx`) e aba Horário (a grade de 7 dias por canal, `GradeDeVenda`, que grava pelo botão dela). Quem só vê abre para ler. |
| `textos.ts` | Textos desta tela. |
