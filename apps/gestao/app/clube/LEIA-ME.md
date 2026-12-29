# Tela do Clube E-MOTION

Requisito: `docs/requisitos/RC-21-app-do-cliente-e-clube.md`, seção 2. Regra e motivo:
`docs/decisoes/0024-base-do-clube.md`. Regra no servidor: `packages/dominio/src/clube.ts`; o que a
tela usa (sem banco): `@erp/dominio/clube` (`clube-comum.ts`: tipos, nomes, `percentualDoTexto`,
`textoDoPercentual`, `descontoDoClube`, `pontosDoPagamento`, `textoDoBeneficio`). Componente cliente
nunca importa `@erp/dominio` raiz. Item do menu: aplicativo Gestão, `/clube`, ícone `estrela`.

| Arquivo | Faz |
|---|---|
| `page.tsx` | Página (servidor): a Casca confere `clube.ver`; passa `podeGerenciar` (`clube.gerenciar`). |
| `layout.tsx` | Metadados do aplicativo Gestão e os CSS da base visual de Cadastros (janela, cartões, abas, grade dos dias). |
| `TelaDoClube.tsx` | Faixa curta, selo Ligado/Desligado e as 4 abas. Lê `GET /api/clube`; recarrega depois de cada gravação. |
| `AbaDesconto.tsx` | Clube ligado, percentual, onde vale (todas ou as categorias marcadas, só as em uso), teto em R$, horário dos 7 dias e a prévia "Num pedido de R$ 50,00 agora: desconto de R$ 5,00". |
| `AbaPontos.tsx` | Pontos por real (com a frase calculada) e a lista de prêmios (inativos esmaecidos no fim; desativar com "Desfazer"). |
| `JanelaDoPremio.tsx` | Janela de novo ou editar prêmio: nome, pontos, descrição e produto (opcional). |
| `AbaPresentes.tsx` | Os três presentes (boas-vindas, aniversário, sentimos sua falta), cada um com o seu Salvar. |
| `AbaCampanhas.tsx` | Limite por semana, aviso fixo, lista das campanhas, editar e cancelar com motivo. |
| `JanelaDaCampanha.tsx` | Janela de agendar ou editar: título, texto com contador, público, loja (só com mais de uma), dia e hora e a prévia da notificação. |
| `contas.ts` | Contas sem React: formulário do desconto, conferência antes de mandar, frase da prévia, ordem das campanhas. |
| `textos.ts` | Textos e ajudas de campo desta tela; `textoDoEnvio` ("Terça, 24/11/2026 às 15:00"). |
| `clube.css` | O pouco que é só desta tela (faixa, prévia, contador, desenho da notificação). Só variáveis do tema. |

Gravações (todas pedem `clube.gerenciar`; erro volta como `{ mensagem }` e aparece onde se clicou):
- `POST /api/clube/regras`: a aba do desconto manda `ligado`, `descontoPb`, `todasAsCategorias`,
  `categorias` (lista COMPLETA, só as em uso), `tetoDescontoCentavos` (nulo = sem teto) e os 7
  `horarios`; a de pontos manda só `pontosPorReal`; a de campanhas, só `campanhasPorSemana`.
- `POST /api/clube/premios`: sem `id` cria; com `id` altera. Desativar manda só `{ id, ativo }`.
- `POST /api/clube/presentes`: um presente por vez; vai só o campo do benefício escolhido
  (`valor` nulo no produto grátis; `produtoId` nulo nos outros).
- `POST /api/clube/campanhas`: sem `id` agenda; com `id` muda (só agendada). `enviarEm` é o valor do
  `datetime-local` ("AAAA-MM-DDTHH:MM"), na hora local da loja. Casa aberta, prazo e limite da semana
  quem confere é o servidor.
- `POST /api/clube/campanhas/cancelar`: `{ id, motivo }`.

A prévia do desconto usa como "agora" a hora da loja que o `GET /api/clube` manda (`agoraNaLoja`, relógio do
servidor no fuso da unidade, o mesmo do valor cobrado) mais o tempo passado desde a resposta. O tempo passado é a
diferença do relógio do aparelho (`Date.now()`, que continua contando com a tela apagada; o `performance.now()` para
quando o celular dorme); o dia e a hora do aparelho nunca entram. Ao voltar para a tela, a tela lê o painel de novo
(hora da loja e regras atualizadas) e a prévia renova na hora. Usa o que está na tela (mesmo antes de salvar); com o Clube desligado, mostra quanto daria
quando for ligado.
A leitura ao voltar não apaga o que está digitado: cada formulário (e a janela de prêmio ou campanha aberta) avisa a
tela por `usarMexido` (`mexido.ts`); com algo mexido e regras mudadas fora, a tela mantém as abas (só renova a hora da
loja) e avisa, com o botão "Descartar e ver as regras novas"; ao salvar ou descartar, mostra as novas. As leituras levam
um número: uma resposta atrasada nunca cobre a de uma leitura mais nova (revisão do PR 711).
Teste de tela: `apps/gestao/testes-tela/clube.spec.ts` (e a ajuda nos campos em `ajuda-nos-campos.spec.ts`).

Versões das regras (decisão 0072): cada `POST /api/clube/regras` grava também uma versão só de inserção
(`clube_regras_versao`), que vale desde a hora do salvar; o pedido online da loja grava a versão que usou. A faixa
"Regras em vigor: versão N, desde ... · N membros" (`versao-do-clube`) mostra a versão em vigor e só o NÚMERO de membros.
O cliente entra no Clube pela conta da loja (`apps/loja/app/entrar/Clube.tsx`; teste de tela `loja-clube.spec.ts`).

## Clube: membros (`membros/`, a aba dos sócios; decisão 0072, parte 7)
Só consulta, só com `clube.ver_membros` (sócio investidor, sócio gerente e programador). `MembrosDoClube.tsx` na lista padrão
+ gaveta: visões No Clube, Saíram e Todos; a ficha (abas Dados, Compras, Pontos, Carrinhos sem compra). Tipos e textos sem
banco em `@erp/dominio/clube-membros` (`clube-membros-comum.ts`); regra no servidor em `packages/dominio/src/clube-membros.ts`.
- `GET /api/clube/membros`: a lista (nome, e-mail, telefone, situação, números). Registrada na auditoria.
- `POST /api/clube/membros/ficha` com `{ contaId }`: a ficha. Cada abertura registrada na auditoria (sem o dado).
O CPF, as alergias, o nascimento e o endereço do cadastro do Clube nunca vêm (a gestão nem lê essas tabelas). Teste de tela:
`apps/gestao/testes-tela/clube-membros.spec.ts`.
