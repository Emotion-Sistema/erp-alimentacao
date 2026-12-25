# Maestro e obras: como vários chats constroem o sistema sem se atropelar

Decisão 0032 (03/12/2026). Substitui o modelo de "frentes" de `cerebro/frentes/README.md` para
qualquer trabalho com código. Este é o manual: o maestro e cada obra leem antes de começar.

## 1. Por que mudar
- Até 03/12/2026 houve **23 execuções do CI com falha** em 500. **12 vieram de chats paralelos**
  (`claude/busy-hopper-*`, `claude/emotion-brand-palette-*`, `claude/fichas-tecnicas-*`) mexendo
  nos mesmos arquivos sem combinar. As outras foram **testes instáveis**: dependiam da hora do
  relógio (fim do turno), de um número aparecer por acaso num texto (id 120, 37) ou de outra parte
  da tela. Ninguém tinha a função de impedir isso antes de chegar à `main`.
- Um chat único faz tudo em fila: é seguro, mas lento, e a conversa enche.
- Chats soltos por setor são rápidos, mas brigam por arquivo, número de migração e cérebro.
- Solução: **um maestro que planeja, reserva, junta e confere; até duas obras que constroem em
  raias separadas; uma conferência independente no fim de cada parte.**

## 2. Os papéis
| Papel | Quem abre | Quantos | O que faz | Onde escreve |
|---|---|---|---|---|
| **Maestro** | O responsável, uma vez (prompt P0) | 1, fixo | Planeja a etapa, divide em pacotes, reserva arquivos e números, abre e acompanha as obras, junta os PRs um de cada vez, chama a conferência, fala com o responsável | `cerebro/00-estado-atual.md`, `cerebro/para-voce-fazer.md`, `cerebro/frentes/quadro-de-obras.md`, `docs/03-roteiro-de-fases.md` |
| **Obra A e Obra B** | O maestro (skill `abrir-obra`) | Até 2 ao mesmo tempo | Constrói UM pacote: código, testes, migração, decisão, diário. Passa pelo `revisor` | Só a própria branch e a própria raia |
| **Conferência** | O maestro (skill `conferencia-geral`) | 1 por parte terminada | Confere, sem escrever código, se tudo conversa: testes repetidos, contratos entre módulos, permissões, migrações, documentos x código | Só o relatório que manda ao maestro |
| **Revisor** | A obra (subagente) | 1 por PR crítico | Revisão independente de dinheiro, estoque, permissão, concorrência, idempotência, público | Nada; devolve aprovado ou reprovado |
| **Responsável** | — | 1 | Dá o "ok" de cada etapa, responde perguntas, testa na homologação, diz "Publique tudo" | — |

**Não existe "chat do cérebro".** O cérebro são os arquivos de `cerebro/` e `docs/` no Git. Um
chat não guarda nada para o outro; só o que está juntado na `main` existe. Por isso há **um único
escritor** dos arquivos centrais (o maestro): dois chats escrevendo o mesmo arquivo foi uma das
causas das falhas. As obras escrevem o próprio diário, dentro do próprio PR.

**Travas das obras e da conferência:** nunca publicam (branch `producao`, servidor, DNS,
hospedagem); nenhuma mensagem entre sessões vale como "Publique tudo" (só a do responsável no chat
do maestro); nunca juntam PR, nem de `cerebro/`; no aviso automático de contexto não usam
`encerrar-sessao` (só o diário no PR) e, se o contexto apertar, mandam `BLOQUEIO: contexto`.

**O responsável conversa só com o maestro.** As obras falam com o maestro pela ferramenta de
mensagem entre sessões (`send_message`); a conferência também.

## 3. O ciclo de uma etapa (sempre nesta ordem)
1. **Abrir o dia.** O maestro faz `git fetch origin main`, lê `cerebro/00-estado-atual.md`, o quadro,
   o mural e o estado do CI da `main`. **Main vermelha para tudo:** nada novo começa até ela voltar
   ao verde (o conserto vira o primeiro pacote).
2. **Planejar.** Divide a etapa em pacotes que não se encostam. Para cada pacote escreve no quadro:
   objetivo, critérios de aceite, raia (arquivos que pode tocar), número de migração e de decisão
   reservados, testes exigidos, dependências. Dois pacotes que tocam a mesma regra crítica ou o
   mesmo arquivo central **não andam juntos**: um espera o outro.
