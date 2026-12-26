# Pendências do jurídico: tudo num lugar só

- Montado em: 25/12/2026, a partir do que já estava escrito no repositório (dossiês de `docs/juridico/`, decisões,
  cérebro e página de andamento). **Nada aqui é regra jurídica nova** nem artigo de lei: cada item é uma pergunta que já
  existia, com a fonte.
- Decisão do responsável (22/12/2026): **um arquivo só, enviado ao jurídico no fim do sistema** (`docs/juridico/LEIA-ME.md`).
  Este índice junta as perguntas dos dossiês e as que estavam soltas nas decisões. Os textos completos (aceites,
  regulamento, tabela de dados) continuam nos dossiês, que geram o PDF (`node docs/juridico/<pasta>/gerar.js`).
- Como ler cada item: **Pergunta** (resumo; o texto inteiro está no dossiê), **Por que importa**, **O que o sistema faz
  hoje** e **Fonte**.
- Situação: o PDF do Clube já foi enviado ao jurídico como prévia (22/12/2026, `cerebro/para-voce-fazer.md`). Todos os
  textos para o cliente seguem marcados como provisórios.

## Já respondido

| # | Assunto | Resposta | Quem e quando | Fonte |
|---|---|---|---|---|
| R1 | H79 do Clube: quem apaga a conta e cria outra com o mesmo CPF ganha de novo a cortesia de aniversário e as boas-vindas no mesmo ano (a exclusão a pedido apaga o CPF) | **Aceito assim**: "ok e já aceito pelo jurídico"; nada é guardado para comparar depois | Responsável, com o aval do jurídico, 24/12/2026 | 0072 H79; `cerebro/00-estado-atual.md` (24/12, fim da tarde) |
| R2 | P10 antiga dos prêmios (o aceite e os membros atuais) | Saiu do dossiê: o sistema ainda é teste, os membros de teste não aceitam de novo (H75) | Responsável, 24/12/2026 | 0072, revisão do PR 398, item 4; 0072 H75 |

Atenção: duas respostas são exigidas **antes do lançamento** do Clube: J4.4 (reaceite de quem entrou com aceite antigo)
e a H35 (J1.4 e J4.2, quem saiu do Clube). Fonte: 0072 "Pendências" (revisão do PR 401, item 5).

## J1. Clube E-MOTION: aceites, regulamento e dados (`docs/juridico/clube/`, perguntas 1 a 24)

Por que importa, para toda esta parte: o Clube guarda CPF, nascimento, endereço e alergias (dado sensível) e só vai ao
ar com os textos revisados (0072 H12). Fonte geral: dossiê `docs/juridico/clube/`, seção 6; 0072 H12, H31, H35, H44.

