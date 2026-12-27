/**
 * Migração 0167 (o Pix do totem pago e ainda sem confirmação; decisão 0066, H270 a H274), com o executor de verdade, num banco só
 * deste arquivo, apagado no fim: a ida cria a tabela do fato e o gatilho; a volta sem dados tira tudo (e a leitura do nome do
 * totem pelo worker); ida de novo. O fato só nasce para cobrança Pix do totem, com a hora do banco; depois, só o aviso é marcado,
 * uma vez; nada se apaga; com dados, a volta é recusada (RC-17). Só dados fictícios.
 */
import { describe, expect, it } from "vitest";
import { reverterUltima } from "../src/index";
import { bancoDaMigracao, calado } from "./apoio";

const { URL, q, idaSoDela: ida, semGatilhos } = bancoDaMigracao("0167");

const existe = async () => (await q<{ t: string | null }>("SELECT to_regclass('public.totem_pago_visto')::text AS t"))[0]!.t;
const nomeDoTotemPeloWorker = async () =>
  (await q<{ ok: boolean }>("SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'erp_worker') AND has_column_privilege('erp_worker', 'totem', 'nome', 'SELECT') AS ok"))[0]!.ok;

describe("migração 0167: o Pix do totem pago e sem confirmação", () => {
  it("ida e volta sem dados; ida de novo", { timeout: 120_000 }, async () => {
    expect(await existe()).toBeNull();
    await ida();
    expect(await existe()).toBe("totem_pago_visto");
    expect(await reverterUltima(URL, calado)).toBe("0167");
    expect(await existe()).toBeNull();
    expect(await nomeDoTotemPeloWorker()).toBe(false);
    await ida();
  });

  it("o fato: só de cobrança Pix do totem, hora do banco, aviso marcado uma vez, nada se apaga; a volta recusada com dados", async () => {
    const empresa = (await q<{ id: number }>("INSERT INTO empresa (razao_social, nome_fantasia) VALUES ('Empresa M167', 'M167') RETURNING id"))[0]!.id;
    const unidade = (await q<{ id: number }>("INSERT INTO unidade (empresa_id, nome) VALUES ($1, 'Loja M167') RETURNING id", [empresa]))[0]!.id;
    const pessoa = (await q<{ id: number }>("INSERT INTO usuario (nome, login, senha_hash) VALUES ('Pessoa M167', 'pessoa.m167', 'x') RETURNING id"))[0]!.id;
    const totem = (await q<{ id: number }>("INSERT INTO totem (unidade_id, nome, criado_por) VALUES ($1, 'Totem M167', $2) RETURNING id", [unidade, pessoa]))[0]!.id;
    // Os pedidos e as cobranças (como dono, sem os gatilhos do pedido do totem: só a forma das linhas importa aqui).
    const cobranca = async (ponto: "totem" | "online", forma: "pix" | "cartao", chave: string) => {
      const pedido = (await q<{ id: number }>("INSERT INTO pedido (unidade_id, tipo, aberto_por, canal) VALUES ($1, 'balcao', $2, 'loja') RETURNING id", [unidade, pessoa]))[0]!.id;
      await semGatilhos(
        `INSERT INTO loja_pedido (pedido_id, chave, receber, subtotal_centavos, taxa_entrega_centavos, desconto_centavos, total_centavos, ponto_de_venda, totem_id)
         VALUES ($1, $2, 'retirada', 1000, 0, 0, 1000, $3, $4)`,
        [pedido, chave, ponto, ponto === "totem" ? totem : null],
      );
      const lojaPedido = (await q<{ id: number }>("SELECT id FROM loja_pedido WHERE pedido_id = $1", [pedido]))[0]!.id;
      await semGatilhos(
        "INSERT INTO loja_pagamento (loja_pedido_id, forma, provedor, valor_centavos, estado, txid, copia_e_cola, expira_em) VALUES ($1, $2, 'simulador', 1000, 'aguardando', $3, $4, now() + interval '15 minutes')",
        [lojaPedido, forma, chave.replace(/-/g, "").slice(0, 30), forma === "pix" ? "copia-e-cola-ficticio" : null],
      );
      return (await q<{ id: number }>("SELECT id FROM loja_pagamento WHERE loja_pedido_id = $1", [lojaPedido]))[0]!.id;
    };
    const pix = await cobranca("totem", "pix", "m167-totem-pix-1");
    const online = await cobranca("online", "pix", "m167-online-pix-1");
    const cartao = await cobranca("totem", "cartao", "m167-totem-cartao");
    await expect(q("INSERT INTO totem_pago_visto (loja_pagamento_id, origem) VALUES ($1, 'aviso')", [online])).rejects.toThrow(/só de cobrança Pix do totem/);
    // Sem chave estrangeira (de propósito, para não travar a cobrança): o gatilho recusa a cobrança que não existe.
    await expect(q("INSERT INTO totem_pago_visto (loja_pagamento_id, origem) VALUES (2000000000, 'aviso')")).rejects.toThrow(/só de cobrança Pix do totem/);
    await expect(q("INSERT INTO totem_pago_visto (loja_pagamento_id, origem) VALUES ($1, 'aviso')", [cartao])).rejects.toThrow(/só de cobrança Pix do totem/);
    const v = (
      await q<{ agora: boolean; aviso_id: string | null }>(
        "INSERT INTO totem_pago_visto (loja_pagamento_id, origem, visto_em, aviso_id) VALUES ($1, 'conferencia', now() - interval '1 day', NULL) RETURNING visto_em > now() - interval '1 minute' AS agora, aviso_id",
        [pix],
      )
    )[0]!;
    expect(v).toEqual({ agora: true, aviso_id: null });
    await expect(q("INSERT INTO totem_pago_visto (loja_pagamento_id, origem) VALUES ($1, 'aviso')", [pix])).rejects.toThrow(/duplicate key|duplicada/);
    await expect(q("UPDATE totem_pago_visto SET visto_em = now() - interval '1 hour' WHERE loja_pagamento_id = $1", [pix])).rejects.toThrow(/não muda/);
    await expect(q("UPDATE totem_pago_visto SET origem = 'aviso' WHERE loja_pagamento_id = $1", [pix])).rejects.toThrow(/não muda/);
    const aviso = (
      await q<{ id: string }>(
        "INSERT INTO aviso (unidade_id, para_cargos, tipo, texto, prioridade, natureza, expira_em) VALUES ($1, ARRAY['atendente'], 'totem.pago_sem_confirmacao', 'Fictício', 'urgente', 'alerta', now() + interval '1 hour') RETURNING id::text AS id",
        [unidade],
      )
    )[0]!.id;
    await q("UPDATE totem_pago_visto SET aviso_id = $2 WHERE loja_pagamento_id = $1", [pix, aviso]);
    await expect(q("UPDATE totem_pago_visto SET aviso_id = $2 WHERE loja_pagamento_id = $1", [pix, aviso])).rejects.toThrow(/não muda/);
    await expect(q("UPDATE totem_pago_visto SET aviso_id = NULL WHERE loja_pagamento_id = $1", [pix])).rejects.toThrow(/não muda/);
    await expect(q("DELETE FROM totem_pago_visto WHERE loja_pagamento_id = $1", [pix])).rejects.toThrow(/só de inserção/);
    await expect(q("TRUNCATE totem_pago_visto")).rejects.toThrow();
    await expect(reverterUltima(URL, calado)).rejects.toThrow(/A 0167 não volta/);
    expect(await existe()).toBe("totem_pago_visto");
  });
});
