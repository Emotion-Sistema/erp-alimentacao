# Homologação: como preparar o servidor (uma vez só)

O servidor de testes é a VPS da Hostinger (IP 187.53.114.38). Depois deste preparo, cada
mudança aprovada na `main` aparece sozinha no endereço de testes, em 5 a 15 minutos.
Desenho e motivos: `docs/decisoes/0014-homologacao-na-vps.md`.

## 👉 Passo a passo do responsável
1. Abra o painel da Hostinger → **VPS** → seu servidor → **Terminal do navegador**
   (ou "Browser terminal"). Entre como `root`, se ele pedir.
2. Copie a **linha única** de `infra/homologacao/colar-no-terminal.txt` (o Claude manda no
   chat; ela começa com `echo ERP`) e cole no terminal. Aperte Enter. Se aparecer
   "command not found" logo no começo, é normal: são sinais que o terminal acrescenta.
   Só cole quando o Claude avisar que a versão de testes já foi marcada no GitHub.
3. O terminal mostra uma linha que começa com `ssh-ed25519`. Ela **não é segredo**.
   Copie essa linha inteira.
4. No GitHub, abra o repositório → **Settings** → **Deploy keys** → **Add deploy key**.
   - Title: `homologacao`
   - Key: cole a linha
   - **NÃO** marque "Allow write access"
   - Clique em **Add key**
5. Volte ao terminal e aperte Enter. A primeira montagem leva de 5 a 15 minutos.
6. Ele pergunta um e-mail para os avisos do certificado HTTPS (pode apertar Enter para
   pular). No fim, o terminal pergunta o nome da empresa, da loja, o seu nome, o seu login e a sua
   senha. A senha não aparece na tela enquanto você digita.
7. Abra `https://gestao.187-53-114-38.sslip.io` e entre com o seu login. No primeiro acesso,
   configure o código no aplicativo autenticador do celular (Google Authenticator,
   Microsoft Authenticator ou outro).
8. Avise o Claude no chat: "homologação pronta" (ou mande o que apareceu, se deu erro).

## Endereços da homologação
| Endereço | O quê |
|---|---|
| `https://gestao.187-53-114-38.sslip.io` | Gestão (aplicativos por função) |
| `https://loja.187-53-114-38.sslip.io` | Loja online e comanda pela mesa (QR Code) |
| `https://site.187-53-114-38.sslip.io` | Site institucional |
| `https://totem.187-53-114-38.sslip.io` | Totem de autoatendimento (decisão 0066). Por enquanto com **dados de exemplo** (marca na tela): nada é real |
| `https://treino.187-53-114-38.sslip.io` | Ambiente de treino, quando ligado (`erp treino ligar`) |

Endereço novo (como o do totem) chega sozinho com a versão que o traz: o atualizador cria a senha que faltar no
`segredos/erp.env`, monta e sobe. Não precisa fazer nada no servidor.

Se a versão com o totem falhar e o atualizador voltar para uma versão sem ele: a volta sobe só `gestao loja site worker
caddy`, no compose da versão anterior e com `--remove-orphans`, então o contêiner do totem sai e o resto volta inteiro (sem
"no such service"). Numa versão que já tem o totem, ele volta junto pelo Caddy (`depends_on`). O `ensaio-atualizador.sh`
ensaia essa volta a cada PR (passo 0b).

