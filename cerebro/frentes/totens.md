# Frente: totens de autoatendimento (ideia nº 20, decisão 0066)

> 16/12/2026: decisão renumerada de 0062 para 0066 porque a 0062 já estava em uso pela chave de desconto de funcionário (PR 328), criada em paralelo.

Pedido do responsável (15/12/2026): auditoria profunda do sistema antes de propor os totens (pedido, personalização,
promoções, Pix, crédito e débito, confirmação e acompanhamento), como **novo canal integrado ao cérebro do sistema**,
sem regra duplicada. Fase só de diagnóstico e arquitetura: nenhum código.

Situação: **proposta** (decisão 0066), hipóteses H1 a H10 aguardando o "ok". Fora do roteiro E01 a E36 até o
responsável encaixar.

Marcas: **[F]** fato lido no código; **[I]** inferência; **[H]** hipótese; **[R]** recomendação.
Base lida: `main` em 3d01812 (15/12/2026). Depois disso entraram os PRs 315 e 316 (código de uso único do
funcionário, decisão 0061), que não mudam as conclusões abaixo.

## 1. Resumo
- Monólito modular maduro; regras no servidor (`packages/dominio`) e defendidas também pelo PostgreSQL (gatilhos,
  restrições, papéis). [F]
- O fluxo que o totem precisa já existe no **pedido online**: recálculo no servidor, reserva, cobrança, cozinha só com
  confirmação autenticada do provedor, baixa única, devolução automática. Está preso ao canal `delivery`. [F]
- Lacunas reais: **cartão presencial** (não existe); **provedores reais** (Pix, cartão e nota só com simulador);
  **aparelho autônomo** sem pessoa logada. [F]

## 2. Onde estão as regras
| Regra | Onde | |
|---|---|---|
| Abrir pedido, lançar item (chave contra toque duplo) | `abrirPedido`, `lancarItem`/`inserirItem` | [F] `pedidos.ts:94,208,224` |
| Envio, baixa única, tickets, outbox (RC-01) | `enviarRodadaNaTrx` → `consumirNaTransacao`; chave `pedido_rodada:<id>:<µs>`; `estoque_movimento.chave` única | [F] `pedidos.ts:530,590,594`; `estoque.ts:1071` |
| Preço do item (canal, tamanho, adicionais, combo), centavos | `calcularPrecoDoItem` → `precoDoItem` | [F] `preco-do-item.ts:14`; `produtos-comum.ts:165` |
| Preço e receita congelados | `pedido_item.unitario_centavos`, `preco` (JSON); `pedido_item_consumo.ficha_versao_id` | [F] `pedidos.ts:651,736` |
| À venda (RC-09), L = F − B − R | `calcularDisponibilidade`; `reservadoAtivo`; `situacao_de_venda()` (SQL) | [F] `disponibilidade.ts:61`; migração 0010:143 |
| Reserva e tetos (50% por pedido, 80% somados) | `reservarRodadaNaTrx` | [F] `pedidos.ts:885,927-933` |
| Pedido online: revisar e pagar | `revisarComConvenio`, `pagarPedidoOnline`, `tratarPagamentoOnlineNaTrx` | [F] `loja-online.ts:263`; `loja-pagamento.ts:156,607` |
| Pago do caixa (única porta; recusa `canal ≠ 'loja'`) | `gravarPagamentoNaConta` | [F] `caixa-conta.ts:506,527` |
| Pix do caixa e aviso | `gerarCobrancaPix`, `tratarPagamentoPix` (trava + índice `pix_aviso_um_efeito`) | [F] `pix.ts:184,418` |
| Devolução automática | `processarUmaDevolucao`; confirmação só por `loja_estorno_confirmar` (SQL) | [F] `loja-estorno.ts:109`; migração 0077:260 |
| Cancelar item enviado (devolve ao estoque) | `cancelarItemEnviado` | [F] `pedidos-cancelar.ts:66` |
| Estimativa | `estimativasDoPedido`, `acompanharEstimativas` | [F] `estimativa.ts:297,567` |
| Permissão em cada rota | `exigir(db, ator, acao)`; matriz `PERMISSOES` | [F] `sessao.ts:243`; `permissoes.ts:189-233` |
| Nota no Pago | gatilho `fiscal_pedir_nota_no_pago` → outbox `fiscal.emissao_pedida` | [F] migração 0065:247 |
| Auditoria, avisos e alertas | `auditar()`; `criarAviso`, `criarAlerta` | [F] `auditoria.ts:14`; `avisos.ts:29,67` |

