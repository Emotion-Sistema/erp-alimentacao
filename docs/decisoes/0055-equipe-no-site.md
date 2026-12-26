# 0055: equipe no site, com autorização de imagem (E25.6)

- Data: 10/12/2026
- Status: aceita (construída na `feat/e25-6-equipe`; hipóteses H1 a H7 a confirmar com o responsável)
- Assunto da sessão: E25.6, equipe no site emotionjf.com.br (RC-07 §3.4 e §7)
- Complementa: decisões 0052 e 0054 (painel do site), 0011 (matriz), 0042 (layout)

## Contexto
- Pedido do responsável (18/11/2026, RC-07 §3.4): todos os funcionários no site, ligados ao cadastro de funcionários
  (ninguém digita a equipe duas vezes); quem é desligado sai do site no mesmo dia, sozinho.
- Nome e imagem de funcionário são dados pessoais: a pessoa só aparece depois de assinar a autorização de uso de imagem
  (modelo validado pelo jurídico ou pelo contador da empresa), pode retirar quando quiser, e o sistema guarda quem
  autorizou, quando e qual texto. Quem não autorizar não aparece (nem sem foto).
- O modelo da autorização **ainda não chegou** (RC-07, "falta"). Nada de texto jurídico inventado: o texto que vem com o
  sistema é marcado PROVISÓRIO.

## Decisão
1. **Migração 0072, tudo só de acréscimo (RC-17)**, com gatilho que recusa UPDATE, DELETE e TRUNCATE nas 4 tabelas:
   - `equipe_modelo_autorizacao`: o texto da autorização em versões (`provisorio`, autor, hora). A versão 1 vem com o
     sistema e é **provisória**.
   - `equipe_foto`: as fotos da equipe, **separadas da biblioteca do site** (nenhuma página do painel usa a foto de uma
     pessoa sem a autorização dela). WebP refeito pelo servidor, sem EXIF nem GPS, como as fotos do site.
   - `equipe_autorizacao`: o cartão que a pessoa autorizou (nome de exibição, função, foto), o texto que ela assinou
     (versão do modelo), o dia em que assinou, quem registrou e quando. Vale a mais nova de cada pessoa.
   - `equipe_autorizacao_retirada`: retirada pela pessoa, pela gestão ou **sozinha** (sem autor) no desligamento ou
     quando a pessoa fica sem cargo na loja do site.
2. **Sai do site na hora.** Gatilhos no cadastro: desligar o funcionário retira a autorização na mesma transação
   (motivo "desligamento"); ficar sem cargo na loja do site (tirar o último cargo ou trocar de unidade) também retira
   (motivo "sem_cargo"). A visão ainda confere, a cada leitura, que a pessoa está ativa e tem cargo na loja do site.
   Readmitido ou com o cargo devolvido, só volta com autorização nova (o cartão antigo não volta sozinho).
   **Corrida entre registrar e desligar (revisão):** a gravação da autorização trava a linha do funcionário (FOR SHARE)
   e confere dentro da mesma transação; um gatilho `BEFORE INSERT` em `equipe_autorizacao` confere de novo no banco e
   recusa pessoa inativa ou sem cargo na loja. Desligamento que já começou: a gravação espera e é recusada. Desligamento
   que começa depois: espera a gravação e o gatilho dele retira a autorização nova. O mesmo vale para tirar o cargo.
   **Data da assinatura:** igual ou depois do dia em que a versão do texto assinado foi criada (o servidor e o gatilho
   conferem). Retirar ou desligar: o cartão sai na próxima leitura do site (até 30 s) e a **foto deixa de ser
   servida no pedido seguinte** (o site não guarda a foto da equipe na memória; o navegador guarda no máximo 1 hora, e
   o ETag passa pela mesma conferência).
3. **Só o que a pessoa autorizou vai ao site.** O papel `erp_site` lê só duas visões novas: `vitrine_equipe` (nome de
   exibição, função, código, largura e altura da foto) e `vitrine_equipe_foto` (a foto de quem está no site). Sem id,
   nome do cadastro, sobrenome, login, cargo, datas ou quem registrou. Nenhuma função nova para o papel do site.
4. **No site:** seção "Nossa equipe" em Quem somos (só aparece com alguém autorizado), por função e nome; a foto em
   `/equipe-foto/<código>` (cache de 1 hora, 404 para quem saiu, 503 com o banco fora), dentro do limite de pedidos.
