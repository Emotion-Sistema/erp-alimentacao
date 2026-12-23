# 2026-12-23: Clube parte 4 juntado e backup ligado (parte c)

- Assunto da sessão: fechar o Clube parte 4 e os PRs do dia; continua o diário `2026-12-23-guia-e-pessoas-de-teste.md`.
- Branch / PR: PRs 385, 393, 389, 391, 392 e 390 juntados; na parte d, 394 e 396.

## O que foi pedido
Terminar a revisão do Clube parte 4, juntar os PRs prontos e ligar o backup da homologação.

## O que foi feito
- PR 385 (S12 Clube parte 4, migração 0095) juntado em d427db4; o revisor aprovou na 3ª rodada. Rodada 2: (A) o
  cancelamento grava os vencimentos antes do estorno, e a troca e o estorno só usam lote não vencido; (B) a conta dos
  lotes ficou quase linear (5000 lotes: ler de 1,5 s para cerca de 40 ms), com teste de teto e de equivalência em 300
  extratos.
- PR 393 (ajustes pós-385) juntado em 6cfe0a8: `clube_pontos_algum_vencido` no teste da 0095; `saldoParaTrocar` com a
  cópia `algumLoteVencido` (o `erp_loja` não tem EXECUTE na função), comparada com a função por um teste.
- PRs 389 (`erp pessoas-de-teste`), 391 (respostas do `backup ligar`), 392 (estrela dos favoritos) e 390 (cérebro)
  juntados.
- Backup contínuo ligado na homologação (Backblaze B2, US East); kit guardado pelo responsável.
- Guia de testes publicado como página privada "Guia de testes" (scripts só na área temporária, fora do repositório).

## O que foi decidido (e por quê)
- H59 (coordenador): cancelar o pedido que deu as boas-vindas desfaz o presente, que volta a ficar disponível.
- Valor de referência dos prêmios: só quem tem `clube.gerenciar` vê.
- Ordem: "Fotos na loja" (muda a 0051 H13), depois E29 Entregas, depois o Portão 3. Clube partes 5, 6 e 7 depois.

## O que ficou pendente
- Dar EXECUTE ao `erp_loja` e tirar a cópia do SQL: mudança de permissão, para decidir depois.
- Investigar o 1º backup completo: 22 min para 58 MB.
- H44 a H59 e H1 a H12 da 0049 esperam o "ok".

## O que deu errado ou surpreendeu
- O CI do 385 ficou vermelho: testes do Clube usavam a mesma loja do teste `loja-pagamento`. Agora cada arquivo cria a
  sua loja.

## 👉 Ficou para o responsável
Rodar `erp pessoas-de-teste` e mandar a foto da tabela; autenticador em teste.administrador, teste.socio.gerente e
teste.programador; H44 a H59; avisos num Android real (A1); usar o guia; mensagens C1 (fiscal) e C2 (Pix); domínio (B2).

## Skills usadas / skill que valeria criar
`encerrar-sessao` (modo compactar).

## Parte d: fotos na loja e ajustes do Clube
- PR 394 (fotos na loja) juntado em d4f3815, 2ª rodada do revisor. Migração 0096, visão `loja_foto` pelo id do produto
  (o slug colidia: "Xås" e "Xas 2"). Rota `/api/loja/foto/<id>`; limite e memória de fotos compartilhados com o site em
  `packages/dominio`.
- H44 a H59 respondidas e aplicadas no PR 396 (141afde, 2ª rodada do revisor, migração 0097): conferência de cadastro
  repetido pelo gerente, `clube_entrada_conferir` como única porta de entrada, aceite 2026-12-23, R$ proibido, aniversário
  na semana (29/02 recebe em 28/02). Jurídico: P1 reescrita, P8 e P9 novas.
- Surpresa: mudar o texto de um aceite agora pede versão nova no código e migração que troque `clube_versao_do_aceite`.
- Pendente: colisão de slug no site (`vitrine_foto`; muda endereços, avisar antes); cópia da memória de fotos em
  `conteudo-do-site.ts`; miniatura (regra nova, precisa do "ok"); H60 a H72; reconferência ao trocar endereço ou telefone.
- Próximo: E29 Entregas, depois o Portão 3.
- 👉 Novos: responder a reconferência e H60 a H72; testar as fotos da loja na homologação.
