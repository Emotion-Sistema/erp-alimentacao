# 31/12/2026: o `entrar` dos testes de tela espera o JavaScript

- Assunto da sessão: o achado do PR 784 (uma queda do `caixa.spec.ts` no `entrar(page, "gerente")` com
  `page.waitForURL: net::ERR_ABORTED`, máquina com carga ~15).
- Branch / PR: `fix/teste-entrar-espera-js`.

## O que foi feito
- A tela de entrar e o formulário do código do aplicativo marcam `data-js="pronto"` quando o JavaScript carregou
  (`apps/gestao/app/usar-js-pronto.ts`, um efeito, que roda depois da hidratação). O `entrar` dos testes de tela espera
  essa marca antes de tocar em Entrar (e em Confirmar, no segundo fator).
- `aguardarInicio` confere o endereço até ele chegar ao início (`expect(page).toHaveURL`), em vez de esperar a navegação
  (`waitForURL`, que cai com qualquer navegação do meio do caminho interrompida).
- Teste novo `entrar-espera-js.spec.ts`: sem JavaScript, nenhuma marca e o aviso; com o JavaScript atrasado, a marca só
  aparece depois, e esperando por ela entrar funciona. Sabotagem (a marca já no HTML): os dois vermelhos.

## O que foi achado
- **O login sem JavaScript não é defeito**: é de propósito (comentário no `FormularioEntrada.tsx`). O formulário vai por POST
  para `/entrar?sem-js=1`, para a senha nunca ir no endereço, e a página diz "A página ainda não tinha terminado de carregar e
  nada foi enviado. Espere um instante e entre de novo." (teste em `apps-12b.spec.ts`). Quem entra é sempre a API de sessão,
  com o limite de tentativas. O que se perde: a pessoa digita de novo.
- **O `ERR_ABORTED` não foi reproduzido, e não há prova de que venha do toque antes do JavaScript.** Experimentos:
  - 40 logins seguidos: nada;
  - 40 com o JavaScript atrasado e o toque logo no início: só `/` ou `/entrar?sem-js=1`, nenhuma navegação abortada;
  - 30 pelo `entrar` com a CPU do navegador freada de 4 a 12 vezes: todos chegaram ao início.
- O toque antes do JavaScript leva a `/entrar?sem-js=1`, e isso daria espera esgotada (60 s), não `ERR_ABORTED` em 6 s. Com a
  espera da marca esse caminho fecha; com o `toHaveURL`, uma navegação interrompida no meio não derruba o teste se a pessoa
  chegou ao início. A causa do `ERR_ABORTED` continua aberta.

## O que ficou pendente
- 16 testes entram direto, sem o `entrar` (os de login, sem JavaScript, aparelho liberado...): não mudaram.
- A espera da marca no `entrar` não tem teste vermelho próprio: com o `page.goto` esperando o `load`, o JavaScript quase
  sempre já carregou; a espera é uma proteção.

## O que deu errado ou surpreendeu
- O `next build` dos testes falhou uma vez com "Failed to type check" sem detalhe: a máquina estava com 11,5 GB usados
  e carga 17. Rodado de novo sozinho, passou.

## Skills usadas / skill que valeria criar
- `checklist-pr`.