| # | Pergunta (resumo) | Por que importa | Hoje | Fonte |
|---|---|---|---|---|
| J1.1 | Base legal para os sócios verem a lista de membros e o relatório de cada um (consentimento, legítimo interesse, contrato, outra)? Muda o texto? | Sem base legal certa, a consulta dos sócios é ilegal | Base: o aceite do Clube | clube, pergunta 1 |
| J1.2 | O carrinho sem compra pode ficar no mesmo aceite, ou precisa de aceite separado e opcional? | É coleta nova | No mesmo aceite; guardado 6 meses | clube, pergunta 2 |
| J1.3 | O trecho "O que os sócios da E-MOTION veem" é claro sobre finalidade, quem vê e por quanto tempo? | Transparência ao cliente | Texto provisório | clube, pergunta 3 |
| J1.4 | Quem sai do Clube e mantém a conta pode continuar no relatório dos sócios, identificado, com a marca "saiu"? Por quanto tempo? Que endereço mostrar? (H35) | Conflita com "sair apaga o cadastro do Clube" | Sair apaga o cadastro do Clube; a conta fica | clube, pergunta 4; 0072 H35 |
| J1.5 | O aceite próprio das alergias (destacado, opcional, com versão, data e hora) atende ao consentimento para dado sensível? | Alergia é dado de saúde | Aceite próprio, provisório | clube, pergunta 5 |
| J1.6 | Mostrar as alergias como alerta no pedido precisa ser dito de outro jeito? Que cuidados de acesso da equipe? | A equipe vê o alerta | Só o alerta, sem lista de clientes | clube, pergunta 6 |
| J1.7 | Pedido para outra pessoa: pode haver campo para a alergia dela só naquele pedido? Precisa de consentimento de quem? E o pedido misto? | Dado de terceiro | Nada da outra pessoa é guardado | clube, pergunta 7 |
| J1.8 | "O alerta ajuda, mas não substitui a minha atenção" basta diante do Código de Defesa do Consumidor? Que texto para traços e contaminação cruzada? | Responsabilidade da casa | Frase provisória | clube, pergunta 8 |
| J1.9 | Os prazos de guarda (carrinhos 6 meses, relatório enquanto a conta existir, pedidos e aceites) estão adequados? | Guardar demais ou de menos | Esses prazos | clube, pergunta 9 |
| J1.10 | Depois de apagar a conta ficam aceites, eventos, marca de membro e vendas, só com um número de conta: isso não identifica a pessoa? Os aceites podem ficar como prova? | Exclusão a pedido | Fica só o número da conta | clube, pergunta 10 |
| J1.11 | A empresa precisa de encarregado de dados (DPO)? Quem e como aparece? | Obrigação da LGPD | Nenhum indicado | clube, pergunta 11 |
| J1.12 | Prazo e formato para responder a pedido de cópia, correção ou exclusão por outro canal (e-mail, balcão)? | Direito do titular | A loja resolve à mão | clube, pergunta 12; 0072 "Pendências" (ferramenta do encarregado) |
| J1.13 | Pode guardar o resumo do CPF depois da saída, para dar as boas-vindas uma vez só? Por quanto tempo? | Brecha de cadastro repetido | Nada do CPF fica depois da saída | clube, pergunta 13; ver J3.1 |
| J1.14 | Mudança desfavorável das regras (desconto menor, validade menor, prêmio mais caro) precisa de aviso prévio? Quantos dias e por qual meio? | Os sócios mudam as regras a qualquer hora | Vale dali para frente, publicada no app | clube, pergunta 14 |
| J1.15 | Os pontos podem vencer? Precisa avisar antes? Reduzir a validade atinge os já ganhos? | Regra dos pontos | Validade dos sócios; aviso pronto e desligado | clube, pergunta 15; ver J2.3 e J5.4 |
| J1.16 | "Pontos usados num pedido devolvido não voltam", "saldo negativo" e "pontos não são dinheiro" valem diante do CDC e do arrependimento na compra pela internet? | Devolução e arrependimento | Regras assim (0072 H17) | clube, pergunta 16 |
| J1.17 | O que o regulamento deve prever para CPF de outra pessoa, fraude e fim do Clube? | Proteção da casa e do cliente | Nada previsto além do texto atual | clube, pergunta 17 |
| J1.18 | Ofertas escolhidas pelo que a pessoa compra (sem alergias) cabem no aceite das ofertas? Cada notificação precisa do jeito de desligar? | Ofertas personalizadas | Aceite das ofertas separado | clube, pergunta 18 |
| J1.19 | Basta conferir os 18 anos pela data informada? E se descobrir depois um menor? O menor sem o Clube exige cuidado? | Idade mínima | Confere só a data informada | clube, pergunta 19 |
| J1.20 | Exigir CPF para entrar no Clube (um CPF por conta) é proporcional? | Dado obrigatório | CPF obrigatório | clube, pergunta 20 |
| J1.21 | Caixa não marcada, com versão, data e hora, serve de prova? Pode mostrar resumo com "Ler o texto completo"? | Prova do aceite | Assim | clube, pergunta 21 |
| J1.22 | O que a política de privacidade do site precisa ganhar por causa do Clube (dados, finalidades, alergias, serviços de CEP, e-mail, pagamento e hospedagem, prazos)? | Política hoje não fala do Clube | Política provisória | clube, pergunta 22; RC-21 "Pendências" ("jurídico ou contador") |
| J1.23 | É preciso dizer que o programador pode ter acesso técnico? Como? | Quem vê os dados | O texto diz "os sócios" | clube, pergunta 23 |
| J1.24 | O aceite da conta comum ("nada vai para propaganda") precisa mudar com as ofertas e o relatório dos sócios? | Coerência entre os aceites | Texto de 2026-12-10 | clube, pergunta 24; ver J6.1 |

