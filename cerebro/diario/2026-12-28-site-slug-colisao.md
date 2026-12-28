# 2026-12-28: colisão de endereço (slug) no site

- Assunto: pendência do PR 394 ("o site tem a mesma colisão em `vitrine_foto`"). Branch `fix/site-slug-colisao`.
- Causa: a 0052 dá o endereço `site_slug(nome)` e, se dois nomes dão o mesmo, "-2", "-3" pela ordem de cadastro. O "-2"
  pode cair no endereço limpo de outro nome ("Xås" vira o segundo "xas", "xas-2"; "Xas 2" é "xas-2"). Foto, preço, página
  e medição do site procuram pelo endereço: um mostrava o do outro, e a foto de um deles dava 404 (visto no teste com a
  correção desligada).
- Correção (migração 0172, só troca a definição de `site_categoria_publica` e `site_produto_publico`): o endereço de antes
  é calculado igual; só quando se repete, o cadastro mais antigo fica com ele e o mais novo ganha `--2`. O `site_slug`
  nunca gera `--`, então não bate com outro; o id não aparece. A foto do site exige exatamente uma linha. A regra do
  painel (`REGRA_DO_ENDERECO_DO_CARDAPIO`) aceita `--`.
- Endereços que mudam: só os que hoje colidem. O índice de nome único (`nome_de_unidade`) barra quase todo nome parecido;
  sobra só nome com "å" ou "ý" (ela não troca essas letras, o `site_slug` troca). Na prática deve ser nenhum; a consulta
  para conferir na homologação e na produção está no PR.
- Testes: `migracao-0172.teste.ts` (antes colide, depois só o mais novo muda, fotos certas, volta e ida),
  `apps/site/testes/endereco-unico.teste.ts` (foto e página de cada um); 0096 e `fotos-api` da loja ajustados (a colisão
  de antes não existe mais depois da 0172). Sabotagem: sem a correção, os dois ficam vermelhos.
