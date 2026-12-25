# Dossiê para o jurídico

## Para que serve
Reúne num arquivo só tudo o que o advogado da empresa precisa revisar: textos que o cliente aceita (aceites,
regulamentos, avisos), os dados pessoais que o sistema guarda (para quê, quem vê, por quanto tempo, como apagar) e as
perguntas que ainda não têm resposta. Decisão do responsável (22/12/2026): **um arquivo só, enviado ao jurídico no fim do
sistema**. Até lá o dossiê cresce a cada etapa.

## A regra
Toda etapa que criar ou mudar **texto para o cliente** ou **dado pessoal novo** acrescenta (ou atualiza) uma seção aqui,
numa pasta própria (`docs/juridico/<assunto>/`), com:
- os textos atuais transcritos do código (lidos do código pelo gerador, nunca copiados à mão);
- a proposta de texto novo, em linguagem simples;
- a tabela de dados (dado, para quê, quem vê, por quanto tempo, como apagar);
- as perguntas numeradas ao advogado e o espaço para as respostas.

Não inventar artigo de lei nem regra jurídica: onde houver dúvida, vira pergunta. Nada de dado real de pessoas, nome de
pessoa ou segredo.

## Seções
| Pasta | Assunto | Situação |
|---|---|---|
| `clube/` | Clube E-MOTION: 3 aceites, regulamento, tabela de dados, 24 perguntas (RC-21, decisão 0072) | minuta de 22/12/2026 |
| `clube-pontos/` | Pontos do Clube: as regras dos pontos como aparecem no aplicativo, o extrato de pontos, 6 perguntas (P1 a P6) (decisão 0072, parte 3) | minuta de 22/12/2026 |
| `clube-premios/` | Prêmios e presentes do Clube: a troca de pontos por prêmios, os presentes automáticos (aniversário na semana, H55), nunca prêmio em dinheiro (H45), a proteção contra cadastro repetido e o aceite do Clube versão 2026-12-23 (H44), a mesa e o balcão (5b) e o Clube no QR Code da mesa (5e) e o presente de desconto também na mesa (0115), 15 perguntas (P1 a P15) (decisão 0072, partes 4, 5b, 5e e 6a) | minuta de 23/12/2026, atualizada em 25/12/2026 |
| `clube-socios/` | A aba dos sócios do Clube: o que os sócios (e o programador) veem dos membros, os carrinhos que não viraram compra guardados por 6 meses, o aceite do Clube versão 2026-12-24b (com a 2026-12-24 inteira), 6 perguntas (P1 a P6) (decisão 0072, parte 7) | minuta de 24/12/2026 |
| `clube-campanhas/` | As campanhas do Clube por notificação: o aceite das ofertas versão 2026-12-24, o descadastro em um toque, o limite por pessoa, o aviso antes de vencer os pontos (pronto e desligado até a pergunta 15), 5 perguntas (P1 a P5) (decisão 0072, parte 6b) | minuta de 24/12/2026 |

## Como gerar o PDF
Da raiz do repositório:

```
node docs/juridico/clube/gerar.js            # sai em docs/juridico/clube/clube-aceites-juridico.pdf
node docs/juridico/clube/gerar.js saida.pdf  # outro caminho
node docs/juridico/clube-pontos/gerar.js     # a seção dos pontos: docs/juridico/clube-pontos/clube-pontos-juridico.pdf
node docs/juridico/clube-premios/gerar.js    # a seção dos prêmios: docs/juridico/clube-premios/clube-premios-juridico.pdf
node docs/juridico/clube-socios/gerar.js     # a aba dos sócios: docs/juridico/clube-socios/clube-socios-juridico.pdf
node docs/juridico/clube-campanhas/gerar.js  # as campanhas: docs/juridico/clube-campanhas/clube-campanhas-juridico.pdf
```

- Precisa do Playwright com o Chromium (já existe na máquina da sessão na nuvem).
- O gerador lê os textos dos aceites de `packages/dominio/src`. Enquanto o código do Clube estiver só numa branch, aponte
  para ela: `ERP_FONTE_DOMINIO=<checkout da branch>/packages/dominio/src node docs/juridico/clube/gerar.js`.
- Opcional, para letras mais nítidas em qualquer leitor de PDF: `docs/juridico/clube/converter-fontes.py` (instruções no
  próprio arquivo) cria `fontes/` com a Inter em TTF. Sem isso, o PDF usa a Inter do sistema e fica igual na leitura.
- O PDF, `final.html` e `fontes/` ficam fora do Git (`.gitignore` de cada pasta). Confira o resultado abrindo as páginas
  como imagem antes de entregar.

## Quando vai ao jurídico
Só quando o sistema terminar: as seções são juntadas num arquivo único e o responsável envia. Antes disso, nada daqui é
texto definitivo; os textos no sistema continuam marcados como provisórios.

## Depois das respostas
Cada resposta do advogado vira mudança nos textos do sistema: texto novo no código **com versão nova** (o teste confere o
resumo de cada texto), registro numa decisão em `docs/decisoes/` e, se mudar regra, a mudança no código com teste. A
seção correspondente aqui é atualizada com a resposta.
