"use client";

/** Estornar um pagamento da conta. Passo da gaveta da conta (JanelaDaConta). */
import { useId, useState, type FormEvent } from "react";
import { Botao } from "@erp/interface";
import { MSG_TURNO_OUTRO, NOME_DA_FORMA, reais, type ContaNoCaixa, type PagamentoDaConta } from "@erp/dominio/caixa";
import { usarTurnoDaTela } from "../turno-da-tela";
import { chamar } from "../../chamar";
import { Campo } from "../../Campo";
import { PedirAoGerente } from "../PedirAoGerente";
import { NoRodape, usarEnvioUnico } from "./rodape-da-gaveta";
import { Autorizacao } from "../Autorizacao";

export function FormularioDeEstorno({ pagamento, aoMudar, aoVoltar }: { pagamento: PagamentoDaConta; aoMudar: (c: ContaNoCaixa, texto: string) => void; aoVoltar: () => void }) {
  const [motivo, setMotivo] = useState("");
  const [login, setLogin] = useState("");
  const [senha, setSenha] = useState("");
  const [erro, setErro] = useState("");
  const idDoForm = useId();
  const envio = usarEnvioUnico();
  // O turno desta aba (revisão do PR 784): o estorno não sai da gaveta de outra pessoa que entrou em outra aba.
  const turnoDaTela = usarTurnoDaTela();

  async function estornar(e: FormEvent) {
    e.preventDefault();
    setErro("");
    await enviar({ login, senha });
  }

  const enviar = (autorizacao: { login: string; senha: string } | { autorizacaoId: number }) =>
    envio.enviar(async () => {
      setErro("");
      const turno = await turnoDaTela.turnoParaEnviar();
      if (turno === "antiga") return setErro(MSG_TURNO_OUTRO);
      const r = await chamar<ContaNoCaixa>("/api/caixa/estorno", "POST", { pagamentoId: pagamento.id, motivo, autorizacao, ...(turno !== null ? { turno } : {}) });
      turnoDaTela.verResposta(r);
      setSenha("");
      if (!r.ok || !r.dados) return setErro(r.mensagem);
      aoMudar(r.dados, `${NOME_DA_FORMA[pagamento.forma]} de ${reais(pagamento.valorCentavos)} estornado.`);
    });

  return (
    <form id={idDoForm} className="hor-form cx-parte" onSubmit={(e) => void estornar(e)} data-testid="estorno">
      <h3>
        Estornar {NOME_DA_FORMA[pagamento.forma]} de {reais(pagamento.valorCentavos)}
      </h3>
      <p className="hor-secao__intro" data-testid="estorno-explica">
        {pagamento.forma === "dinheiro"
          ? "Devolva o dinheiro ao cliente: ele sai da sua gaveta."
          : pagamento.doBanco
            ? "Este Pix foi confirmado pelo banco: estornar aqui só desfaz o Pago no sistema. A devolução do dinheiro ao cliente é feita no banco (por enquanto, à mão)."
            : "Faça o estorno também na maquininha ou no banco."}{" "}
        O registro do pagamento fica.
      </p>
      <Campo
        rotulo="Motivo"
        explicacao="Por que o pagamento é desfeito."
        exemplo="Cliente pagou no cartão errado."
        required
        maxLength={200}
        value={motivo}
        onChange={(e) => setMotivo(e.target.value)}
        data-testid="motivo-estorno"
      />
      <PedirAoGerente contexto={{ operacao: "estorno", pagamentoId: pagamento.id }} falta={motivo.trim().length < 3 ? "Escreva o motivo antes de pedir." : undefined} aoAprovar={(id) => void enviar({ autorizacaoId: id })} />
      <Autorizacao login={login} senha={senha} setLogin={setLogin} setSenha={setSenha} />
      <NoRodape erro={erro}>
        <Botao variante="secundario" onClick={aoVoltar}>
          Voltar
        </Botao>
        <Botao type="submit" form={idDoForm} disabled={envio.ocupado} data-testid="confirmar-estorno">
          {envio.ocupado ? "Estornando..." : "Estornar"}
        </Botao>
      </NoRodape>
    </form>
  );
}