Promoções e cupons: **não existem**. O Clube tem só configuração; `descontoDoClube` e `pontosDoPagamento` não são
chamados por nenhum pedido (`clube-comum.ts:144,186`). Descontos reais: funcionário e convênio. [F]

## 3. Banco (o que importa ao totem)
- `pedido`: `tipo` ∈ {mesa, balcao, retirada}; `canal` ∈ {loja, delivery}; `chave` única; `nome`; `unidade_id`. [F] 0031, 0037
- `pedido_rodada` (aberta → cliente_encerrou → em_conferencia → enviada; `movimento_id` único); `pedido_item`
  (`escolha` JSON, `chave` única, preço congelado, imutável após envio); `pedido_fim`. [F]
- Estoque: `estoque_saldo`, `estoque_movimento`, `estoque_reserva` (+ `_linha`, `_fim`), `pedido_item_consumo`. [F]
- Produção: `producao_ticket` (único por rodada e tipo), `outbox_evento` (único), `outbox_tratado`,
  `producao_item_evento`, `retirada_evento`. [F]
- Caixa: `pedido_pagamento`, `pedido_pagamento_estorno`, `pedido_conta_evento`; `caixa_terminal` e `caixa_sessao`
  (exige operador humano). [F] 0044, 0045
- Pix: `pix_cobranca`, `pix_aviso`. [F] 0059
- Online: `loja_pedido` (chave do carrinho única; `receber` ∈ {entrega, retirada}; total conferido; imutável),
  `loja_pagamento` (pix|cartao; criando, aguardando, pago, expirado, falhou, incerto, estorno_pendente, estornado; só
  avança), `loja_estorno`, `loja_pedido_link`, `loja_pedido_contato`. [F] 0074, 0076
- Gatilho `loja_rodada_so_com_pagamento`: todo pedido com linha em `loja_pedido` só vai à cozinha com o pagamento do
  provedor confirmado e a baixa gravada. [F] 0077:221-252
- `fin_lancamento`: origem só `caixa_fechamento` ou `sorveteria_dia`; pagamento online fora. [F] 0062:16
- Unidade: o pedido tem; estoque, produto e ficha não. Uma loja só. [F] 0012, 0021; `loja-online.ts:61`

## 4. Serviços reaproveitáveis
- `cardapioDaUnidade(db, u, 'loja')`, `calcularPrecoDoItem`, `calcularDisponibilidade`, `impedimentoDeVenda`. [F]
- Padrão revisar → pagar (total visto, chave do carrinho, trava, reserva). [F] `loja-pagamento.ts:183-260`
- `ProvedorPix` + simulador + `POST /api/pix/aviso/[provedor]` + conferência do worker. [F] `pix-provedor.ts:62-79`; `rotas.ts:1246`
- Defesas de borda da loja (`conferirOrigem`, limite de corpo, erro sem detalhe, `limitarRequisicoes`). [F] `apps/loja/src/servidor/http.ts`; `mesa-qr.ts:469`
- Molde de aparelho: estação da cozinha (`estacao.ts:140-224`, `tipo='cozinha'` hoje). Molde de autor técnico:
  `sistema.loja_online` (`usuarios-tecnicos.ts:7`). [F]
- Tempo real: só consulta periódica (cozinha 2 s, mesa 2 s, online 3 s); `pg_notify` sem ouvinte; sem SSE. [F]

