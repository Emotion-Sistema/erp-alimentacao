# Agenda das sugestões aprovadas (memória entre chats)

**Aprovadas todas pelo responsável em 18/11/2026, na ordem abaixo.** Pedido dele: o Claude tem que
saber e lembrar sozinho quando cada uma entra, em qualquer chat. Por isso:
- o hook de início de sessão mostra as linhas **pendentes** desta tabela em todo chat novo;
- `docs/03-roteiro-de-fases.md` marca cada sugestão na etapa em que ela entra;
- a skill `encerrar-sessao` confere esta agenda ao fim de cada assunto.

**Regra:** ao **começar** a etapa do gatilho, a sugestão entra no plano da etapa (ou num PR logo
depois) e é avisada ao responsável na mensagem do plano. Ao **terminar**, a linha passa para
"feita" com o PR. Nunca pular em silêncio: se não der para fazer, escrever aqui o motivo e a nova
etapa, e avisar o responsável.

Detalhe de cada uma: `docs/requisitos/RC-07-sugestoes-no-dia-a-dia.md`.

| Ordem | # | Sugestão | Gatilho (quando entra) | Situação |
|---|---|---|---|---|
| 1 | S4 | Perfil da empresa no Google | Já: é tarefa do responsável (👉); o lembrete "atualize no Google" entra com o CMS (E25.5) | pendente |
| 2 | S2 | "Hoje no almoço" | E25.5 (CMS completo) | pendente |
| 2 | S7 | Agenda de eventos | E25.5 (CMS completo) | pendente |
| 3 | S3 | Cardápio impresso em PDF | Logo depois da E25 (precisa da foto no produto) | pendente |
| 3 | S10 | Proposta em PDF para empresas | Logo depois da E25.3 (Para empresas) | pendente |
| 4 | S1 | Alergênicos calculados da ficha | Logo depois da E08 (fichas técnicas) | **feita** em 24/11/2026 (PR 127, migração 0020, decisão 0026). Lista inicial e "quem marca" a confirmar com o responsável e um nutricionista. Falta, junto do cardápio público (site/delivery): mostrar os selos lá com `alergenicosDoProduto` e o aviso ao gerente de prato "em conferência" |
| 5 | S5 | Cardápio por QR Code na mesa | **Absorvida pela ideia nº 11 (RC-20)**: a comanda pela mesa e a geração dos QR pelo mapa de mesas entraram na E13 (04/12/2026) | feito |
| 5 | S6 | Reserva de mesa e do espaço | Logo depois da E17 | pendente |
| 5 | S8 | QR Code de avaliação no recibo | Logo depois da E17 (e S4 feito) | pendente |
| 6 | S12 | Clube E-MOTION (pontos) | **Antecipado e ampliado pela ideia nº 12 (RC-21):** conta do cliente na E26; Clube (desconto pelo app, pontos, presentes) logo depois da E26 | pendente |
| 7 | S9 | Convênio de almoço para empresas | Logo depois da E21 (financeiro); reaproveita o desconto de funcionário da E17 | feito (E21 parte 4, PR 285, decisão 0047) |
| 8 | S11 | Vale-presente | Depois da E27 (pagamento online) e com o contador | pendente |
| 8 | S13 | Tempo de espera no site | Depois da E16 e de algumas semanas de dados reais | pendente |

### Possibilidades do site P1 a P12 (aprovadas todas em 05/12/2026; detalhe em `docs/requisitos/RC-07-estrutura-do-site.md` seção 6)
| # | Possibilidade | Gatilho (quando entra) | Situação |
|---|---|---|---|
| P1 | Mais pedidos da semana (sem números) | E25.2 | pendente |
| P2 | "Combina com" no produto e no carrinho | E25.2 (site) e E26 (carrinho) | pendente |
| P3 | Ingredientes do prato (só nomes) | E25.2 | pendente |
| P4 | Horário especial de feriado no site e lembrete do Google | E25.2 | pendente |
| P5 | "Cozinha fecha em 40 min" | E25.2 | pendente |
| P6 | Selo "Imagem ilustrativa" nas fotos com IA | E25.2 | pendente |
| P7 | Letra grande e alto contraste no site | E25.1 | pendente |
| P8 | Prévia com foto ao compartilhar no WhatsApp | E25.1 | pendente |
| P9 | Páginas dos serviços pensadas para o Google | E25.3 | pendente |
| P10 | Orçamento que avisa data em cima da hora | E25.3 | pendente |
| P11 | Cardápio da semana do almoço corporativo | E25.5 (com o S2) | pendente |
| P12 | QR Code do site no balcão e nas embalagens | E25.2 (QR do cardápio) | pendente |