5. **Na gestão:** "Equipe no site" (`/site/equipe`, grupo Cardápio; lista padrão). Aba Pessoas: os funcionários ativos
   da loja (do cadastro) com a situação no site (no site, sem autorização, fora do site); a gaveta da pessoa mostra o
   cartão no ar, o texto que ela assina, o registro da autorização (nome de exibição, função, foto, dia da assinatura e
   a marca "a pessoa leu e assinou este texto"), "Tirar do site" (pedido da pessoa ou da gestão) e o histórico. Aba
   Texto da autorização: versão nova do texto, com a marca "validado pelo jurídico ou pelo contador".
6. **Texto provisório.** Fora de produção, só avisa (para poder testar). **Em produção, autorização nova com o texto
   provisório é recusada**: só com o modelo validado. Quem já assinou continua ligado ao texto que assinou.
7. **Permissão nova `equipe.site`** (registrar e retirar a autorização, mudar o texto, ver as fotos na gestão). Rotas:
   `GET /api/site/equipe`, `POST /api/site/equipe/autorizacao`, `POST /api/site/equipe/retirar`,
   `POST /api/site/equipe/modelo`, `GET /api/site/equipe/foto` (todas na matriz da API). A permissão é conferida antes
   de ler o corpo (a foto vem junto).

### Hipóteses (a confirmar com o responsável)
- **H1** Quem cuida da equipe no site (`equipe.site`): sócios e administrador (os mesmos que publicam o site), porque é
  dado pessoal. O gerente (não sócio) não.
- **H2** A pessoa assina a autorização em papel (ou como o jurídico disser); a gestão registra no sistema o dia da
  assinatura e marca que ela leu e assinou aquele texto. A cópia assinada fica guardada pela empresa.
- **H3** O cartão vai ao site na hora em que a autorização é registrada (registrar já é a aprovação de quem publica).
  "A pessoa propõe a frase e o prato pelo aplicativo dela" (RC-07) fica para depois.
- **H4** Só nome de exibição, função e foto (o que a regra da E25.6 manda). Setor, "desde quando", frase e prato
  preferido (RC-07) ficam para depois, com autorização que os inclua.
- **H5** Foto obrigatória no cartão (a pessoa autoriza a imagem); cartão novo pode manter a foto anterior.
- **H6** Ordem no site: por função e, dentro dela, por nome.
- **H7** Tirar todos os cargos da pessoa na loja do site também tira do site (ela não está mais na casa).

### Limites conhecidos
- **Foto igual em duas pessoas:** a foto é guardada uma vez só (pelo resumo do arquivo). Se duas pessoas usarem
  exatamente o mesmo arquivo, a foto continua sendo servida enquanto uma delas estiver no site, mesmo que a outra tenha
  saído (o cartão da que saiu some; só o endereço da foto continua respondendo).
- **O cartão pode levar até 30 s para sair:** o site guarda a leitura do painel na memória por até 30 s
  (`VITRINE_CACHE_SEGUNDOS`). A foto para de sair no pedido seguinte (sem memória no site); o navegador de quem já
  abriu guarda a foto por até 1 hora.

### Reversão da migração 0072
`0072_equipe_no_site.down.sql` é **só para desenvolvimento e teste**: apaga as autorizações, as fotos da equipe e o
histórico. Em homologação ou produção não se roda; voltar atrás lá é uma migração nova que desliga o uso, sem apagar
nada (skill `migracao-segura`).

## Adendo (26/12/2026): o contador externo não vai ao site (migração 0142)
Pergunta na página de andamento: o contador aparece na página "Equipe" do site? Resposta do responsável (26/12/2026):
**"Tirar".** O contador é de uma empresa terceirizada contratada, não é funcionário (decisão 0041, item 9).
- **No site:** a visão `equipe_no_site` (a base de `vitrine_equipe` e `vitrine_equipe_foto`) deixa de fora quem tem o cargo de
  contador valendo, em qualquer unidade, com ou sem outro cargo (dado antigo). O cartão e a foto saem juntos. O site guarda a
  lista na memória por até 30 s (`VITRINE_CACHE_SEGUNDOS`), então a mudança aparece em até 30 s; a foto para no pedido
  seguinte (sem memória no site). Mas o navegador de quem já viu a página pode guardar a foto por até 1 hora
  (`Cache-Control: private, max-age=3600`, como antes para quem sai do site). O site não exporta a lista para nenhum outro lugar (sem página estática, sem arquivo).