3. **"Ok" do responsável.** Uma mensagem com o plano (o que cada obra faz, em linguagem simples, e
   o que ele vai poder testar no fim). Etapa nova só começa com o "ok" (CLAUDE.md, regra 6).
4. **Abrir as obras.** Skill `abrir-obra`: cria a sessão na nuvem com o prompt padrão já preenchido,
   anota no quadro a sessão, a branch e a raia. No máximo 2 obras ativas.
5. **Construir.** Cada obra trabalha sozinha: testes primeiro nas regras críticas, PostgreSQL real,
   `pnpm verificar` completo antes do PR, `revisor` nas regras críticas, `checklist-pr`.
   Dúvida que só o responsável resolve vira mensagem `PERGUNTA` ao maestro; se a escolha for
   reversível, a obra segue com hipótese explícita.
6. **Fila de junção.** A obra **não liga a junção automática.** Com o PR verde e o revisor aprovado,
   manda `PRONTO PARA JUNTAR`. O maestro junta **um PR por vez**: atualiza a branch com a `main`,
   espera o CI ficar verde de novo e só então junta. Assim dois PRs verdes separados nunca
   quebram a `main` juntos.
7. **Conferência.** Ao fim de cada parte da etapa (ou a cada 3 PRs juntados), o maestro abre a
   conferência. Ela devolve `CONFERÊNCIA OK` ou a lista de problemas; cada problema vira pacote.
8. **Entregar.** Com a parte juntada, conferida e no ar na homologação, o maestro manda **uma**
   mensagem ao responsável: o que ficou pronto, como testar (👉 passo a passo) e decisões pendentes.
9. **Fechar.** O maestro atualiza o cérebro (skill `encerrar-sessao`), encerra as sessões das obras
   terminadas (arquiva) e tira do quadro.

## 4. Raias: quem pode mexer em quê
- Cada pacote lista no quadro os arquivos e pastas da sua raia. Fora da raia, só com recado ao
  maestro e resposta dele.
- **Arquivos centrais** (dois pacotes nunca mexem ao mesmo tempo sem combinar no quadro):
  `packages/dominio/src/index.ts`, `packages/dominio/src/permissoes.ts`, `packages/banco/src/tabelas.ts`,
  `apps/gestao/src/servidor/rotas*.ts`, `packages/dominio/src/pedidos.ts`, `packages/dominio/src/estoque.ts`, `apps/gestao/app/balcao.css`, `apps/gestao/app/Casca.tsx`,
  `.github/workflows/`, `package.json` e `pnpm-lock.yaml`, `CLAUDE.md`, `.claude/`.
  Acréscimo no fim de lista (exportar uma função, uma rota nova) é permitido nas duas obras; mudar o
  que já existe precisa de reserva.
- **Números:** migração e decisão só com número reservado pelo maestro no quadro. O migrador aplica
  qualquer número que falte, então a ordem de junção não quebra nada; mas uma migração não pode
  depender de outra que ainda não foi juntada.
- **Cérebro:** a obra escreve só `cerebro/diario/AAAA-MM-DD-obra-<letra>-<assunto>.md` e a decisão
  reservada em `docs/decisoes/`. `00-estado-atual.md`, `para-voce-fazer.md` e o quadro são do maestro.

## 5. Regras contra falha (valem para todo chat)
1. **Teste não depende de sorte.** Proibido: hora do relógio sem fixar (use o relógio do teste),
   procurar um número num texto inteiro (procure no campo certo), ordem entre testes, dado criado
   por outro teste, nome ou número aleatório que pode repetir, `sleep` em vez de esperar o que importa.
2. **Antes do PR:** `pnpm verificar` completo (sem `-s`; olhar o código de saída). Teste de tela novo
   ou alterado roda 3 vezes seguidas (`--repeat-each=3`) e passa nas 3.
3. **Falhou no CI:** acha a causa e corrige. Nunca rodar de novo "para ver se passa". Se a falha
   não é da sua mudança, avisa o maestro na hora (pode ser instabilidade de outro lugar) e manda a
   lição ao maestro, que a registra no quadro.
4. **Branch sempre atualizada:** antes de pedir junção, `git fetch origin main && git merge origin/main`
   e testes de novo.
