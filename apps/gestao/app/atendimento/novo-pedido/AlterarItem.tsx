"use client";

/**
 * Janela "Alterar" de um item que já foi para a cozinha (E13 parte 2; decisão 0011): quantas unidades
 * tirar, o motivo (lançado errado, cliente trocou ou outro), se o material volta ao estoque (a cozinha
 * ainda não começou) ou vira perda (já foi preparado ou começou) e um texto opcional. O supervisor
 * recebe o aviso; o gerente vê em Gestão, Alterações de pedidos. Para trocar, tire aqui e lance o novo.
 */
import { useId, useState } from "react";
import { Botao, Icone } from "@erp/interface";
import { NOME_DO_MOTIVO, TIPOS_DE_MOTIVO, type ItemDaComanda, type TipoDeMotivo } from "@erp/dominio/pedidos";
import { textoDosCentavos } from "@erp/dominio/produtos";
import { AreaDeTexto, Grupo, OpcaoDoGrupo } from "../../Campo";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { RodapeDaJanela } from "./RodapeDaJanela";

export type Alteracao = { quantidade: number; motivoTipo: TipoDeMotivo; motivo: string; materialServe: boolean };

export function AlterarItem({
  item,
  ocupado,
  erro,
  aoConfirmar,
  aoFechar,
}: {
  item: ItemDaComanda;
  ocupado: boolean;
  erro: string;
  aoConfirmar: (a: Alteracao) => void;
  aoFechar: () => void;
}) {
  const resta = item.quantidade - item.cancelados;
  const [quantidade, setQuantidade] = useState(resta);
  const [motivoTipo, setMotivoTipo] = useState<TipoDeMotivo | null>(null);
  const [materialServe, setMaterialServe] = useState<boolean | null>(null);
  const [texto, setTexto] = useState("");
  const [sujo, setSujo] = useState(false);
  const idDoForm = useId();
  // "Outro motivo" pede o texto; nos outros o texto é opcional (vai o nome do motivo).
  const falta =
    motivoTipo === null
      ? "Escolha o motivo."
      : materialServe === null
        ? "Diga se a cozinha já começou."
        : motivoTipo === "outro" && texto.trim().length < 3
          ? "Escreva o motivo."
          : null;

  return (
    <JanelaModal
      titulo={`Alterar: ${item.nome}`}
      className="lp-gaveta np-gaveta"
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-alterar"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Alterar o que já foi para a cozinha</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{item.nome}</span>
            <span className="cad-gaveta__sub">{resta === 1 ? "1 na comanda" : `${resta} na comanda`}</span>
          </span>
        </>
      }
      rodape={
        <RodapeDaJanela erro={erro} falta={falta}>
          <Botao type="submit" form={idDoForm} variante="perigo" disabled={ocupado || !!falta}>
            Tirar {quantidade}x ({textoDosCentavos((item.unitarioCentavos ?? 0) * quantidade)})
          </Botao>
        </RodapeDaJanela>
      }
    >
      <form
        id={idDoForm}
        className="np-escolher"
        onSubmit={(e) => {
          e.preventDefault();
          if (falta || motivoTipo === null || materialServe === null) return;
          aoConfirmar({ quantidade, motivoTipo, materialServe, motivo: texto.trim() || NOME_DO_MOTIVO[motivoTipo] });
        }}
      >
        <p className="np-alterar__texto">
          Já está na cozinha. Para trocar por outro, tire aqui e lance o novo. O supervisor recebe o aviso.
        </p>
        {resta > 1 && (
          <div className="np-escolher__qtd">
            <span>Quantas tirar</span>
            <span className="np-qtd">
              <button type="button" aria-label="Tirar menos" disabled={quantidade <= 1} onClick={() => setQuantidade((q) => q - 1)}>
                <Icone nome="menos" />
              </button>
              <span aria-label="Quantas tirar">{quantidade}</span>
              <button type="button" aria-label="Tirar mais" disabled={quantidade >= resta} onClick={() => setQuantidade((q) => q + 1)}>
                <Icone nome="mais" />
              </button>
            </span>
          </div>
        )}
        <Grupo legenda="Motivo" explicacao="O gerente separa o que foi lançado errado do que o cliente trocou." exemplo="Cliente trocou">
          <div className="np-escolher__opcoes">
            {TIPOS_DE_MOTIVO.map((t) => (
              <OpcaoDoGrupo key={t} tipo="radio" name="motivo" className="np-escolher__opcao" rotulo={NOME_DO_MOTIVO[t]} checked={motivoTipo === t} onChange={() => setMotivoTipo(t)} />
            ))}
          </div>
        </Grupo>
        <Grupo legenda="A cozinha já começou?" explicacao="Se ainda não começou, o material volta ao estoque. Se já preparou, vira perda." exemplo="Ainda não começou">
          <div className="np-escolher__opcoes">
            <OpcaoDoGrupo tipo="radio" name="material" className="np-escolher__opcao" rotulo="Ainda não começou: volta ao estoque" checked={materialServe === true} onChange={() => setMaterialServe(true)} />
            <OpcaoDoGrupo tipo="radio" name="material" className="np-escolher__opcao" rotulo="Já foi preparado ou começou: vira perda" checked={materialServe === false} onChange={() => setMaterialServe(false)} />
          </div>
        </Grupo>
        <AreaDeTexto
          rotulo={motivoTipo === "outro" ? "Escreva o motivo" : "Detalhe (opcional)"}
          explicacao="Fica no histórico e no aviso ao supervisor."
          exemplo="trocou o X-Salada por X-Bacon"
          value={texto}
          maxLength={200}
          rows={2}
          onChange={(e) => setTexto(e.target.value)}
        />
      </form>
    </JanelaModal>
  );
}