### Desperdício por vencimento x dinheiro perdido (ideia nº 15, aprovadas todas em 25/11/2026)
Base já pronta na E09: perda com motivo "Venceu", relatório de perdas em R$ (custo médio), lotes com
validade, vencido bloqueado sozinho. Não mexe no RC-01; cada item é só leitura ou aviso.

| # | Sugestão | Gatilho (quando entra) | Situação |
|---|---|---|---|
| D1 | Dinheiro em risco: R$ que vence em 3 e 7 dias, por área e item (lote x custo médio), no painel do estoque e no resumo do dia | **E10**, num PR próprio depois das regras de reposição, junto do aviso "lote perto do vencimento" (RC-09) | **feita** em 26/11/2026 (PR da branch feat/e10-desperdicio; migração 0029) |
| D7 | Lembrete de vencido bloqueado há X dias sem perda registrada (uma vez por lote, para quem cuida da área) | **E10**, mesmo PR do D1 | **feita** em 26/11/2026 (PR da branch feat/e10-desperdicio; migração 0029) |
| D4a | Alerta na entrada quando a validade recebida for curta (dias mínimos por item, opcional) | **E10**, mesmo PR do D1 | **feita** em 26/11/2026 (PR da branch feat/e10-desperdicio; migração 0029) |
| D2 | Ao avisar "perto do vencimento", mostrar os pratos que usam o ingrediente (fichas técnicas) e sugerir prato do dia/promoção (sugestão, nunca automático) | Logo depois da E10 (precisa do aviso D1); a promoção usa o simulador do RC-16 | pendente |
| D3 | Compra ajustada: item com perda por "Venceu" frequente tem a sugestão da lista de compras reduzida e aviso de embalagem menor (o responsável aprova) | Na lista de compras (frente LC3), com algumas semanas de dados reais | pendente |
| D4b | Desperdício por fornecedor (perda por vencimento e validade média na entrega) | Calculadora "Desperdício" do RC-16 | pendente |
| D5 | Meta mensal de desperdício: perda ÷ compras, mês a mês, aviso ao gestor ao passar da meta | Calculadora "Desperdício" do RC-16 | pendente |
| D6 | Sobra de produção ("Sobra descartada") x produzido no dia, sugerindo produzir menos | Depois da E14 (produção) e de algumas semanas de vendas reais | pendente |


## Para a E11 (anotado na E09, 25/11/2026)
- ✔ (E11 parte 1, 03/12/2026) A mensagem "Sem saldo" do envio do pedido não diz quanto há para quem não é da gestão (`mostrarSaldo`).
- ✔ (29/12/2026, migração 0179) Contagem não aceita `chave` (toque duplo em "Começar a contar" só é barrado pela tela).
- ✔ (29/12/2026, menos o formulário "Produzir") E09 relatórios (revisão do PR 137, menores): mostrar na tela/CSV a quantidade aplicada quando a falta foi limitada pelo que havia; teste com falta limitada; teste do corte de 2.000 linhas com totais; teste da recusa do valor por área para cargo com uma área só. Formulário "Produzir" fora do teste de ajuda nos campos (precisa de preparo com ficha).


- (25/11/2026, revisor do PR 146) Estoque: atualizar a decisão 0027 (itens de recontagem) com a regra do envio lançado depois de contar. Risco antigo, dentro do item 14 da 0027: transferência dentro da área, perda ou entrada lançada depois da contagem, mas ocorrida antes, gera ajuste em dobro; avaliar pedir recontagem para qualquer movimento no item/local depois de contar. Aviso de envio pendente há muito tempo e mostrar na contagem os itens pulados por envio pendente.

