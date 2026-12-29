# Plano da E34: TVs e mídia

- Data: 29/12/2026. Situação: **ESCOPO MUDADO pelo responsável em 29/12/2026 (seção logo abaixo).** O que vem depois dela é o
  plano antigo (player web), guardado para o futuro.

## Escopo novo (decisão do responsável, 29/12/2026): o vídeo do pendrive
- **O que ele disse:** as duas TVs de mídia mostram só os produtos e tocam **pelo pendrive, no USB da própria TV**, como a casa
  já faz hoje ("não dá para só colocar um pendrive e deixar algo rodando, pois já fizeram isso antes nessas TVs"). Não vai haver
  player web nem aparelho ligado no HDMI dessas TVs. A TV maior, das senhas, é **Smart TV** e usa a página `/painel` que já
  existe (decisão 0077). Depois ele corrigiu: as TVs de mídia rodam **um vídeo**, não uma apresentação de fotos.
- **O que a E34 entrega agora (PR 1, `feat/e34-pr1-pacote-pendrive`, sem migração):** em Configurações, Totens e TVs, a tela
  **"TVs de produtos (pendrive)"**. A pessoa escolhe os produtos (só os à venda agora na loja, com foto) e a ordem, a posição
  da TV (deitada 1920 x 1080 ou em pé 1080 x 1920), os segundos de cada produto (padrão 6), a passagem (esmaecer ou corte) e
  se mostra o nome e o preço da loja sobre a foto. O **vídeo é feito no navegador** (WebCodecs, H.264, 30 quadros por segundo,
  sem som e sem trilha de áudio) e baixado como MP4; depois, o passo a passo do pendrive (FAT32 ou exFAT, abrir o vídeo, ligar
  a repetição, conferir na TV na primeira vez). O servidor só entrega a lista com o preço e as fotos. Quem pode:
  **`tvs.gerenciar`** (a mesma das TVs de senhas: sócios, administrador e programador). Registro: **decisão 0080**
  (número reservado para a E34).