## J2. Pontos do Clube (`docs/juridico/clube-pontos/`, P1 a P6)

Por que importa, para toda esta parte: os pontos têm valor para o cliente; as regras aparecem no app. As perguntas 14 a
17 de J1 continuam valendo. Fonte geral: dossiê `clube-pontos`; 0072 parte 3 (H36 a H43).

| # | Pergunta (resumo) | Por que importa | Hoje | Fonte |
|---|---|---|---|---|
| J2.1 | "Você ganha N pontos a cada R$ 1,00 pago em produtos..." deixa claro que conta depois do desconto, sem entrega e sem a parte do convênio, e que funcionário membro também ganha? | Base do ganho | Assim (H36) | clube-pontos P1 |
| J2.2 | Pedido devolvido depois de os pontos vencerem tira só o que não venceu: a redação está boa? | Devolução | Texto 2026-12-22b (H40) | clube-pontos P2 |
| J2.3 | Validade de 1 a 36 meses, a nova só para os pontos novos: responde à pergunta 15? Há prazo mínimo? | Validade | Assim (H38) | clube-pontos P3 |
| J2.4 | As regras dentro do app bastam, ou o regulamento precisa de endereço público com as versões anteriores? | Acesso às regras | Só no app | clube-pontos P4 |
| J2.5 | Extrato zerado e ligado só a um número de conta depois da exclusão: não identifica? Pode ficar como registro de valor? | Exclusão a pedido | Assim | clube-pontos P5 |
| J2.6 | Pagamento confirmado depois de a pessoa sair do Clube: os pontos entram e ficam parados. Algum cuidado a mais? | Caso de borda | Entram e ficam parados | clube-pontos P6 |

## J3. Prêmios e presentes (`docs/juridico/clube-premios/`, P1 a P15)

Por que importa, para toda esta parte: prêmio e presente mexem com dinheiro do cliente e com dados para evitar cadastro
repetido. Fonte geral: dossiê `clube-premios`; 0072 partes 4, 5b, 5e e 6a; migração 0115.