## Para a E13 (anotado na frente visual-limpo, 25/11/2026, revisor do PR 152)
- As telas Mesas, Novo pedido e Produção já existem no visual do protótipo (PR 152): a E13 liga nelas, sem refazer a tela.
- ✔ `GET /api/cardapio` já traz a situação calculada (E12, PR 186): a E13 usa `situacao` e `voltaAs`.
- Taxa de serviço (resposta de 25/11/2026): a casa NÃO cobra; criar configuração para ligar/desligar e a porcentagem
  (quem pode mudar: decidir com a matriz), gravada no pedido. Hoje `SERVICO_PORCENTO = 0` em `cardapio-comum.ts`.
- Comanda: tamanhos e adicionais, tipo Mesa/Balcão/Retirada/Delivery, "Guardar sem enviar", observação por item.
- Mesas: estado vem dos pedidos abertos; tempo na mesa, lista de espera e as 6 ideias do salão (ideias-do-cliente).
- Acessibilidade: teste de Escape/foco no popup da mesa (foco inicial antes do conteúdo existir), aria-current do
  botão grande "Novo pedido" no celular, `aria-label` em span da comanda, alvo de 44 px no link "Escolher a mesa".
- Foto do produto: liberada para quem lança pedido (`pedidos.lancar`), 25/11/2026.

## Da E13 parte 3 (revisor, 04/12/2026)
- Página da mesa: foto e alérgenos dos itens (hoje só nome e preço).
- ~~E14/E16: mostrar ao cliente da mesa as etapas do preparo.~~ Feito na E16 (04/12/2026).
- E17: dividir a conta por cliente da mesa (ordem "Cliente N" já gravada) e derrubar o celular quando a conta for paga.
- Segurança: papel do banco só da loja (hoje a loja usa `erp_app`, que alcança todas as tabelas), com acesso só às tabelas da mesa e do pedido.
- ~~Chamado pela mesa: limitar a um aviso por celular a cada poucos minutos (hoje trocar o motivo gera aviso novo).~~ Feito no G4 (29/12/2026, 2 minutos, H-G4-2 da 0034).

## Da E14 (revisor, 04/12/2026)
- Ajustar pela tela (sem programação) os limites das cores e o tempo do aviso de pedido parado.
- E15: "Peguei" do atendente e aviso de pronto ao atendente.
- Página do QR da mesa: mostrar a etapa do preparo (a comanda do atendente já mostra).
- Conferir se o limite de requisições cobre as rotas do tablet (`/api/estacao/producao*`).
- Teste de volume da produção usa `ALTER TABLE ... DISABLE TRIGGER` numa transação: se aparecer lentidão intermitente na suíte, criar os dados antigos de outro jeito.

## Da E16 (revisor, 04/12/2026)
- Cafeteria: "estes itens antes" e "iniciar em X min" para terminar junto com a cozinha.
- Delivery (RC-08): pausar a loja online quando a fila passar do limite; somar o deslocamento na previsão.
- S13: tempo de espera no site, depois de semanas de dados reais.
- Tablet: a fila de cada tela mostra no máximo 200 tickets (`filaDaEstacao`); se a casa passar disso num dia, rever.
- Previsão: item do próprio pedido já em preparo ainda conta a fila dos outros (pelo lado seguro); refinar se a casa achar a previsão alta.

## Fila técnica da coordenação (29/12/2026)
- S3/S4 segurança da loja (depois de 709 e 715): INSERT por coluna, sem escolher o `id` (nada de OVERRIDING SYSTEM VALUE), em todas
  as tabelas que `erp_loja`, `erp_totem` e `erp_site` inserem; `loja_pedido` colado em delivery da equipe; consumo conforme
  a ficha; A5/A6 (estoque direto).
- Preço com escolha obrigatória nos cartões da loja online e do totem (`menorPreco`), depois do 696.
