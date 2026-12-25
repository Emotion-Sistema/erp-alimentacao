# Totem de autoatendimento: passagem para a construção (chat principal)

Escrito em 25/12/2026 pelo chat do totem, a pedido do responsável: "insira no cérebro tudo o que conversamos e decidimos
aqui para que o chat principal execute essa parte toda do totem". **Isto vale como a vez dada ao totem (fim do "Ainda
não" de 18/12): o chat principal pode construir o totem, etapa por etapa, pelas regras de sempre** (um assunto crítico
por PR, revisor no que é crítico, testes contra PostgreSQL real, nada no ar sem "Publique tudo").

## 1. Onde está cada coisa (ler nesta ordem)
1. **Decisão `docs/decisoes/0066-totens-de-autoatendimento.md`**: arquitetura e as hipóteses **H1 a H34, todas
   aprovadas** (adendos: conta do app H11-H16; sobremesa depois H17-H23; padrão alto H24-H34; ajuste da H31).
2. **Frente `cerebro/frentes/totens.md`**: auditoria do sistema com evidências (arquivos, funções, tabelas), arquitetura,
   fases T0-T8 e o diário de tudo que foi decidido.
3. **Protótipo navegável** (é a especificação visual e de fluxo; seguir telas, textos e regras dele):
   `cerebro/frentes/totens-prototipo/fonte.html` (editar) → `montar.py` → `prototipo.html`. Página privada do
   responsável: https://claude.ai/artifact/5ASc746dEoB83cS6DVFVMM (slug 21b60742-e609-43ea-b105-7226a3987cbc; ao mudar o
   protótipo, atualizar a página). Endereço `?tela=...` e `?horario=manha|almoco|tarde|noite` para abrir direto.
4. **Pesquisa de mercado** `cerebro/frentes/totens-pesquisa/reports/Totem de alto padrão no Brasil.md` (16
   recomendações, o que não fazer, decisões, indicadores) e as notas com fontes em `research_notes/`.
5. **Perguntas para as adquirentes** `cerebro/frentes/totens-pesquisa/perguntas-para-adquirentes.md` (o responsável vai
   mandar e trazer as respostas; o cartão espera isso).
6. Ideias no `cerebro/ideias-do-cliente.md`: **20** (totem), **21** (totem ligado à conta do app), **22** (sorveteria com
   balança: ADIADA, depende da franqueadora), **26** (sobremesa agora ou depois).
7. Clube: decisão **0072** (o que o Clube já prevê para o totem, inclusive a "parte 5": mesa, alergia na comanda, totem)
   e o adendo da 0024 (só sócios e programador mudam; troca vale daqui para frente; resgate pelo preço do dia).

## 2. O que foi decidido (resumo; o texto que vale é a 0066)
**Modelo:** totem = **novo ponto de venda do canal `loja`** (preço e horário da loja, H1/H2), app `apps/totem` só de
tela, papel de banco próprio `erp_totem`, aparelho pareado e revogável (molde da estação da cozinha), autor técnico
`sistema.totem`. **Pagar antes do preparo** reaproveitando o motor do pedido online, **generalizado** (`ponto_de_venda`
online/totem em `loja_pedido`), sem copiar tabelas. Sem liberação sem saldo no totem. **Sem internet não vende** (H6).

**Cliente:** Comer aqui / Levar (H3); pedir sem cadastro é o caminho normal; nome para chamar opcional (H4); totem
mostra só primeiro nome e pontos (H15). **Conta do app opcional** pelo QR que muda a cada uso, 2 min, uma vez (H11);
**depois de conectar, volta para "Onde você vai comer?"** (nunca pula a escolha); dá para trocar comer aqui/levar no
topo e na revisão. Carrinho único totem + celular; pedido começado no totem é do totem (H12). Desconto: o maior entre
funcionário (conta ligada) e Clube; **convênio nunca** (H13; `descontoDaConta(..., { convenio: false })`). Pontos em
todo pagamento confirmado (H14). Desconecta ao pagar, cancelar, "Sair" ou 90 s parado (H16; inatividade H8: aviso 15 s).