- **Andamento:** PR 1 juntado (#708, a3e9c46a). Os leves da 2ª revisão (N1 e N2) vão num PR pequeno
  (`fix/e34-pendrive-leves`). No escopo novo **não há outro PR de código**: o que sobra é do responsável, o teste na TV de
  verdade (copiar o vídeo, tocar em repetição nas duas TVs de produtos, conferir as cores e o volta-ao-começo) e o "ok" das
  hipóteses H1 a H6 da decisão 0080.
- **Fica para depois (se um dia quiserem):** o player web da seção 1 abaixo (biblioteca de vídeos e imagens, grupos de telas,
  playlists, agenda por faixa de horário, publicar e voltar versão, situação de cada TV), um aparelho ligado no HDMI, vídeos
  enviados pela equipe, preço ao vivo na tela e troca sozinha quando o produto acaba.
- **O trabalho do player web ficou guardado** na branch `feat/e34-midia-biblioteca` (GitHub, sem PR): biblioteca de mídia com a
  migração **0184** (vídeos e imagens no banco, em pedaços, tetos de 50 MB e 2 GB), as ações `midia.editar` e `midia.publicar`
  e as rotas `/api/midia`. **Sem teste, para o futuro**; o número 0184 terá de ser revisto se um dia for retomada.
- 29/12/2026: o responsável respondeu as perguntas 2 e 7 (seção "Respostas do responsável (29/12)", antes da seção 4). A
  pergunta 1 continua aberta.
- Pedido: `docs/03-roteiro-de-fases.md` (E34: "piloto em duas telas"). Requisito: RC-02 (central de mídia e TVs) e RC-04
  (equipamentos: "tela e player dedicado por tela, 2 no piloto"; fixos em rede cabeada sempre que possível).
- Decisões que valem aqui: **0077** (a porta da TV de retirada: pareamento, cookie e limite), **0066** (totem e o app que
  serve a TV), **0022** e **0052** (fotos no banco, refeitas e sem metadados; rascunho, versão e publicação do CMS),
  **0055** (autorização de imagem das pessoas), **0003** (PostgreSQL como única dependência de dados).

## O que já existe e será reaproveitado
- **A TV de retirada está pronta e ligada ao sistema** (decisão 0077 e adendos): pareamento por código de uso único
  gerado na gestão, cookie próprio `__Host-erp_tv`, revogação na hora, limite por TV, função estreita `painel_fila` que só
  devolve a fila de senhas, tela de parear `/painel/parear` no app do totem e a tela "TVs de senhas" em Configurações →
  "Totens e TVs" (ação `tvs.gerenciar`: sócios, administrador e programador). Ela continua como está: a E34 não mexe nela.
- **Molde de foto:** conferida pelos bytes, refeita em WebP sem localização, guardada no banco (0022, 0052).
- **Molde de publicação:** rascunho, versão imutável, editor x publicador, histórico e agendamento (CMS do site, 0052).
- **Autorização de imagem** de cada funcionário (0055): foto ou vídeo com pessoa da equipe só com ela.

## 1. O que a E34 entrega (em palavras simples)
1. Uma **biblioteca de mídia** na gestão: enviar vídeos e imagens autorizados, com miniatura, duração, orientação (deitada
   ou em pé) e validade.
2. **Grupos de telas** (salão, cafeteria e outros), cada TV com nome e código, pareada do mesmo jeito seguro da TV de
   retirada.
3. **Playlists** com ordem e duração de cada item, e **agenda por faixa de horário** (por exemplo, café da manhã de manhã,
   lanches à noite).
4. **Publicar** com rascunho, histórico de quem publicou e **voltar para a versão anterior** com um toque.
5. A TV **baixa tudo antes de mostrar** e guarda no próprio aparelho: se a internet cair, continua passando o que já
   baixou; campanha vencida **não** aparece.
6. **Situação de cada TV** na gestão: última conexão, versão publicada, versão baixada e a que está passando; aviso
   "TV sem sinal".
7. **Piloto com duas TVs**, com o roteiro do teste no equipamento real (parear, publicar, reiniciar, tirar a internet,
   deixar a campanha vencer, voltar a internet).

**Fica de fora da E34** (é a "Evolução" do RC-02, para depois do piloto):
- Preço vindo do cadastro na tela, troca automática de campanha quando o produto acaba, layouts com QR Code.
- Vídeos sincronizados entre TVs, uma imagem dividida entre várias TVs (video wall), ligar e desligar a TV pelo sistema.
- Aprovação em duas etapas.
- Senhas e vídeo na mesma TV (o RC-02 pede tela promocional separada do painel de retirada; ver pergunta 4).
- Converter vídeo no servidor (o RC-02 proíbe): o vídeo já vem no formato certo.
- Medir atenção do público ou aumento de venda (o RC-02: player passando prova reprodução, não atenção).

## 2. Os PRs, na ordem
| # | PR (branch) | O que faz | Revisor? |
|---|---|---|---|
| 1 | `feat/e34-midia-biblioteca` | Decisão nova; migração da biblioteca (arquivo em pedaços no banco, H1), miniatura, duração, orientação, validade, "tenho autorização de uso" com autor; envio conferido pelos bytes, imagem refeita (molde 0022), vídeo sem conversão (H2), tetos de tamanho; ações novas (H5) | **Sim** (migração, envio de arquivo, permissão) |
| 2 | `feat/e34-tv-de-midia` | A TV de mídia como aparelho pareado no molde da 0077 (H3), com grupo; função estreita que entrega à TV **só** a programação publicada do grupo dela; o token da TV de mídia não abre a fila de senhas, nem o totem, e vice-versa | **Sim** (migração, permissão, superfície pública) |
| 3 | `feat/e34-playlists-e-agenda` | Playlists (ordem, duração), agenda por dia e faixa de horário, validade; rascunho, publicar (versão imutável), histórico e voltar à versão anterior (molde do CMS) | **Sim** (migração, permissão) |
| 4 | `feat/e34-player` | A página da TV de mídia no app do totem (H4): baixa tudo antes, guarda no aparelho, troca de versão sem tela preta, segue sem internet, não mostra vencida; os arquivos servidos à TV com limite e cache que não muda | **Sim** (superfície pública) |
| 5 | `feat/e34-situacao-das-tvs` | Cada TV de mídia conta, a cada poucos minutos, a versão baixada e a que está passando (H6); "última conexão" e aviso "TV sem sinal" | **Sim** (migração, rota da TV) |
| 6 | `feat/e34-telas-da-midia` | Telas da gestão no visual Balcão (skill `tela-da-gestao`): biblioteca, playlists, agenda, publicar, situação das TVs; grupos em Configurações → "Totens e TVs" | Não (a permissão já é conferida no servidor) |
| 7 | `docs/e34-piloto` | O roteiro do piloto no equipamento real (critério do RC-02) e o registro do resultado; só vale a combinação de TV, aparelho e rede testada de fato | Não (só documento) |

### 🤖 Plano de modelos (para o "ok")
- PR 1 a PR 5 (banco, arquivos, pareamento, rotas públicas): **Opus 5.6** na regra e na segurança, com o `revisor`; o
  desenho do player (PR 4) em 5.5 com a parte de cache e segurança em 5.6.
- PR 6 e PR 7 (telas e roteiro): **Opus 5.5**.

## 3. Hipóteses (cada uma com a recomendação)
- **H1 Onde ficam os arquivos.** O RC-02 pede "armazenamento próprio para mídia"; a decisão 0003 diz que o PostgreSQL é a
  única dependência de dados. Opções:
  - (a) **No PostgreSQL, em pedaços**, com teto por arquivo e no total; entra no backup sozinho, sem serviço novo.
  - (b) Numa pasta do servidor com backup próprio (pede mudar a decisão de backup, 0049).
  - (c) Num serviço de arquivos na nuvem (pago, pede chave e "confirmação específica").
  **Recomendo (a) no piloto**, com teto de **50 MB por vídeo** e **2 GB no total** (números para o "ok"), e reavaliar
  depois do piloto. Como cada TV baixa cada arquivo **uma vez só** por versão e guarda, o servidor não transmite vídeo o
  tempo todo (o que o RC-02 proíbe).
- **H2 Formatos aceitos:** imagem JPEG, PNG ou WebP (refeita em WebP, como as fotos); vídeo **MP4**, sem conversão,
  conferido pelos primeiros bytes, com a duração lida do próprio arquivo. Qual codificação de vídeo o aparelho da TV
  toca **não é presumida**: fica para o teste do piloto (pergunta 1). **Recomendo:** assim; o PR 1 só aceita o que o teste
  provar.
- **H3 A TV de mídia é um aparelho pareado no molde da 0077**, com o mesmo código de 10 caracteres, a mesma revogação e o
  mesmo limite por IP no pareamento, mas com **tipo próprio** ("mídia"): o token dela só abre a programação do grupo dela.
  **Recomendo:** reaproveitar as tabelas da TV (`painel_tv`) com uma coluna de tipo, porque as duas são telas públicas na
  parede que não mostram dado interno; a função de cada tipo confere o tipo antes de responder (a TV de senhas continua
  sem ver mídia e a de mídia sem ver senhas). Se o revisor preferir, tabelas à parte, como a 0077 fez com o totem.
- **H4 O player é uma página do próprio ERP, no app que já serve a TV de retirada** (o app do totem), aberta em modo
  quiosque num aparelho dedicado (RC-02), nunca o navegador da Smart TV. **Recomendo:** assim (o pareamento, o cookie e o
  limite já estão lá).
- **H5 Quem faz o quê:** montar a biblioteca e as playlists: ação nova `midia.editar` (sócios, administrador, gerente,
  programador); publicar, voltar versão e cuidar das TVs de mídia: ação nova `midia.publicar` (sócios, administrador,
  programador), como o site (`site.editar` e `site.publicar`, 0052). **Recomendo:** assim.
- **H6 A TV de mídia avisa que está viva a cada 2 minutos** (versão baixada, versão passando), numa rota própria com
  limite; "TV sem sinal" depois de **10 minutos** sem aviso, para quem cuida das TVs, uma vez por queda. A TV de senhas
  continua sem esse aviso (0077 deixou de fora). **Recomendo:** assim.
- **H7 Validade e relógio:** a TV confere a validade pela hora do servidor da última conversa mais o tempo que passou no
  relógio que só anda para a frente (como o "TV desligada" da 0077, H6); sem internet por mais de 24 horas, ela para tudo
  o que tem validade e passa só o que não vence. **Recomendo:** assim.
- **H8 Conteúdo autorizado:** todo arquivo pede a marca "tenho autorização de uso" (quem marcou e quando); arquivo com
  pessoa da equipe pede a autorização de imagem dela (0055); retirada a autorização, o arquivo sai das TVs na próxima
  conversa. **Recomendo:** assim.
- **H9 Nada se apaga:** arquivo tirado fica inativo; versão antiga fica no histórico (RC-17).
- **H10 Sem som: (ajustada pela resposta "SEM som")** os vídeos passam sem som. A opção de marcar um grupo "com som" sai
  da E34.

## Respostas do responsável (29/12)
- **Onde ficam as TVs:** no **salão**, onde há mais mesas. São **3 TVs no total: 1 de senhas e 2 de mídia**. A principal e
  maior mostra as **senhas** (é a TV de retirada da decisão 0077, que já existe). As outras duas (as do piloto de mídia)
  podem ficar **em pé ou deitadas** (a orientação de cada arquivo da biblioteca, item 1 da seção 1, atende os dois casos).
- **Vídeos:** **SEM som**. H10 ajustada.
- **Qual aparelho vai em cada TV:** ele perguntou "Como assim?". A pergunta 1 **continua aberta**; o coordenador vai
  explicar as opções a ele.

## 4. Perguntas
(2 e 7 respondidas em 29/12; ver acima. A 1 continua aberta.)
**Para o responsável** (não presumir compatibilidade de equipamento):
1. Qual aparelho vai ligado a cada TV (TV box, mini computador ou outro)? É o mesmo tipo do aparelho da TV de retirada?
   Ele abre um navegador em modo quiosque sem apagar os dados ao reiniciar (o mesmo cuidado do totem)?
2. Onde ficam as duas TVs do piloto (salão, cafeteria, fachada)? Elas ficam em pé ou deitadas?
3. As TVs terão cabo de rede ou só wi-fi? (O RC-04 recomenda cabo nos aparelhos fixos.)
4. Quer, um dia, senhas e vídeo na mesma TV (tela dividida)? O RC-02 pede telas separadas no piloto.
5. Quem vai montar e publicar os vídeos (H5)? O gerente (não sócio) pode publicar, ou só montar?
6. Os vídeos de comida já existem? De onde vêm (feitos pela casa, por agência, do fornecedor)? Têm autorização de uso?
7. Vídeo com som ou sem som (H10)?
8. Tamanho e quantidade esperados: quantos vídeos, de quantos segundos? (Para confirmar os tetos da H1.)

**Para o técnico de equipamentos** (no dia do piloto): o aparelho escolhido toca o MP4 enviado, guarda os arquivos depois
de reiniciar e volta sozinho para a página quando a energia volta.

## 5. Dependências
- **Decisão 0077 (TV de retirada):** a E34 parte dela (pareamento, cookie, limite, telas em "Totens e TVs") e não muda o
  que já funciona.
- **E30, E31, E32, E33:** **nenhuma** dependência; a E34 pode ser construída em qualquer ordem em relação a elas, mas o
  roteiro a põe depois (bloco I, complementos).
- **Equipamento real:** o critério de aceite do RC-02 só é cumprido na loja, com a TV, o aparelho e a rede de verdade. A
  sessão na nuvem não alcança os equipamentos da loja: o teste final é do responsável (ou do técnico), pelo roteiro do PR 7.
- **Decisão 0003:** se a resposta à H1 for (b) ou (c), nasce uma decisão nova antes do PR 1.