| # | Pergunta (resumo) | Por que importa | Hoje | Fonte |
|---|---|---|---|---|
| J3.1 | Pode guardar, depois da saída, só um resumo (código que não volta ao dado) do CPF, nascimento, endereço e telefone, para pegar cadastro repetido? Por quanto tempo? Que frase no aceite? Sai também na exclusão a pedido? | Quem sai e volta com outra conta ganha as boas-vindas de novo | Compara só com quem está no Clube; nada fica depois da saída (H44) | clube-premios P1; 0072 H44 |
| J3.2 | As frases dos presentes (boas-vindas, aniversário, sentimos sua falta) bastam como regra? Precisa avisar antes de desligar ou mudar? | Os sócios mudam os números | Frases com os números dos sócios | clube-premios P2 |
| J3.3 | Aumentar o preço em pontos de um prêmio pede aviso prévio ou transição? | Preço muda a qualquer hora | Vale o do "Pagar" | clube-premios P3 |
| J3.4 | Pontos usados não voltam no pedido cancelado ou devolvido, mesmo por falha da loja? Precisa de exceção? | Devolução por culpa da loja | Não voltam (decisão do responsável) | clube-premios P4 |
| J3.5 | Troca desfeita quando o grupo de pontos venceu no meio: dizer no regulamento ou dar dias a mais? | Caso de minutos | Voltam e vencem em seguida (H50) | clube-premios P5 |
| J3.6 | O texto de que o prêmio não entra no desconto do Clube, de funcionário nem de convênio está claro? | Não acumula | Assim | clube-premios P6 |
| J3.7 | Presente de aniversário (semana do aniversário, cortesia pedida uma vez por ano, 29/02 em 28/02): o texto está claro? Algum cuidado a mais? | Data informada pela pessoa | Assim (H55, H60) | clube-premios P7 |
| J3.8 | Comparar com CPF, nascimento, endereço e telefone de quem já é membro: o aceite antigo basta ou os membros atuais aceitam de novo? Base legal para guardar quem espera conferência (até 30 dias)? | Prevenção de fraude | Compara; espera 30 dias (H67) | clube-premios P8 |
| J3.9 | O gerente ver o nome da outra conta, a frase única ao cliente sem o motivo, e o histórico das coincidências guardado para sempre: são aceitáveis? Precisa de prazo? | Dado de duas pessoas | Assim | clube-premios P9 |
| J3.10 | Tirar do Clube pela reconferência sem avisar: aceitável? Avisar depois? Como contestar? Os pontos parados podem voltar? | Medida contra o cliente | O gerente tira; o cliente não recebe mensagem | clube-premios P10; `cerebro/para-voce-fazer.md` ("reconferência", 23/12) |
| J3.11 | Alergias no pedido ("para mim" ou "para outra pessoa"), escolha apagada 30 dias depois; cópia dos dados em "Sua conta": prazo, conteúdo e formato atendem? Precisa confirmar identidade antes da cópia com CPF? | Dado sensível e direito de acesso | Assim (parte 5a) | clube-premios P11 |
| J3.12 | Clube na mesa e no balcão (código de 6 números, primeiro nome e alerta à equipe): o aceite das alergias cobre o alerta na comanda e na cozinha? As regras estão claras? | Novo lugar de uso | Assim (partes 5b e 5c) | clube-premios P12 |
| J3.13 | Presente de desconto em produto (1 unidade, até uma data, não soma com o Clube): o texto está claro? Encerrar antes da data pede aviso? | Quem não usou perde | Assim (parte 6a) | clube-premios P13 |
| J3.14 | Clube no QR Code da mesa (desconto e pontos só nos itens de cada membro): os aceites cobrem? Fica claro numa mesa com várias pessoas? | Novo canal | Assim (parte 5e) | clube-premios P14 |
| J3.15 | Presente de desconto no QR da mesa: quando o desconto do Clube (ou um desconto maior do caixa, ou o convênio) passa o do presente, vale o maior, e o presente já usado **não volta**. O aviso do texto basta, ou é melhor devolver o presente? | O cliente pode sentir que perdeu o presente | Vale o maior; o presente usado não volta; o texto das regras avisa | clube-premios P15; migração 0115 (PR 427) |

## J4. A aba dos sócios do Clube (`docs/juridico/clube-socios/`, P1 a P7)

Por que importa, para toda esta parte: os sócios e o programador veem dados de membros identificados. Fonte geral:
dossiê `clube-socios`; 0072 parte 7 (H25, H28 a H31, H35).

| # | Pergunta (resumo) | Por que importa | Hoje | Fonte |
|---|---|---|---|---|
| J4.1 | O consentimento no aceite basta como base para a consulta dos sócios, ou é melhor outra? A frase está clara? | Base legal | Aceite 2026-12-24b (H31) | clube-socios P1; ver J1.1 |
| J4.2 | Quem saiu continua na consulta com a marca "Saiu" e os dados da conta: pode? Por quanto tempo? (H35) | Mesma dúvida de J1.4 | Enquanto a conta existir | clube-socios P2; 0072 H35 |
| J4.3 | Carrinhos sem compra por 6 meses só para a consulta: o aceite basta? Precisa de aceite separado ou de apagar só os carrinhos? | Coleta nova | 6 meses (H28) | clube-socios P3 |
| J4.4 | No lançamento, quem entrou com aceites antigos precisa aceitar a versão nova? E quem não aceitar? | Antes do lançamento | Sem reaceite agora (teste, H75) | clube-socios P4; 0072 H31 |
| J4.5 | O programador ver a aba e o registro de cada abertura bastam como controle? | Quem vê | Cada abertura vai para a auditoria (H30, H81) | clube-socios P5 |
| J4.6 | Mostrar só as compras feitas enquanto a pessoa estava no Clube está certo, ou pode mostrar todas? | Escopo da consulta | Só as do período no Clube | clube-socios P6 |
| J4.7 | "Comandas do Clube" (hora, quem digitou, mesa, desconto com o nome do funcionário, valor, pontos): o aceite cobre? O nome do funcionário pode aparecer aos sócios? | Dado do cliente e da equipe | Assim (parte 5c) | clube-socios P7 |