**Pagamento:** 1ª versão só Pix (H10); se o piloto for só Pix, **fora do almoço** (H33); cartão presencial por **porta
nova `ProvedorCartaoPresencial`** quando houver adquirente (respostas pendentes). Pix QR dinâmico na tela, 15 min,
confirmação só pelo provedor. Devolução automática já existe (só valor inteiro).

**Padrão alto (H24-H34):** caixa humano **sempre aberto**, totem nunca obrigatório (H24); **"Chamar atendente" em
todas as telas** (H25); **comprovante sempre**: número, nota por QR, WhatsApp/e-mail, impressão opcional — forma da nota
depende do contador (H26); **acessibilidade mínima em todos os totens**: letra maior, alto contraste, modo alcance
(tela mais baixa), "continuar no meu celular" (H27); conferência diária com extrato (H28); aviso de totem parado com
papel/impressora/maquininha (H29); **cardápio por horário** (H30); sugestões: **só "Combina com" na tela do produto**,
abrindo por cima (folha) sem tirar o cliente do produto, "Não, obrigado" do tamanho de "Adicionar", sempre uma opção
leve; **resumo do pedido SEM recomendações** (ajuste da H31, 22/12); **sem reconhecimento facial, câmera desligada**
(H32); **alérgenos visíveis antes de adicionar, cadastrados pela cozinha** (H34; reaproveitar `alergenicos.ts` /
alérgenos das fichas, decisão 0026).

**Sobremesa agora ou depois (ideia 26, H17-H23):** só com o app; parte "para depois" marcada por categoria (começa com
Sobremesas); paga junto, estoque reservado; botão no app "Pode preparar a sobremesa" (vale uma vez, mostra previsão);
sem toque em 45 min vai sozinha para a cozinha; "Chamar atendente" pede o número da mesa na 1ª vez; nota no pagamento
com a sobremesa (H23, confirmar com o contador).

**Telas (detalhes no protótipo):** descanso com fotos **paradas**, troca suave (a foto nova entra por cima), **nada
pisca**; **logo como adesivo** (contorno creme justo, mesmo tamanho, sem forma em volta); **descanso por horário, nos
turnos do site** (`apps/site/app/conteudo.ts`): "Manhã – Conheça nossos cafés e salgados", "Almoço – Conheça nossos
pratos do dia", "Tarde – Conheça nossos cafés e doces", "Noite – Conheça nossos hambúrgueres e porções", só com produtos
à venda no momento; etapas Pedido · Pagamento · Pronto; cozinha cheia (previsão maior, "Demora mais agora"); "Repetir meu
último pedido" para quem entra pelo app; **Levar: a sacola sempre vai (não perguntar); talheres e guardanapo são
perguntados** ("Quero" / "Não preciso", padrão não preciso); tela final com senha, previsão, QR da nota, WhatsApp/e-mail,
imprimir e QR "acompanhe pelo celular" (sem app); volta ao descanso em 20 s.

## 3. Fatos do sistema que mudam o trabalho (da auditoria; conferir números de linha, o código andou)
- `pagarPedidoOnline` (`packages/dominio/src/loja-pagamento.ts`) grava `canal='delivery'` fixo e usa preço/horário/margem
  do delivery e limites por telefone/IP: é o que precisa ser generalizado.
- O gatilho `loja_rodada_so_com_pagamento` (migração 0077) vale para todo pedido com linha em `loja_pedido`: o totem herda
  "só vai à cozinha com pagamento confirmado e baixa gravada".
- `calcularConta` (`caixa-conta.ts`) soma **só rodadas enviadas**; o índice `pedido_rodada_uma_aberta` aceita **uma
  rodada não enviada por pedido**; a reserva dura **no máximo 1 h** (0035); **não há devolução parcial** (0058, H4). Os
  quatro pesam na sobremesa depois.
