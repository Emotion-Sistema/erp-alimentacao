"use client";

import { Etapas, ResumoMini, Topo } from "../comum";
import { useTotem } from "../contexto";
import { letrasParaEscrever } from "../../fonte/observacao";

const FILAS = ["QWERTYUIOP", "ASDFGHJKLÇ", "ZXCVBNM"];
const MAX_NOME = 20;

/** Primeira letra de cada palavra maiúscula, o resto minúscula (como no protótipo). */
function teclar(valor: string, tecla: string, max: number): string {
  if (tecla === "⌫") return valor.slice(0, -1);
  if (valor.length >= max) return valor;
  return valor + (valor.length && valor[valor.length - 1] !== " " ? tecla.toLowerCase() : tecla);
}

function Teclado({ aoTeclar, ok, aoOk }: { aoTeclar: (t: string) => void; ok: string; aoOk: () => void }) {
  return (
    <div className="teclado" role="group" aria-label="Teclado">
      {FILAS.map((f, i) => (
        <div className="fila" key={f}>
          {[...f].map((l) => (
            <button type="button" key={l} onClick={() => aoTeclar(l)}>
              {l}
            </button>
          ))}
          {i === 2 && (
            <button type="button" className="medio" onClick={() => aoTeclar("⌫")} aria-label="Apagar">
              ⌫ Apagar
            </button>
          )}
        </div>
      ))}
      <div className="fila">
        <button type="button" className="largo" onClick={() => aoTeclar(" ")}>
          espaço
        </button>
        <button type="button" className="medio ok" onClick={aoOk}>
          {ok}
        </button>
      </div>
    </div>
  );
}

/**
 * Nome para chamar (H4: opcional, aparece junto com a senha) ou, com `observacao`, a observação do item, que vai
 * para a cozinha junto com ele (até 140 letras, contando os "Sem ..." marcados; a tela mostra quantas cabem).
 */
export function TelaNome({ observacao = false }: { observacao?: boolean }) {
  const { nome, setNome, montagem, setMontagem, revisao, talheres, modo, ir, seguirParaPagar } = useTotem();

  if (observacao) {
    const valor = montagem?.observacao ?? "";
    const maximo = letrasParaEscrever(montagem?.sem ?? []);
    return (
      <section className="tela" aria-label="Sua observação">
        <Topo />
        <div className="conteudo">
          <div className="nome">
            <p className="sobre">{montagem?.produto.nome}</p>
            <h1 className="titulo">Sua observação</h1>
            <p className="suave" style={{ margin: "14px 0 0" }}>
              Vai direto para a cozinha, junto com o item.
            </p>
            <div className="campo-grande" aria-live="polite" aria-label="Observação">
              {valor || <span className="vazio-txt">Escreva aqui</span>}
              <span className="cursor" aria-hidden="true" />
            </div>
            <div className="nome-acoes">
              <button type="button" className="link" onClick={() => ir("produto")}>
                ‹ Voltar ao produto
              </button>
              <span className="suave" role="status">
                {valor.length >= maximo ? `Não cabe mais: ${maximo} letras` : `${valor.length} de ${maximo} letras`}
              </span>
            </div>
          </div>
          <Teclado
            ok="Salvar"
            aoTeclar={(t) => montagem && setMontagem({ ...montagem, observacao: teclar(valor, t, maximo) })}
            aoOk={() => ir("produto")}
          />
        </div>
      </section>
    );
  }

  return (
    <section className="tela" aria-label="Nome para chamar">
      <Topo />
      <Etapas />
      <div className="conteudo">
        <div className="nome">
          <p className="sobre">Quase lá</p>
          <h1 className="titulo">Como podemos te chamar?</h1>
          <p className="suave" style={{ margin: "14px 0 0" }}>
            Opcional. Aparece junto com a senha na TV e para a nossa equipe.
          </p>
          <div className="campo-grande" aria-live="polite" aria-label="Seu nome">
            {nome || <span className="vazio-txt">Seu nome ou apelido</span>}
            <span className="cursor" aria-hidden="true" />
          </div>
          <div className="nome-acoes">
            <button type="button" className="link" onClick={() => ir("pedido")}>
              ‹ Voltar ao pedido
            </button>
            <button
              type="button"
              className="link"
              onClick={() => {
                setNome("");
                seguirParaPagar();
              }}
            >
              Pular, só a senha
            </button>
          </div>
          {revisao && <ResumoMini revisao={revisao} talheres={modo === "levar" && talheres} />}
        </div>
        <Teclado ok="Continuar" aoTeclar={(t) => setNome(teclar(nome, t, MAX_NOME))} aoOk={seguirParaPagar} />
      </div>
    </section>
  );
}
