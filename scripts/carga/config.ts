/**
 * Teste de carga do Portão 3: as HIPÓTESES de volume, as portas e o banco. Tudo aqui é configuração; nenhuma regra.
 *
 * Nenhum número de volume da loja está registrado no cérebro (`cerebro/empresa/operacao.md`: "Picos, troca de turno,
 * fechamento: a levantar"). Os números abaixo são HIPÓTESES do Claude, escritas como "pior minuto" (o pico de verdade é
 * mais estreito do que a média da hora). O teste roda cada cenário na hipótese (1x), no dobro (2x) e no quíntuplo (5x).
 * Quando o responsável trouxer os números reais, troque aqui e rode de novo.
 */

/** Banco PRÓPRIO do teste de carga: nunca `erp` nem `erp_teste`. É apagado e recriado a cada rodada. */
export const BANCO_PADRAO = "erp_carga_teste";
/** Só um nome deste formato pode ser apagado pelo teste de carga. */
export const NOME_DO_BANCO_DE_CARGA = /^erp_carga(_[a-z0-9]+)?_teste$/;

export function urlDoBancoDeCarga(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.CARGA_DATABASE_URL || `postgres://erp:erp@localhost:5432/${BANCO_PADRAO}`;
  const nome = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!NOME_DO_BANCO_DE_CARGA.test(nome)) throw new Error(`Banco de carga recusado: "${nome}". Use erp_carga_teste (ou erp_carga_<algo>_teste).`);
  const host = new URL(url).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") throw new Error(`O teste de carga só roda num PostgreSQL local (veio "${host}").`);
  return url;
}

/** Portas locais (3580-3589): longe das 3000-3003 do `pnpm dev`, que outras sessões podem estar usando. */
export const PORTAS = { gestao: 3580, loja: 3581, site: 3582, totem: 3583 } as const;
export const ENDERECOS = {
  gestao: process.env.CARGA_GESTAO ?? `http://localhost:${PORTAS.gestao}`,
  loja: process.env.CARGA_LOJA ?? `http://localhost:${PORTAS.loja}`,
  site: process.env.CARGA_SITE ?? `http://localhost:${PORTAS.site}`,
  totem: process.env.CARGA_TOTEM ?? `http://localhost:${PORTAS.totem}`,
};

/** Só localhost. Nunca a homologação nem a produção. */
export function conferirSoLocal(): void {
  for (const [nome, u] of Object.entries(ENDERECOS)) {
    const h = new URL(u).hostname;
    if (h !== "localhost" && h !== "127.0.0.1") throw new Error(`Recusado: ${nome} aponta para ${h}. O teste de carga só roda na máquina local.`);
  }
}

/** As hipóteses de volume (1x). Cada uma com o porquê, para o relatório. */
export const HIPOTESES = {
  almoco: {
    comandasPorMinuto: 4,
    rodadasPorComanda: 2,
    itensPorRodada: 3,
    porque:
      "11 mesas + 2 bancadas (47 lugares, mapa das mesas) cheias às 12h, giro de ~40 min, e o balcão/retirada junto: ~60 comandas na hora mais cheia; o pior minuto, quando todo mundo chega junto, ~4 comandas novas e ~6 rodadas.",
  },
  equipe: {
    tabletsCozinha: 5,
    atendentes: 3,
    caixas: 1,
    gerentes: 1,
    porque:
      "4 tablets da cozinha (Geral, Hambúrgueres, Pratos e grelhados, Elevador) + 1 da cafeteria (operacao.md), 3 atendentes no salão, 1 caixa e 1 gerente olhando os alertas. Cada aparelho consulta o servidor no ritmo da tela (tablet 2 s, comanda 2-10 s, caixa 15 s, alertas 30 s).",
  },
  loja: {
    pedidosPorMinuto: 3,
    olhandoOCardapio: 10,
    porque:
      "Delivery próprio na noite de sexta (19h-21h): hipótese de 60 pedidos pagos na hora mais cheia, pior minuto ~3 pedidos pagos; ~10 pessoas olhando o cardápio ao mesmo tempo. Cada pedido pago acompanha pelo link (a cada 5 s).",
  },
  mesaQr: {
    celulares: 26,
    porMesa: 2,
    porque:
      "No almoço cheio, ~1 celular a cada 2 lugares abre o QR (47 lugares, ~26 celulares); cada página lê a mesa a cada 2 s. Parte dos clientes liga o Clube.",
  },
  site: {
    paginasPorMinuto: 60,
    orcamentosPorHora: 2,
    porque:
      "Pico depois de um post no Instagram: ~60 páginas por minuto (1 por segundo). Pedidos de orçamento de empresa são raros (2 por hora); o limite do formulário (5 por minuto por endereço) é exercitado de propósito.",
  },
  totem: {
    totens: 2,
    tvs: 1,
    pedidosPorMinuto: 2,
    porque:
      "2 totens de autoatendimento e 1 TV de retirada (hipótese: a decisão 0066 não fixa o número). No pior minuto, uma pessoa por totem: ~1 min do toque ao Pix pago (20-60 s escolhendo, revisar, Pagar, 5-15 s até pagar no celular). Cada totem bate a cada 30 s e relê o cardápio a cada 2 min parado; a tela do Pix pergunta a situação a cada 2 s; a TV lê a fila a cada 5 s. Todos os totens e a TV saem pelo mesmo IP da loja.",
  },
  disputa: {
    unidadesDoInsumo: 12,
    tentativasPorUnidade: 3,
    porque:
      "Insumo escasso no fim do almoço (ex.: o último molho especial): 12 porções em estoque (metade em uso, metade guardada), 3 pedidos para cada porção chegando ao mesmo tempo por todos os canais.",
  },
} as const;

export const NIVEIS = (process.env.CARGA_NIVEIS ?? "1,2,5")
  .split(",")
  .map((x) => Number(x.trim()))
  .filter((x) => Number.isFinite(x) && x > 0);

/** Duração de cada cenário em cada nível (fase ativa), em segundos; depois vem a fase de escoar. */
export const SEGUNDOS = Math.max(20, Number(process.env.CARGA_SEGUNDOS ?? 90) || 90);
/** Até quanto tempo o cenário espera o que ficou no meio (cozinha, entrega, caixa) terminar. */
export const SEGUNDOS_PARA_ESCOAR = Math.max(10, Number(process.env.CARGA_ESCOAR ?? 75) || 75);

/** Cenários: a, b, c, d, e (totem), f. */
export const CENARIOS = (process.env.CARGA_CENARIOS ?? "a,b,c,d,e,f").split(",").map((x) => x.trim());
/**
 * `CARGA_TOTEM_JUNTO=1`: o totem (e) roda AO MESMO TEMPO que cada um dos outros cenários, no mesmo nível, para ver se ele
 * atrapalha os outros (as rotas do totem entram na tabela do cenário de cada um). Sem equipe própria: a cozinha do cenário
 * que está rodando faz os pedidos dele.
 */
export const TOTEM_JUNTO = process.env.CARGA_TOTEM_JUNTO === "1";

/** Senha dos usuários fictícios (a mesma da semente). */
export const SENHA = "senha-de-teste-123";
/** Código pessoal fictício do tablet (o mesmo da semente). */
export const CODIGO = "2580";

/** Pasta das saídas (estado preparado, medições, logs). Fora do repositório por padrão. */
export const SAIDA = process.env.CARGA_SAIDA ?? "/tmp/erp-carga";