## J5. Campanhas do Clube por notificação (`docs/juridico/clube-campanhas/`, P1 a P5)

Por que importa, para toda esta parte: mandar oferta exige aceite e jeito fácil de parar. Fonte geral: dossiê
`clube-campanhas`; 0072 parte 6b.

| # | Pergunta (resumo) | Por que importa | Hoje | Fonte |
|---|---|---|---|---|
| J5.1 | O aceite novo das ofertas basta, inclusive escolhendo quem recebe pelo mês do aniversário e pelo tempo sem pedir? | Ofertas segmentadas | Aceite das ofertas 2026-12-24 | clube-campanhas P1 |
| J5.2 | O botão de parar na notificação atende à lei? No iPhone, basta a página de descadastro? | Descadastro | Assim | clube-campanhas P2 |
| J5.3 | Uma campanha por pessoa a cada 24 horas e só com a casa aberta bastam? Há horário proibido? | Limite | Assim | clube-campanhas P3 |
| J5.4 | O aviso de pontos perto de vencer (7 dias antes) é serviço (para todos) ou oferta (só quem aceitou)? Responde à pergunta 15? | Liga ou não o aviso | Pronto e desligado | clube-campanhas P4; ver J1.15 |
| J5.5 | Quem aceitou a versão anterior das ofertas precisa aceitar a nova antes da primeira campanha? | Lançamento | Sem reaceite agora | clube-campanhas P5 |

## J6. Fora do Clube

**J6.1. Aceite da conta da loja online** (versão 2026-12-10).
- Pergunta: o texto do aceite da conta está adequado?
- Por que importa: todo cliente da loja aceita esse texto.
- Hoje: provisório, "a revisar com o jurídico".
- Fonte: 0053 H12; RC-21 §6. Ver J1.24.

**J6.2. Política de privacidade e termos do site.**
- Pergunta: os textos de `/privacidade` e `/termos` estão adequados, incluindo a medição de visitas sem cookie (E25.7) e
  os avisos no celular (o endereço do servidor de push e as chaves do aparelho guardados só enquanto o link do pedido
  vale)?