## 5. Matriz de reaproveitamento
| Funcionalidade | Cat. | Situação |
|---|---|---|
| Cardápio com tamanhos, adicionais, combos, esgotado, horário | A | `cardapioDaUnidade` |
| Preço só no servidor, centavos, congelado | A | `calcularPrecoDoItem` |
| Disponibilidade real (RC-09) | A | `calcularDisponibilidade` |
| Baixa única, tickets, outbox, worker, telas da cozinha, estimativa | A | E11 a E16 |
| Auditoria, alertas, permissão por rota | A | |
| Pagar antes do preparo | B | Só delivery (`loja-pagamento.ts:234`) |
| Pix QR dinâmico | B | Falta adaptador real (E19 parte 2) |
| Nota automática no Pago | B | Falta emissor real; `ambiente` tipado só `"homologacao"` (`fiscal-emissor.ts:36`) |
| Acompanhamento pelo cliente | B | Mesa QR mostra etapas; online só o pagamento |
| Relatório por origem | B | Histórico filtra canal; relatório de vendas e Hoje não |
| Identidade de aparelho | C | Molde da estação |
| Papel de banco mínimo | C | Molde `erp_loja` |
| Sugestões e mais vendidos | C | Grupos de adicionais, combos, `vendas-itens.ts` |
| Clube | C | Só configuração |
| Cartão presencial | D | Nada |
| Cadastro e batimento do totem | D | Nada |
| Senha diária, painel de retirada, impressão | D | Nada |
| Pagamento sem caixa no financeiro; conciliação | D | Nada (vale também para o delivery) |
| Cupons e promoções | D | Nada |

## 6. Arquitetura proposta [R]
```
[Totem: tela de toque, só exibe]
     │  cookie do aparelho (__Host-, token com resumo no banco)
     ▼
[apps/totem: rotas finas]  conferirOrigem, limite por aparelho, corpo pequeno
     │  papel erp_totem (lista mínima em papeis-regras.ts)
     ▼
[packages/dominio]  cardapioDaUnidade('loja') · calcularPrecoDoItem · calcularDisponibilidade
                    pagar antes do preparo (generalização de pagarPedidoOnline, ponto_de_venda)
                    tratarPagamentoOnlineNaTrx → enviarRodadaNaTrx (baixa única, tickets, outbox)
     ▼
[PostgreSQL]  gatilhos atuais (loja_rodada_so_com_pagamento, so_avanca, estorno)
[Provedores]  Pix (porta existente) · cartão presencial (porta nova) → aviso autenticado
[Worker]      conferência de cobranças, devoluções, fiscal, batimento dos totens
```
Detalhes e alternativas: decisão 0066.

## 7. Jornada no totem
1. Totem pareado carrega o cardápio da loja (esgotado e fora de horário decididos no servidor).
2. Escolhas: tamanho, adicionais, combo, observação. A tela não calcula preço.
3. Revisar: servidor recalcula e devolve total e previsão ("Se pedir agora: 10 a 15 min").
4. Comer aqui ou levar; nome para chamar (opcional).
5. Pagar (uma transação): chave do carrinho, trava, total visto, pedido, itens, reserva, `loja_pedido` (totem),
   `loja_pagamento` "criando"; cobrança fora da transação.
6. Pix: QR na tela. Cartão: o terminal ao lado acende com o valor.
7. Confirmação autenticada → baixa única, tickets, outbox, Pago do provedor → nota pela outbox.
8. Tela final: senha e previsão; carrinho zera.
9. Cozinha como hoje; pronto → aviso de retirada → painel mostra a senha → atendente marca Entregue → fecha.
10. Falhas: Pix vencido solta a reserva; pago sem estoque ou conta mudada → devolução automática + alerta; cartão sem
    resposta → "incerto" por 60 min; totem reiniciado → pergunta ao servidor pela chave guardada no aparelho.

## 8. Financeiro
Iniciação, confirmação, duplicidade, recusa, incerto e devolução (só valor inteiro) já existem. Faltam: fechamento por
canal (o totem não entra no fechamento cego do operador), lançamento no financeiro dos pagamentos sem caixa e
conciliação com o extrato do provedor e do adquirente (uma construção para delivery e totem). Entrega da nota no totem:
perguntar ao contador.

