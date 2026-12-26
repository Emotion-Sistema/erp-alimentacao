"use client";

/** As partes do Clube E-MOTION no carrinho de retirada: a cortesia de aniversário, a troca de pontos e o presente. */
import { PREMIOS_POR_PEDIDO, TEXTO_DA_CORTESIA, type CortesiaDeAniversario, type PremiosDaConta } from "@erp/dominio/clube-premios";
import type { PresenteDeDescontoNaConta } from "@erp/dominio/clube-presentes";
import { textoDosPontos } from "@erp/dominio/clube-pontos";

/** "2026-12-30" -> "30/12". */
export const diaEMes = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

/**
 * "Quero minha cortesia de aniversário" (H73 da 0072; responsável, 24/12/2026): só na semana do aniversário, num pedido para
 * retirar na loja, uma vez por ano. O servidor e o banco conferem tudo; aqui só o botão e a resposta.
 */
export function PedirCortesia({
  cortesia,
  resultado,
  pedindo,
  aoPedir,
}: {
  cortesia: CortesiaDeAniversario | null;
  resultado: { ok: boolean; texto: string } | null;
  pedindo: boolean;
  aoPedir: () => void;
}) {
  if (!cortesia && !resultado) return null;
  return (
    <fieldset className="lo-grupo" data-testid="cortesia-de-aniversario">
      <legend>Cortesia de aniversário</legend>
      {cortesia && <p className="lo-suave">{TEXTO_DA_CORTESIA(textoDosPontos(cortesia.pontos), diaEMes(cortesia.ate))}</p>}
      {resultado && (
        <p className={resultado.ok ? "lo-aviso" : "lo-erro"} role={resultado.ok ? "status" : "alert"} data-testid="cortesia-resposta">
          {resultado.texto}
        </p>
      )}
      {cortesia && (
        <button type="button" className="lo-botao lo-botao--secundario" disabled={pedindo} onClick={aoPedir} data-testid="pedir-cortesia">
          {pedindo ? "Pedindo…" : "Quero minha cortesia de aniversário"}
        </button>
      )}
    </fieldset>
  );
}

/**
 * "Trocar pontos" no carrinho (parte 4 da 0072): só para membro do Clube com a troca disponível e prêmios cadastrados, e só no
 * pedido para retirar na loja (responsável, 24/12/2026: a troca nunca vai na entrega). Cada
 * toque põe 1 unidade do prêmio no pedido (no máximo PREMIOS_POR_PEDIDO); a revisão do servidor diz os pontos, o preço e se
 * o saldo cobre. A tela só escolhe.
 */
export function TrocarPontos({
  premios,
  saldo,
  escolhidos,
  aoMudar,
}: {
  premios: PremiosDaConta | null;
  saldo: number;
  escolhidos: number[];
  aoMudar: (ids: number[]) => void;
}) {
  if (!premios?.podeTrocar || premios.premios.length === 0) return null;
  const cheio = escolhidos.length >= PREMIOS_POR_PEDIDO;
  return (
    <fieldset className="lo-grupo" data-testid="trocar-pontos">
      <legend>Trocar pontos por prêmio</legend>
      <p className="lo-suave">
        Seu saldo: {textoDosPontos(saldo)}. O prêmio entra no pedido sem custo, junto com os itens pagos.
      </p>
      <ul className="lo-premios">
        {premios.premios.map((p) => {
          const quantos = escolhidos.filter((x) => x === p.id).length;
          return (
            <li key={p.id} data-testid={`trocar-${p.id}`}>
              <span>
                <strong>{p.nome}</strong> {textoDosPontos(p.pontos)}
                {!p.disponivel && <span className="lo-suave"> ({p.motivo ?? "indisponível agora"})</span>}
              </span>
              {quantos > 0 && (
                <button
                  type="button"
                  className="lo-botao lo-botao--secundario"
                  onClick={() => {
                    const i = escolhidos.indexOf(p.id);
                    aoMudar(escolhidos.filter((_, k) => k !== i));
                  }}
                >
                  Tirar {quantos > 1 ? `(${quantos})` : ""}
                </button>
              )}
              <button type="button" className="lo-botao lo-botao--secundario" disabled={!p.disponivel || cheio} onClick={() => aoMudar([...escolhidos, p.id])}>
                Trocar
              </button>
            </li>
          );
        })}
      </ul>
      {cheio && <p className="lo-suave">No máximo {PREMIOS_POR_PEDIDO} prêmios por pedido.</p>}
    </fieldset>
  );
}

/**
 * "Usar um presente do Clube" (parte 6a da 0072): os presentes de desconto em produto que a conta pode usar agora, só no
 * carrinho de retirada, um por pedido. A tela só escolhe: o desconto, se ele vale e se é o maior (não soma com o do Clube)
 * são do servidor, que diz no resumo e nos avisos.
 */
export function UsarPresente({ presentes, escolhido, aoMudar }: { presentes: PresenteDeDescontoNaConta[]; escolhido: number | null; aoMudar: (id: number | null) => void }) {
  if (presentes.length === 0) return null;
  return (
    <fieldset className="lo-grupo" data-testid="usar-presente">
      <legend>Usar um presente do Clube</legend>
      <p className="lo-suave">Um por pedido. Não soma com o desconto do Clube: vale o maior, e o presente que não entrar fica guardado.</p>
      <ul className="lo-premios">
        {presentes.map((p) => (
          <li key={p.id} data-testid={`presente-${p.id}`}>
            <span>
              <strong>{p.nome}</strong> {p.texto}, até {diaEMes(p.ate)}
            </span>
            {escolhido === p.id ? (
              <button type="button" className="lo-botao lo-botao--secundario" onClick={() => aoMudar(null)}>
                Não usar
              </button>
            ) : (
              <button type="button" className="lo-botao lo-botao--secundario" onClick={() => aoMudar(p.id)}>
                Usar
              </button>
            )}
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