- **Na gestão:** a lista "Equipe no site" não mostra a pessoa com cargo de contador (em qualquer unidade), e registrar a autorização dele é recusado com a frase "O
  contador é de uma empresa contratada, não é da equipe: não vai ao site." O gatilho do banco recusa também (segunda trava).
- **Nada é apagado (RC-17):** uma autorização registrada antes, de quem depois virou contador, continua gravada, sem
  retirada; só não vai ao site. Se o cargo de contador sair e a pessoa tiver outro cargo na loja do site, **a autorização
  antiga volta a valer sozinha** e o cartão volta ao site (sem registro novo; revisão do PR 563, L3, anotado sem mudar o
  comportamento).
- Sem coluna nova, sem função nova e sem mudança de permissão. A volta da 0142 devolve a visão e o gatilho da 0072.
- Testes (PostgreSQL real): `packages/dominio/testes/site-equipe.teste.ts` (bloco "o contador externo não vai ao site":
  a pessoa com cargo de contador, na loja do site ou em outra unidade, não sai na lista do site nem na foto; todos os
  outros cargos continuam saindo; a gestão não lista nem registra; o banco recusa direto, e a recusa dele vira a frase do
  contador) e `packages/banco/testes/migracao-0142.teste.ts` (ida, volta e ida). Cada
  parte foi sabotada (a visão sem o filtro, o gatilho sem a conferência, o domínio sem o filtro e sem a recusa) e o teste
  ficou vermelho.

## Alternativas descartadas
- **Usar a biblioteca de fotos do site para a equipe:** qualquer página do painel poderia usar a foto de uma pessoa sem
  a autorização dela, e retirar a autorização não tiraria a foto dessas páginas.
- **Cartão digitado à parte do cadastro:** o pedido é "ninguém digita a equipe duas vezes" e o desligamento tem de tirar
  sozinho.
- **Retirar no desligamento só pela visão (sem gatilho):** readmitir a pessoa faria o cartão antigo voltar sem
  autorização nova; o gatilho deixa a retirada registrada (motivo "desligamento").
- **Guardar a foto da equipe na memória do site (como as fotos do painel):** a foto continuaria saindo por alguns
  minutos depois da retirada.

## Consequências
- A equipe entra no site sem programador, com histórico e prova da autorização; sai sozinha no desligamento.
- Falta o modelo do jurídico ou do contador para usar em produção (👉 do responsável).
- Mudar o que o cartão mostra (ex.: setor, frase) exige autorização que cubra o campo novo e um texto novo do modelo.

## Critério de aceite e evidência
- Testes contra PostgreSQL real: `packages/dominio/testes/site-equipe.teste.ts` (permissão cargo por cargo; texto
  provisório da migração; só nome, função e foto WebP sem EXIF para o `erp_site`, sem nada do cadastro; recusas;
  retirada, cartão novo, desligamento pelo gatilho, readmissão sem volta, cargo tirado e devolvido sem volta, troca de
  unidade; corrida entre registrar e desligar (o registro espera a trava e é recusado; os dois juntos, várias vezes,
  nunca deixam desligado no site); gatilho recusa direto no banco; assinatura antes do texto; produção barra o provisório;
  texto novo vira versão e a autorização antiga fica ligada ao texto assinado; tabelas imutáveis; `erp_site` sem acesso
  às tabelas) e `apps/site/testes/equipe.teste.ts` (Quem somos com o cartão e sem dado interno; foto com cache de 1 hora
  e 304; desligou ou retirou, cartão e foto saem, também com o ETag antigo; endereço estranho e banco fora). Rotas na
  matriz da API; rota da foto no limite de pedidos.
- Telas: `apps/gestao/testes-tela/site-equipe.spec.ts` (gestão e site em 390, 1280 e 1440, claro e escuro; registrar,
  aparecer no site, tirar e sumir), mais `site-cms-completo.spec.ts`, `site-cms.spec.ts`, `cascas.spec.ts` e
  `site.spec.ts`. `infra/homologacao/ensaio-local.sh` confere que o site lê a equipe só pela visão.