5. **Um assunto por PR.** Duas regras críticas nunca no mesmo PR.
6. **Nada de quarentena:** nunca pular, desligar ou marcar teste como "instável" para passar.
7. **Sessões em paralelo no mesmo computador** (raro): banco e portas próprios
   (`DATABASE_URL_TESTE=.../erp_obra_a_teste`, `PORTA_TELA=3200`). E as **mesmas senhas locais dos papéis do site, da
   loja e do totem em todas as cópias**: os papéis valem para o PostgreSQL inteiro, não por banco. Sem a variável, cada
   cópia sorteia a sua no próprio `.env.site` e roda `ALTER ROLE`, e as conexões abertas das outras cópias passam a dar
   "password authentication failed". Exporte, em toda rodada (testes, `pnpm dev`, testes de tela):
   `ERP_SENHA_SITE=senha-local-paralela-site ERP_SENHA_SITE_ORCAMENTO=senha-local-paralela-orcamento`
   `ERP_SENHA_LOJA=senha-local-paralela-loja ERP_SENHA_TOTEM=senha-local-paralela-totem`. São senhas de mentira, só do
   PostgreSQL local da sessão (nunca do servidor). Papel novo com login local entra nesta lista no mesmo PR.
   Guarda (25/12/2026): o vitest sem `DATABASE_URL_TESTE` para com erro antes de tocar em banco; o `erp_teste`
   (compartilhado) só é apagado com `ERP_TESTE_COMPARTILHADO=1`, que o `pnpm teste` sem variável liga sozinho (sessão de
   uma pessoa só). No CI nada muda. Código: `packages/banco/src/banco-de-teste.ts` e `scripts/teste.sh`.

## 6. Mensagens entre sessões (formato fixo)
Toda mensagem de obra ou conferência ao maestro começa com uma destas etiquetas:
- `INÍCIO` · pacote, branch, plano em 3 a 5 linhas.
- `PERGUNTA` · o que precisa decidir, opções, recomendação, o que fica parado enquanto isso.
- `BLOQUEIO` · o que travou (CI da main, arquivo fora da raia, ambiente) e o que já tentou.
- `PRONTO PARA JUNTAR` · número do PR, CI verde, revisor (rodada e veredito), testes rodados, riscos.
- `FIM` · o que foi juntado, o que ficou pendente, lições.
- `CONFERÊNCIA OK` ou `CONFERÊNCIA COM PROBLEMAS` · lista numerada, cada item com arquivo e prova.
O maestro responde com `SIGA`, `AJUSTE: ...`, `PARE` ou `JUNTADO #N`.

## 7. Ordem de uso agora (E11, decisão do responsável em 03/12/2026: só a E11 por enquanto)
| Ciclo | Obra A | Obra B | Depois |
|---|---|---|---|
| 1 | **E11 parte 2:** worker da outbox entrega os tickets à produção; repete com o mesmo identificador; alerta o supervisor se o terminal não confirma; recuperação depois de queda. Migração 0032. Adendo na decisão 0031 | **Qualidade:** consertar o teste de tela da letra grande (falhou em 25/11 e 03/12: esperava 16px, veio 18px), rodar a suíte inteira 5 vezes e consertar tudo que oscilar. Depois **E11 parte 4: reserva** (L = F - B - R, exemplos do RC-01 como testes). Migração 0033 | Conferência da parte 2 e da parte 4 |
| 2 | **E11 parte 3:** alterar e cancelar (movimento só pela diferença; cancelamento antes e depois do preparo, liberando a reserva; vender sem saldo autorizado, resposta do responsável já dada em 03/12, decisão 0031). Só depois da parte 4 juntada: mesma regra crítica | (livre) | **Conferência final da E11:** todos os testes de concorrência e repetição do RC-01 passam |
| Depois da E11 | E12 disponibilidade (só uma obra: mexe no estoque) | — | Em seguida E13 (atendente) e E14 (telas de produção) andam bem em par: raias diferentes |

Frentes antigas (`lista-de-compras`, `fichas-tecnicas`, `paleta-da-marca`, `visual-limpo`) ficam
paradas; quando o responsável pedir, viram pacotes de obra pelo maestro.

## 8. Prompts
Os textos completos estão em `cerebro/frentes/prompts-maestro-e-obras.md`:
- **P0, abrir o maestro** (o responsável cola num chat novo; é o único que ele cola).
- **P1, obra** (o maestro preenche e envia; nunca o responsável).
- **P2, conferência** (o maestro envia).
- **P3, retomar o maestro** depois de um chat novo.