- No canal `loja` o supervisor pode liberar venda sem saldo; o totem não pode.
- As contas abertas do caixa filtram `canal='loja'` e mostrariam pedidos do totem: filtrar.
- Molde do aparelho: `estacao.ts` (token com resumo, cookie `__Host-`, revogação); autor técnico: `usuarios-tecnicos.ts`;
  papéis: `packages/banco/src/papeis-regras.ts`.
- Não verificado: se `caixa_recebimento_na_sessao` aceita Pago do provedor em pedido `canal='loja'` sem sessão.

## 4. Plano de construção (PRs na ordem; cada crítico com revisor e testes contra PostgreSQL)
Migrações: conferir a próxima livre na hora (em 25/12 a última era a **0114**) e o quadro.

| # | PR | O que entra | Crítico? | Depende de |
|---|---|---|---|---|
| 1 | **T1a Aparelho** | Tabela de totens, pareamento pelo gerente logado, token com resumo, revogação, autor `sistema.totem`, papel `erp_totem`; **Configurações → Totens** (skill `tela-da-gestao`); ação nova na matriz (skill `matriz-de-permissoes`; **hipótese: sócios, administrador e programador** gerenciam, confirmar) | Sim (permissão, superfície pública) | nada |
| 2 | **T1b Batimento** | Última conexão, alerta "totem sem sinal" aos gerentes; papel/impressora/maquininha quando houver hardware (H29) | Não | 1 |
| 3 | **T2a Motor** | Pagar antes do preparo generalizado (`ponto_de_venda`), canal `loja`, sem liberação, limites por aparelho, reserva e teto; filtro nas contas do caixa | **Sim** (dinheiro, estoque, idempotência; skill `teste-idempotencia-estoque`) | 1 |
| 4 | **T2b Senha e origem** | Senha diária por unidade; origem "totem" no histórico, relatório de vendas e Hoje | Sim (concorrência da senha) | 3 |
| 5 | **T3a Telas + Pix** | `apps/totem` seguindo o protótipo: descanso por horário, logo adesivo, comer aqui/levar, cardápio por horário, produto com alérgenos e "Combina com" em folha, pedido sem recomendações, nome, Pix (simulador), confirmado com comprovante/QRs, inatividade, acessibilidade (H27), chamar atendente (avisos), cozinha cheia, talheres no Levar, sem internet | Sim (superfície pública: skill `pagina-publica` + revisor) | 3, 4 |
| 6 | **T3b Conta do app** | QR que muda, confirmação no app, carrinho único, desconto sem convênio, pontos (Clube), repetir último pedido | **Sim** (dinheiro, dados pessoais) | 5; Clube (0072) |
| 7 | **T2c Sobremesa depois** | Rodada guardada no pedido pago antes, conta contando a rodada guardada, botão no app, prazo de 45 min, chamar atendente com mesa | **Sim** (dinheiro e estoque; PR só disso) | 3, 6 |
| 8 | **T4 Senha pronta** | Painel de retirada (TV) e "acompanhe pelo celular" sem app | Não | 4 |
| 9 | **T5 Cartão presencial** | Porta + simulador; adaptador real só com adquirente escolhida e teste na loja (RC-04) | Sim | respostas das adquirentes |
| 10 | **T6 Financeiro** | Pagamentos sem caixa no financeiro e conferência diária com extrato (H28), serve também o delivery | Sim | E30 |
| 11 | **T7 Piloto** | Nota real (E20 parte 2), ensaio na loja, "Publique tudo" | — | contador, E23 |
| 12 | **T8 Inteligência** | Funil (começados, concluídos, abandono por etapa), testes A/B simples | Não | semanas de dados |

Podem começar já: 1, 2, 3, 4, 5 (Pix simulado). 6 e 7 depois do Clube pronto para isso. 9 a 11 esperam terceiros.