## 9. Gestão
Configurações → Totens (ao lado de Estações): cadastrar, parear, revogar, pausar, "vende no totem", inatividade; ação
nova `totens.gerenciar`. Preços e catálogo: os da loja. Alerta de totem sem sinal. Histórico e relatório com origem.
Devoluções online já serve. Campanhas não existem.

## 10. Riscos e dependências
1. Cartão presencial: adquirente, modalidade e aparelho (bloqueia o cartão).
2. Pix real: acesso do Itaú (E19 parte 2).
3. Nota real: dono e contador (E20 parte 2).
4. Produção ainda não está no ar (E23).
5. Pagamento sem caixa fora do financeiro e sem conciliação.
6. Uma loja só; totem em várias lojas pediria reestruturação grande (não recomendada agora).
7. Navegador sem impressão silenciosa nem maquininha USB: talvez aplicativo nativo ou agente local. [H]
8. Contas abertas do caixa filtram `canal='loja'` (`caixa-conta.ts:350`): mostrariam pedidos do totem.
9. Não verificado: se o gatilho `caixa_recebimento_na_sessao` aceita Pago do provedor em pedido `canal='loja'` sem sessão.

## 11. Fases propostas
| Fase | Conteúdo | Depende de | Pronto quando |
|---|---|---|---|
| T0 Decisões | 0066 aprovada, hipóteses, adquirente e aparelho, contador | Responsável, dono | "ok" |
| T1 Aparelho | Cadastro, pareamento, revogação, batimento, alerta, `erp_totem`, Configurações → Totens | T0 | Testes PostgreSQL real; revisor |
| T2 Motor | Pagar antes do preparo generalizado, sem liberação, senha diária, origem nos relatórios | T1 | Idempotência e baixa única com caixa, delivery e totem simultâneos; revisor |
| T3 Tela + Pix simulado | Cardápio, carrinho, QR, senha, inatividade, recuperação | T2 | Testes de tela por toque; homologação |
| T4 Senha pronta | Painel de retirada (TV) | T3 | Homologação |
| T5 Cartão presencial | Porta + simulador + adaptador real | Adquirente | Teste na loja com o aparelho exato (RC-04) |
| T6 Financeiro | Pagamentos sem caixa no financeiro e conciliação | E30 | Totais batem com a origem |
| T7 Piloto | Nota real, ensaio na loja, "Publique tudo" | E20, E23, Itaú | Ensaio registrado |
| T8 Inteligência | Sugestões, Clube, convênio | T7 | Medido com vendas reais |

## 12. Oportunidades
Disponibilidade real na tela; venda complementar pelos grupos de adicionais e combos; "mais pedidos" de
`vendas-itens.ts`; previsão antes de pedir; senha na TV (RC-02, E34). Depois: Clube, convênio por código, carrinho
abandonado. IA: sem benefício concreto agora ("IA só para explicar e sugerir", `docs/02-arquitetura.md`).

## 13. Totem ligado à conta do app (ideia nº 21, 16/12/2026)
Possível. Resumo do adendo da 0066: QR na tela do totem (muda a cada uso, 2 min) → o celular logado no app confirma →
a sessão do totem fica ligada à conta; carrinho único no servidor, mexido e pago no totem ou no celular (o pedido segue
do totem, canal `loja`); desconto pela mesma `descontoDaConta(..., { convenio: false })` (`cliente-conta.ts:556`) mais o
do Clube, vale o maior; pontos num registro único por conta (não existe ainda: o Clube só tem regras); acompanhamento no
celular (E28). Dependências: envio real do e-mail do código, respostas do Clube, E28. Hipóteses H11 a H16.

## 14. Decisões e análises de 16 e 17/12/2026
- H1 a H10 aprovadas (16/12); H11 a H16 aprovadas (18/12).
- Totem sem app e sem CPF: modelo aprovado (H4); "Tenho o app" é opcional.
- Clube: só os sócios mudam; cada troca vale daqui para frente (adendo da 0024).
- Sorveteria com balança (ideia 22): travada pela franquia (RC-11); dois caminhos técnicos se liberar.