- Por que importa: são os textos legais públicos do site e da loja.
- Hoje: privacidade com selo de provisório; os avisos no celular ainda não estão citados ("anotado para a revisão do
  texto"); termos "o Claude rascunha, o cliente valida: falta".
- Fonte: RC-07 estrutura do site ("Privacidade e termos"); RC-07 site institucional §3.8; 0056 item 5; 0071
  "Consequências"; 0053 (link da política). Ver J1.22.

**J6.3. Modelo de autorização de uso de imagem e nome dos funcionários** (site e redes).
- Pergunta: qual o texto da autorização que o funcionário assina?
- Por que importa: sem ela, ninguém da equipe aparece no site.
- Hoje: o modelo não chegou; quem não autorizou não aparece.
- Fonte: 0055 "Contexto" e "Pendências" ("modelo validado pelo jurídico ou pelo contador"); `cerebro/para-voce-fazer.md`
  ("Pedir ao jurídico ou ao contador da empresa um modelo de autorização de uso de imagem").

**J6.4. Serviço de mapa para o tempo de rota das entregas.**
- Pergunta: mandar o endereço do cliente a um serviço de mapa (envio a terceiro) pede o quê?
- Por que importa: qualquer serviço de mapa recebe o endereço do cliente.
- Hoje: nenhum serviço de mapa (H15 aberta: "mapa fica para depois"); só o tempo fixo por bairro.
- Fonte: 0073 seção 3 ("antes de ligar, perguntar ao jurídico (LGPD, envio a terceiro)"); 0073 H15.

**J6.5. Prazos de guarda fora do Clube** (pedidos; dados das pessoas do convênio depois do fim do acordo).
- Pergunta: por quanto tempo guardar e quando apagar de vez?
- Por que importa: nada se apaga hoje (RC-17), salvo a exclusão a pedido.
- Hoje: as fontes mandam decidir "com o contador" (e "com o cliente"); está também no arquivo do contador (C4 e K3).
- Fonte: RC-17 "Privacidade e guarda"; 0047 H7.

**J6.6. Telefone embaralhado de quem não pagou na entrega** (decidido pelo responsável em 28/12/2026, opção B; construído na migração 0143, decisão 0053; a pergunta ao jurídico continua).
- Pergunta: depois que a pessoa apaga a conta, podemos guardar uma versão embaralhada do telefone, só dos pedidos de "pagar
  na entrega" com problema ainda não resolvido, para continuar suspendendo quem tenta de novo com o mesmo telefone? Pode ficar
  sem prazo final? Precisa constar na política de privacidade? O que o jurídico precisa saber:
  - **é um pseudônimo** (continua dado pessoal pela LGPD), não um dado anônimo;
  - **a empresa, com a chave, consegue voltar ao número**: os celulares do Brasil são poucos, e quem tem a chave das
    entregas e uma cópia da tabela (ou do backup) acha o número testando todos;
  - **fica guardado sem prazo final** enquanto o problema não for resolvido (só sai quando o pedido é pago, perdoado por um
    sócio, cancelado sem culpa do cliente ou decidido pelos sócios que não suspende).
- Por que importa: é um dado pessoal que fica depois da exclusão a pedido (LGPD).
- Hoje: construído na migração 0143 (PR 569), à espera da resposta do jurídico.
- Fonte: 0053, "O contato dos pedidos online depois da exclusão e do prazo", "Riscos e o que fica para depois".

## Lista para marcar (o responsável marca conforme o jurídico responde)

- [ ] J1.1 a J1.24 (Clube: aceites, regulamento e dados)
- [ ] J2.1 a J2.6 (pontos)
- [ ] J3.1 a J3.15 (prêmios e presentes; J3.15 é a mais recente)
- [ ] J4.1 a J4.7 (aba dos sócios; **J4.2 e J4.4 antes do lançamento**)
- [ ] J5.1 a J5.5 (campanhas)
- [ ] J6.1 Aceite da conta da loja
- [ ] J6.2 Privacidade e termos do site
- [ ] J6.3 Autorização de uso de imagem
- [ ] J6.4 Serviço de mapa
- [ ] J6.5 Prazos de guarda fora do Clube
- [ ] J6.6 Telefone embaralhado de quem não pagou na entrega (depois da exclusão da conta)

## Pontos que não batem entre as fontes (para o responsável ver; nada foi decidido)
1. **H79 do Clube:** a 0072 e `cerebro/00-estado-atual.md` (24/12, fim da tarde) dizem "aceita, com o aval do
   jurídico"; `cerebro/para-voce-fazer.md` (item de 24/12) e um trecho mais antigo do estado atual ainda a mostram aberta.
   (A H79 da decisão 0073 é outro assunto: o "outro motivo" do pagar na entrega vai aos sócios.)
2. **Número de perguntas dos dossiês:** `docs/juridico/LEIA-ME.md` e as "Pendências" da 0072 dizem `clube-socios` P1 a
   P6 e `clube-premios` P1 a P9; os dossiês têm P1 a P7 e P1 a P15.
3. **Forma do arquivo final:** na página de andamento, o responsável respondeu (22/12) "Prepare em PDF e me envie por
   favor. Algo Completo!"; a regra registrada é enviar o arquivo único só no fim do sistema.