**Andamento (25/12/2026):** PR 1 **T1a Aparelho** construído na branch `feat/totem-t1a-aparelho` (migração **0118**; 0115 a
0117 reservadas para outros PRs), esperando o revisor. Hipóteses novas na 0066: **H35** (quem gerencia: sócios,
administrador e programador) e **H37** (limites do pareamento; a H36 é a do Pix do totem, PR 431). O lado do aparelho (`parearTotem`, `exigirTotem`, cookie
`__Host-erp_totem`) está pronto no domínio; a tela de pareamento do totem e a senha do papel `erp_totem` (ERP_SENHA_TOTEM)
entram no T3a.
**Andamento (25/12/2026, noite):** PR 1 **T1a** juntado na `main` (#430). PR 2 **T1b Batimento** construído na branch
`feat/totem-t1b-batimento` (migração **0121**; 0115 a 0120 eram de outros PRs): batida pelo papel `erp_totem` (função
`totem_batimento`, ainda sem tabela nenhuma), última conexão numa linha por totem, alerta "totem sem sinal" uma vez por
episódio e o "voltou", pelo worker a cada minuto (função `totem_sinal_vigiar`), e "Última conexão: há X min" na gestão.
Hipóteses **H50 a H55** na 0066 (H35 a H49 reservadas). A rota do app do totem que leva a batida ao servidor entra no T3a,
com a fonte de verdade (o relógio da batida já está no app e não liga com a fictícia).
**Para o T3a (checklist, revisão do PR 440, B2):** a rota da batida (`POST /api/totem/batimento`, chamando
`registrarBatimentoDoTotem`) com **limite de requisições por totem e por IP**, conferirOrigem e corpo pequeno, como a loja;
o banco só limita a escrita (uma a cada 20 s).
PR 3 **T2a Motor** construído na branch `feat/totem-t2a-motor` (migração **0120**; hipóteses **H38 a H49 e H56 a H58** na 0066; as H50 a H55 são do T1b): pagar antes
do preparo pelo motor do online generalizado (`ponto_de_venda`), canal loja, sem liberação sem saldo, limites por aparelho,
"vende no totem" no produto, o caixa sem o pedido do totem, as rotas do app do totem, a fonte real e a tela `/parear`. Falta
ligar as telas à fonte real (T3a: fotos, combina com, chamar atendente, comprovante, talheres no pedido).
3ª rodada (26/12): correções da 2ª revisão (reserva só do próprio pedido, 25 min, uma por rodada, autor técnico, READ
COMMITTED, preço com nomes, `ERP_TOTEM_UNIDADE` conferida na partida); diário `cerebro/diario/2026-12-26-t2a-rodada3.md`.

**T3b, primeira parte (25/12/2026):** ligar a conta do app ao totem, na branch `feat/totem-t3b-conectar` (migração **0124**):
QR de uso único (2 min, só daquele totem), página `/totem` da loja para confirmar no celular, o totem vê só primeiro nome e
pontos, desconecta ao sair, 90 s parado, cancelar, pagar (e sozinho nos casos da H74). Hipóteses **H70 a H77** na 0066. Fonte
fictícia do totem pronta; a real espera o servidor do totem (rotas descritas no README do `apps/totem`). Falta no T3b: carrinho
único, desconto sem convênio, pontos do pedido e "repetir o último pedido".

## 5. O que ainda depende do responsável ou de terceiros
- **Adquirentes**: respostas às perguntas (cartão presencial, vale-refeição). Sem isso, piloto só com Pix fora do almoço.
- **Contador**: forma da nota no totem (QR/impressa), CPF na nota, nota da sobremesa servida depois (H23).
- **Cozinha**: conferir os alérgenos reais (os do protótipo são exemplo).
- **Aparelho e quantidade de totens**: só depois da adquirente; altura acessível, impressora 80 mm, câmera desligada.
- **Permissão de quem gerencia os totens** (hipótese do PR 1).
- **Sorveteria no totem (ideia 22)**: espera a franqueadora.

## 6. O que NÃO fazer (decidido)
Reconhecimento facial; totem obrigatório ou caixa fechado; venda insistente (telas cheias, "não" escondido, contagem
regressiva); recomendações no resumo do pedido; assistente de voz como canal principal; comprar totem "fechado" de outro
sistema; vender sem internet; mostrar dado pessoal na tela; nada piscando ou com zoom na tela de descanso.