## Diário da frente
- 15/12/2026: auditoria entregue ao responsável (4 agentes de leitura + conferência própria). Sem código.
- 16/12/2026: "Pode registrar": ideia nº 20, decisão 0066 (proposta) e esta frente.
- 16/12/2026: pedido do totem ligado à conta do app (ideia nº 21): analisado, possível; adendo na 0066 (H11 a H16).
- 16-17/12/2026: H1 a H10 aprovadas; Clube só dos sócios, com vigência; ideia 22 (sorveteria) analisada.
- 18/12/2026: H11 a H16 aprovadas; resgate pelo preço do dia confirmado; franqueadora sem resposta por agora. Próximo: o responsável escolhe quando começar a T1 (o totem não está no roteiro E01 a E36).
- 18/12/2026: perguntado se começa a T1: "Ainda não". O totem espera o responsável dar a vez; não propor de novo antes disso.
- 22/12/2026: pedido do responsável: "montar o layout de como isso seria, da tela de descanso à página final, em HTML, fiel ao oficial". Protótipo navegável em `cerebro/frentes/totens-prototipo/prototipo.html` (editar `fonte.html` e rodar `montar.py`, que embute letras, logo e fotos do site): 15 telas (descanso, início com QR do app, celular do cliente, cardápio, personalizar, pedido, nome com teclado, pagamento, Pix, cartão, confirmado com senha, Pix vencido, pago-mas-acabou, cancelado, sem internet), painel de revisão com as hipóteses de cada tela e simulações. Paleta Espuma e Brasa, Fraunces e Figtree, cardápio e preços de 18/11/2026. Tela 1080 x 1920 em pé (tamanho do totem a confirmar com o aparelho). Nada de código do sistema. Aguarda os ajustes do responsável.
- 22/12/2026: ajuste pedido pelo responsável: tocar numa sugestão ("Combina com" e "Que tal acompanhar?") abre uma janela por baixo, por cima da tela, para acrescentar sem sair do produto que está montando; no celular o painel de revisão vira um botão "Telas e simulações". Regra para o sistema: sugestão nunca tira o cliente da tela em que está.
- 22/12/2026: protótipo também como página privada do responsável (artifact) para ver no celular e compartilhar com quem for testar: https://claude.ai/artifact/5ASc746dEoB83cS6DVFVMM (slug 21b60742-e609-43ea-b105-7226a3987cbc). A cada ajuste, atualizar a página com o `prototipo.html` novo.
- 22/12/2026: o responsável viu a tela de descanso piscando na borda. Causas: na troca de foto a que saía pulava de tamanho e as duas ficavam meio transparentes (o fundo escuro aparecia); e o botão Toque para começar tinha um brilho pulsando na borda. Corrigido: a foto nova entra por cima da que sai, sem pulo; o botão ficou sem brilho (só a mão faz um toque suave); movimento desligado para quem pede menos movimento no aparelho. Regra para o sistema: nada piscando na tela do totem.
- 22/12/2026 (2): o 1º conserto escondeu os textos do descanso (as fotos ganharam camada acima deles) e a borda seguiu piscando no celular do responsável. Corrigido: fotos numa camada própria, sempre atrás dos textos; fotos PARADAS (sem zoom: zoom dentro de moldura com canto arredondado pisca em alguns celulares); sem desfoque atrás da legenda. Conferido em 153 quadros no tamanho de celular, sem salto de brilho nas bordas. Regra para o sistema: tela de descanso sem zoom e sem efeitos de desfoque.
- 22/12/2026: tela de descanso aprovada pelo responsável ("Tela de descanso ok"). Logo em destaque sem crescer: sombra escura e macia atrás e contorno de sombra nas letras (conferido sobre as 6 fotos).
- 22/12/2026: ideia nº 26 (sobremesa agora ou depois, pelo app): possível; adendo na 0066 com H17 a H23. Ponto crítico: a conta hoje soma só o que foi enviado à cozinha e o banco aceita uma rodada não enviada por pedido.
- 22/12/2026: o responsável achou feio o fundo preto atrás da logo e pediu "algo vindo de cima na vertical, branco, até chegar na logo". Quatro estilos no protótipo (painel "Logo no descanso"), todos com a logo para fundo claro no mesmo tamanho: A bandeirola (padrão), B arco, C placa pendurada, D degradê do topo. Comparação em `cerebro/frentes/totens-prototipo/logo-alternativas.png`. Aguarda a escolha.
- 22/12/2026: o responsável escolheu a **C. Placa pendurada** (dois fios dourados descem do alto até uma placa creme com a logo para fundo claro, no mesmo tamanho). As outras três saíram do protótipo; a comparação fica em `logo-alternativas.png`. Regra para o sistema: a logo do descanso vai nessa placa.
- 22/12/2026: H17 a H23 (sobremesa agora ou depois) aprovadas pelo responsável ("Ok para tudo"). Construção só quando ele der a vez ao totem; a H23 depende do contador.
- 22/12/2026: o responsável pediu para testar a **D. Degradê do topo**. Ela voltou ao protótipo e abre por padrão; a C (placa pendurada) segue no painel "Logo no descanso" para comparar. Aguarda a escolha final.
- 22/12/2026: o responsável pediu para testar a **B. Arco**. Ela voltou e abre por padrão; C (placa) e D (degradê) seguem no painel "Logo no descanso" para comparar. Aguarda a escolha final.
- 22/12/2026: o responsável pediu o arco "mais clean, menos brusco". Agora o arco não tem borda recortada nem sombra: o creme desce do topo e se desfaz aos poucos na foto, em forma de arco. Antes e depois em `cerebro/frentes/totens-prototipo/arco-antes-depois.png`. Abre por padrão; C e D seguem no painel.
- 22/12/2026: o responsável achou o arco branco grande demais e pediu algo melhor ("use skills e a cor que achar melhor"). Com a skill de design, duas propostas sem forma grande em volta, a logo no mesmo tamanho: **E. Adesivo** (padrão: contorno creme justo no formato da logo e sombra curta) e **F. Selo de café** (círculo no café #351E17 com aro dourado #F6DD8C, logo clara). B, C e D seguem no painel. Comparação em `cerebro/frentes/totens-prototipo/logo-adesivo-selo.png`. Aguarda a escolha.
- 22/12/2026: **escolhido o E. Adesivo** pelo responsável. A logo do descanso fica no mesmo tamanho, com contorno creme justo no formato dela e sombra curta, sem forma em volta. Os outros estilos (bandeirola, arco, placa, degradê, selo) saíram do protótipo; as comparações ficam nas imagens da pasta `cerebro/frentes/totens-prototipo/`. Regra para o sistema: logo do descanso como adesivo, nada piscando.
- 22/12/2026: pergunta do responsável: quem aponta o QR do app na tela "Onde você vai comer?" ainda escolhe entre comer aqui e levar? Antes, o protótipo pulava direto para o cardápio (a escolha só aparecia no topo). Ajustado: depois de conectar, o totem volta para a mesma tela, com "Olá, Ana! Onde você vai comer?" e o quadro "Conectado ao seu app" no lugar do QR; na revisão do pedido aparece "Comer aqui · trocar para levar". Regra para o sistema: entrar pelo app nunca pula a escolha de comer aqui ou levar.
- 22/12/2026: pedido do responsável: "não faça, apenas diga o que poderia ser feito para ser algo de altíssimo padrão; estude concorrentes no Brasil todo, inclusive quem vende totens". Pesquisa em 4 frentes (fornecedores de software, hardware/pagamento/regras, redes e casos, boas práticas) e relatório em `cerebro/frentes/totens-pesquisa/reports/Totem de alto padrão no Brasil.md` (notas com fontes em `research_notes/`). Conclusão: o plano (0066) já está à frente do mercado no mais difícil (cozinha só com pagamento confirmado, devolução automática, estoque real, previsão); faltam cartão e vale-refeição no almoço, comprovante por QR, chamar atendente, acessibilidade de verdade, conferência com o extrato, alérgenos e indicadores. 16 recomendações, o que não fazer e as decisões do responsável estão no relatório. Nada construído.
- 22/12/2026: pedido do responsável: perguntas para conversar com as adquirentes. Em `cerebro/frentes/totens-pesquisa/perguntas-para-adquirentes.md`: texto de apresentação, 39 perguntas (6 eliminatórias), tabela de comparação e o que a pesquisa já sabe de Mercado Pago, Cielo, Stone, Rede e Getnet. As respostas voltam para eu conferir com a documentação.
- 22/12/2026: "Pode fazer os dois": H24 a H34 registradas na 0066 (aguardam o "ok") e protótipo com os 11 ajustes do padrão alto (feitos pelo construtor, conferidos por roteiros com captura): chamar atendente em todas as telas; janela de acessibilidade (letra maior, alto contraste, tela mais baixa, continuar no celular); tela final com QR da nota, WhatsApp/e-mail, imprimir e QR "acompanhe pelo celular"; etapas Pedido · Pagamento · Pronto; cardápio por horário (manhã, almoço com atalho, noite com almoço apagado); sugestões com água e "Não, obrigado" do tamanho de "Adicionar"; alérgenos de exemplo; repetir o último pedido (com app); cozinha cheia (simulação); talheres só no Levar. Pontos a confirmar: alérgenos e preço da água são exemplos (a cozinha confere); a sacola não foi perguntada (pode ter cobrança); "Combina com" aparece em cada produto (H31 fala em duas por pedido); de manhã o almoço aparece apagado ("Começa às 11h"). Endereço `?horario=manha|almoco|noite` simula o horário.
- 22/12/2026: H24 a H34 aprovadas pelo responsável. Todas as hipóteses do totem (H1 a H34) estão aprovadas; a construção segue esperando ele dar a vez (T1). Abertos: respostas das adquirentes (perguntas enviadas a ele), contador (nota e H23), alérgenos reais pela cozinha, sacola no Levar (respondido: sacola sempre vai, sem pergunta).
- 22/12/2026: decisão do responsável: **a sacola sempre vai** para quem leva (o totem não pergunta); **talheres e guardanapo** continuam perguntados ("Quero" / "Não preciso"). O protótipo mostra "A sacola já vai junto" ao lado da pergunta.
- 22/12/2026: o responsável pediu para tirar as recomendações do resumo do pedido. Feito no protótipo ("Que tal acompanhar?" saiu); a única sugestão do pedido é a "Combina com" do produto (ajuste da H31 registrado na 0066).
- 22/12/2026: pedido do responsável: a tela de descanso mostra só os produtos do horário, com o momento em destaque, "semelhante ao site". Feito no protótipo com os mesmos turnos do site (`apps/site/app/conteudo.ts`): manhã (Bom dia · cafeteria aberta), almoço (servido até 14h30: prato do dia e executivo), tarde (café e doces) e noite (hambúrgueres e porções). O "Horário simulado" do painel ganhou a tarde; à tarde e à noite o almoço aparece "Volta amanhã às 11h". Regra para o sistema: o descanso usa os horários de venda cadastrados (H2) e só mostra o que está à venda no momento (RC-09). Captura em `cerebro/frentes/totens-prototipo/descanso-por-horario.png`.
- 22/12/2026: a pedido do responsável ("isso para todos"), o destaque do descanso convida a conhecer, sem dar a entender que só há aqueles itens: "Manhã – Conheça nossos cafés e salgados", "Almoço – Conheça nossos pratos do dia", "Tarde – Conheça nossos cafés e doces", "Noite – Conheça nossos hambúrgueres e porções". Em letras normais, numa linha.
- 25/12/2026: o responsável pediu para pôr no cérebro tudo o que foi decidido para o **chat principal executar o totem**: vale como a vez dada à construção. Passagem completa em `cerebro/frentes/totens-passagem.md` (onde está cada coisa, decisões, fatos do sistema, 12 PRs na ordem, pendências, o que não fazer); decisão 0066 passou a "aceita"; Bloco J no roteiro.
