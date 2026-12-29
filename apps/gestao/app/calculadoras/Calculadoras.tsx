"use client";

/**
 * Calculadoras (E32, decisão 0083), no modelo Painel (decisão 0042): um bloco por assunto, cada calculadora com a pergunta
 * que responde e a situação ("Pronta" ou "Em construção"). As prontas abrem numa gaveta. Só aparecem as calculadoras que o
 * cargo vê (H1); quem não vê os valores em R$ de uma delas recebe o selo "Sem valores em R$" (o servidor já manda sem).
 * Nada aqui muda preço, ficha, cadastro ou estoque.
 */
import { useState } from "react";
import { Botao, SeloDeSituacao } from "@erp/interface";
import { GRUPOS_DAS_CALCULADORAS, type CalculadoraNaTela, type IdDaCalculadora } from "@erp/dominio/calculadoras";
import { BlocoDoPainel } from "../painel/Painel";
import { Conversor } from "./Conversor";
import { EscalaDeReceita } from "./EscalaDeReceita";
import { Rendimento } from "./Rendimento";

/** Id sem espaço nem acento para o `aria-labelledby` do bloco ("Compras e entrega" vira "compras-e-entrega"). */
const idDoGrupo = (g: string) =>
  g
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");

export function Calculadoras({ calculadoras }: { calculadoras: CalculadoraNaTela[] }) {
  const [aberta, setAberta] = useState<IdDaCalculadora | null>(null);
  const grupos = GRUPOS_DAS_CALCULADORAS.map((g) => ({ grupo: g, itens: calculadoras.filter((c) => c.grupo === g) })).filter((g) => g.itens.length > 0);
  return (
    <div className="hor-tela pn" data-testid="calculadoras">
      <div className="pn__cabeca">
        <div className="pn__titulo">
          <h1>Calculadoras</h1>
          <p className="hor-tela__intro">
            As contas do negócio com os números do sistema. Cada resultado mostra a conta feita e de onde vieram os números; troque um número à mão para simular. Nada aqui muda
            preço, ficha ou estoque.
          </p>
        </div>
      </div>
      {grupos.map(({ grupo, itens }) => (
        <BlocoDoPainel key={grupo} id={`calc-${idDoGrupo(grupo)}`} titulo={grupo} testid={`grupo-${grupo}`}>
          <ul className="calc-lista">
            {itens.map((c) => (
              <li key={c.id} className="calc-item" data-testid={`calculadora-${c.id}`}>
                <div className="calc-item__texto">
                  <strong>{c.nome}</strong>
                  <span>{c.pergunta}</span>
                  {!c.pronta && c.depende && <span className="calc-item__depende">{c.depende}</span>}
                </div>
                <div className="calc-item__lado">
                  {c.pronta ? <SeloDeSituacao situacao="ok">Pronta</SeloDeSituacao> : <SeloDeSituacao situacao="inativo">Em construção</SeloDeSituacao>}
                  {!c.comValores && <SeloDeSituacao situacao="info">Sem valores em R$</SeloDeSituacao>}
                  {c.pronta && (
                    <Botao variante="secundario" onClick={() => setAberta(c.id)} aria-label={`Abrir ${c.nome}`}>
                      Abrir
                    </Botao>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </BlocoDoPainel>
      ))}
      {aberta === "conversor" && <Conversor aoFechar={() => setAberta(null)} />}
      {aberta === "escala_de_receita" && <EscalaDeReceita aoFechar={() => setAberta(null)} />}
      {aberta === "rendimento" && <Rendimento aoFechar={() => setAberta(null)} comValores={calculadoras.find((c) => c.id === "rendimento")?.comValores ?? false} />}
    </div>
  );
}