## Comandos no servidor (se o Claude pedir)
| Comando | Para quê |
|---|---|
| `erp situacao` | Versão no ar e o que está rodando |
| `erp registros` | Últimas mensagens da atualização e dos aplicativos |
| `erp atualizar` | Buscar a versão nova agora, sem esperar o minuto |
| `erp atualizar --de-novo` | Tentar de novo uma versão que tinha falhado |
| `erp ssh-senha ligar` | Voltar a aceitar a senha do root no SSH (o padrão é só chave; mostra no fim como ficou) |
| `erp ssh-senha desligar` | SSH de novo só com chave |
| `erp zerar-segundo-fator <login>` | Zerar o segundo fator (o aplicativo autenticador) de alguém que perdeu o celular e não tem outro sócio investidor nem o programador para zerar pela tela (H6 da decisão 0011; o programador zera pela tela desde 19/12/2026). Ex.: `erp zerar-segundo-fator maria.silva`. As sessões abertas da pessoa caem, fica na auditoria e todos os sócios investidores recebem um aviso urgente no sino. No próximo acesso, ela configura o autenticador de novo. Só o nome de usuário (não a matrícula) |
| `erp liberar-aparelho <login>` | Quando "Exigir aparelho liberado" está ligado e ninguém tem mais um aparelho liberado (celular perdido, todos revogados; H6 da decisão 0075): mostra um código de 10 minutos, em nome de quem pode liberar (sócio, administrador ou programador), que libera UM aparelho. Ex.: `erp liberar-aparelho maria.silva`. No aparelho, abra a gestão e digite o código no campo do código de liberação da tela de entrada (ou em `/liberar-aparelho`). Fica na auditoria e os sócios recebem um aviso urgente no sino. Só o nome de usuário (não a matrícula) |
| `erp pessoas-de-teste` | Cria uma pessoa de teste por cargo (menos o sócio investidor, que é você), no modelo "Teste cozinheira" / `teste.cozinheira`. Pergunta a senha de todos (pelo menos 10 caracteres; você digita duas vezes e ela não aparece na tela nem fica escrita em lugar nenhum); ninguém precisa trocá-la no primeiro acesso. Quem já existe com o mesmo usuário não é duplicado: ganha essa senha e o cargo, se faltar (as sessões abertas caem; nome e matrícula ficam). Cozinheira e auxiliar de cozinha ganham o código do tablet. Sócio gerente, administrador e programador configuram o autenticador no primeiro acesso (entre logo com eles); o programador de teste começa na quarentena de 24 h. CPF fictício, auditoria, aviso aos sócios investidores quando mexe no programador; nada é apagado. Pode rodar de novo. Só mexe em usuários que começam com `teste.`. Recusa na produção. No fim mostra a tabela: nome, usuário, cargo, matrícula, código da cozinha e o que aconteceu (regra: decisão 0011, H6) |
| `erp treino ligar \| zerar \| atualizar \| desligar \| situacao` | Ambiente de treino ao lado da homologação, com banco próprio (E24, decisão 0050; passo a passo em `docs/treinamento/servidor.md`) |

## O que fica no servidor
`/opt/erp/codigo` (código), `/opt/erp/segredos` (senhas do banco e chave do segundo fator,
geradas lá, só root), `/opt/erp/copias` (cópia do banco antes de cada atualização, as 10
últimas), `/opt/erp/estado` (versão no ar). Com o treino ligado: `/opt/erp/segredos/treino.env` (senhas do treino),
`/opt/erp/treino/progresso.json` (quem já fez o roteiro) e `/opt/erp/caddy/sites/treino.caddy` (endereços do treino).

## Como o atualizador se troca (decisão 0067)
O atualizador (`/opt/erp/bin/atualizar.sh`) também muda de uma versão para outra. Quando chega uma versão nova
(já conferido que ela está na main e vem depois da que está no ar), ele **passa a vez ao atualizador da versão nova
antes de implantar**: é o novo que cria as senhas novas, monta, migra e troca a versão. Por isso uma versão que exige
uma senha nova no `erp.env` não trava mais a homologação (foi o que a prendeu em 93bf440 de 10/12 a 16/12/2026).
- O atualizador instalado em `/opt/erp/bin` só é trocado quando a versão nova sobe; o anterior fica em
  `/opt/erp/bin/atualizar.sh.anterior`. O comando `erp` (`/usr/local/bin/erp`) também só é trocado nessa hora, mas
  sem cópia do anterior (ele é refeito a cada versão que sobe).
- Nas mensagens (`erp registros`): "passo a vez para ele antes de implantar" é a troca; "erro de sintaxe; sigo com o
  atualizador atual" quer dizer que o novo veio quebrado e o atual implantou sozinho; "saiu com erro ... confiro a
  volta" quer dizer que o novo quebrou no meio e o atual voltou a versão que estava no ar. "tentativa N de 3" conta
  as tentativas daquela versão.
- A CI confere isso a cada PR: `conferir-variaveis.sh` (toda variável exigida no compose é criada no servidor),
  `conferir-atualizador.sh` (só passa a vez a commit da main, para a frente e não recusado; volta se o novo quebrar) e
  `ensaio-atualizador.sh` (o atualizador da versão anterior sobe a nova; a nova sobe a seguinte com uma variável nova,
  com a trava segura e a tentativa contada uma vez; o novo que quebra no meio é voltado).
- Se um dia precisar voltar ao atualizador anterior à mão (só se o Claude pedir):
  `cp /opt/erp/bin/atualizar.sh.anterior /opt/erp/bin/atualizar.sh && erp atualizar --de-novo`.
