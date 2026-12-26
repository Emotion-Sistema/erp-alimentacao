"use client";

/**
 * Seção Caixa (antes "Ajustes do caixa", E17 e E18; decisão 0042 parte 8). Mesmas rotas e mesmas regras de antes:
 * - limite da gaveta, tolerância do fechamento e lista do início do turno: POST /api/caixa/ajustes (caixa.configurar);
 *   mudar a tolerância avisa os sócios e o administrador (o servidor cria o alerta, decisões 0039 e 0041);
 * - desconto de funcionário: POST /api/caixa/desconto-funcionario/config (configuracao.gerenciar). Quem não pode
 *   mudar vê só para ler, com o nome de quem pode (da matriz);
 * - aviso da conta do funcionário (E21, decisão 0044): lê quem tem a seção (caixa.configurar); muda só quem tem
 *   funcionarios.aviso_conta (os sócios) em POST /api/caixa/conta-funcionario/aviso; os outros veem só para ler;
 * - terminais: criar (POST /api/caixa/terminais) e desativar ou reativar (POST /api/caixa/terminais/ativo) valem na
 *   hora, como antes (cada um é um registro com autor e horário), com "Desfazer".
 * Dinheiro sempre em centavos inteiros; o texto da tela vira centavos por `centavosDoTexto`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { CARGOS_AVISADOS_DA_TOLERANCIA, reais, type AjustesDoCaixa as Ajustes } from "@erp/dominio/caixa";
import { nomesDosCargos, quemPode } from "@erp/dominio/configuracoes";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../chamar";
import { Campo, CampoDoGrupo, Grupo } from "../Campo";
import { reaisNoCampo } from "../formatar";
import { Bloco, emFrase, ErroDaLeitura, usarPendencia } from "./contexto";

type Item = { chave: number; texto: string };
type Desconto = { porcento: number; podeMudar: boolean };
let proximaChave = 0;
const comChave = (lista: readonly string[]): Item[] => lista.map((texto) => ({ chave: ++proximaChave, texto }));
const MAX_ITENS = 30;

export function SecaoCaixa() {
  const [dados, setDados] = useState<Ajustes | null>(null);
  const [erroGeral, setErroGeral] = useState("");
  const [limite, setLimite] = useState("");
  const [tolerancia, setTolerancia] = useState("");
  const [itens, setItens] = useState<Item[]>([]);
  const [erros, setErros] = useState<{ limite?: string; tolerancia?: string; lista?: string }>({});

  const aplicar = useCallback((d: Ajustes) => {
    setDados(d);
    setLimite(reaisNoCampo(d.limiteGavetaCentavos));
    setTolerancia(reaisNoCampo(d.toleranciaCentavos));
    setItens(comChave(d.checklist));
    setErros({});
  }, []);

  const carregar = useCallback(
    async (vivo: () => boolean = () => true) => {
      setErroGeral("");
      const r = await chamar<Ajustes>("/api/caixa/ajustes");
      if (!vivo()) return;
      if (r.ok && r.dados) aplicar(r.dados);
      else setErroGeral(r.mensagem);
    },
    [aplicar],
  );
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  // Comparados em centavos: "2" e "2,00" são o mesmo valor (texto que não é dinheiro conta como mudança).
  const mudouLimite = !!dados && centavosDoTexto(limite) !== dados.limiteGavetaCentavos;
  const mudouTolerancia = !!dados && centavosDoTexto(tolerancia) !== dados.toleranciaCentavos;
  const mudouLista = !!dados && JSON.stringify(itens.map((i) => i.texto)) !== JSON.stringify(dados.checklist);
  const partes = [mudouLimite && "Limite da gaveta", mudouTolerancia && "Tolerância do fechamento", mudouLista && "Lista do início do turno"].filter(Boolean) as string[];

  async function salvarAjustes(): Promise<boolean> {
    if (!dados) return false;
    const novos: typeof erros = {};
    const c = centavosDoTexto(limite);
    if (c === null) novos.limite = "Digite o limite em reais, como 500,00.";
    const t = mudouTolerancia ? centavosDoTexto(tolerancia) : null;
    if (mudouTolerancia && t === null) novos.tolerancia = "Digite a tolerância em reais, como 2,00.";
    setErros(novos);
    if (c === null || (mudouTolerancia && t === null)) return false;
    const checklist = itens.map((i) => i.texto.trim()).filter(Boolean);
    // A tolerância só vai quando a pessoa a mudou (o servidor mantém a gravada quando ela não vem): assim salvar o
    // limite não desfaz a tolerância que outra pessoa mudou nem gera alerta em nome de quem não mexeu nela. Limite e
    // lista são obrigatórios na rota (vão os dois; pendência da conferência de versão na decisão 0042, parte 8).
    const r = await chamar<Ajustes>("/api/caixa/ajustes", "POST", { limiteGavetaCentavos: c, checklist, ...(mudouTolerancia ? { toleranciaCentavos: t } : {}) });
    if (!r.ok || !r.dados) {
      // O erro aparece no bloco a que ele se refere.
      const m = r.mensagem;
      setErros(/limite/i.test(m) ? { limite: m } : /toler/i.test(m) ? { tolerancia: m } : { lista: m });
      return false;
    }
    aplicar(r.dados);
    return true;
  }
  function descartarAjustes() {
    if (dados) aplicar(dados);
  }
  usarPendencia("caixa-ajustes", emFrase(partes), partes.length > 0, salvarAjustes, descartarAjustes);

  if (erroGeral) return <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} />;
  if (!dados) return <p className="cfg-carregando">Carregando os ajustes do caixa...</p>;

  const avisados = nomesDosCargos(CARGOS_AVISADOS_DA_TOLERANCIA);
  return (
    <>
      <Bloco id="limite-gaveta" titulo="Limite da gaveta" explicacao="Acima deste valor em dinheiro, a tela do caixa pede uma sangria." erro={erros.limite}>
        <Campo
          rotulo="Limite da gaveta (R$)"
          explicacao="Acima deste valor em dinheiro, a tela do caixa pede uma sangria."
          exemplo="500,00"
          inputMode="decimal"
          className="cfg-dinheiro"
          prefixo="R$"
          value={limite}
          onChange={(e) => setLimite(e.target.value)}
          data-testid="limite-gaveta"
        />
      </Bloco>
      <Bloco
        id="tolerancia"
        titulo="Tolerância do fechamento"
        explicacao="Diferença entre o contado e o esperado que o sistema aceita sozinho. Acima dela, o fechamento fica pendente de conferência e a gerência e os sócios recebem um alerta."
        erro={erros.tolerancia}
      >
        <Campo
          rotulo="Tolerância do fechamento (R$)"
          explicacao="Diferença entre o contado e o esperado que o sistema aceita sozinho. Acima dela, o fechamento fica pendente de conferência."
          exemplo="2,00"
          inputMode="decimal"
          className="cfg-dinheiro"
          prefixo="R$"
          value={tolerancia}
          onChange={(e) => setTolerancia(e.target.value)}
          data-testid="tolerancia"
        />
        {mudouTolerancia && (
          <Aviso tipo="atencao" data-testid="aviso-tolerancia">
            Ao salvar, {avisados} recebem um alerta com a tolerância de antes ({reais(dados.toleranciaCentavos)}) e a nova.
          </Aviso>
        )}
      </Bloco>
      <ListaDoTurno itens={itens} setItens={setItens} erro={erros.lista} />
      <Terminais dados={dados} aoMudar={(d) => setDados((x) => (x ? { ...x, terminais: d.terminais, desativados: d.desativados } : x))} />
      <DescontoDoFuncionario />
      <AvisoDaConta />
    </>
  );
}

function ListaDoTurno({ itens, setItens, erro }: { itens: Item[]; setItens: (f: (i: Item[]) => Item[]) => void; erro?: string }) {
  const lista = useRef<HTMLUListElement>(null);
  const focarUltimo = useRef(false);
  useEffect(() => {
    if (!focarUltimo.current) return;
    focarUltimo.current = false;
    lista.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus();
  }, [itens.length]);
  return (
    <Bloco id="lista-turno" titulo="Lista do início do turno" explicacao="Itens que o caixa confere antes de abrir. Até 30 itens." erro={erro}>
      <Grupo legenda="Itens da lista" explicacao="O caixa confere cada item antes de abrir. Escreva uma tarefa por linha." exemplo="Maquininha ligada, com bateria e papel." className="cfg-lista">
        <ul className="cfg-lista__itens" ref={lista} data-testid="lista-turno">
          {itens.map((item, n) => (
            <li key={item.chave} className="cfg-lista__item">
              <CampoDoGrupo
                rotulo={`Item ${n + 1}`}
                className="cfg-lista__entrada"
                maxLength={120}
                value={item.texto}
                onChange={(e) => {
                  const texto = e.target.value;
                  setItens((l) => l.map((x) => (x.chave === item.chave ? { ...x, texto } : x)));
                }}
              />
              <button type="button" className="cfg-icone-botao" aria-label={`Tirar o item ${n + 1} da lista`} onClick={() => setItens((l) => l.filter((x) => x.chave !== item.chave))}>
                <Icone nome="fechar" />
              </button>
            </li>
          ))}
        </ul>
      </Grupo>
      <div className="cfg-botoes">
        <Botao
          variante="secundario"
          disabled={itens.length >= MAX_ITENS}
          onClick={() => {
            focarUltimo.current = true;
            setItens((l) => [...l, { chave: ++proximaChave, texto: "" }]);
          }}
        >
          <Icone nome="mais" />
          Adicionar item
        </Botao>
      </div>
    </Bloco>
  );
}

/** Terminais: criar e desativar valem na hora (não passam pelo Salvar), como antes; desativar tem "Desfazer". */
function Terminais({ dados, aoMudar }: { dados: Ajustes; aoMudar: (d: Pick<Ajustes, "terminais" | "desativados">) => void }) {
  const [novo, setNovo] = useState<string | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [desfazer, setDesfazer] = useState<{ id: number; nome: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function recarregar() {
    const r = await chamar<Ajustes>("/api/caixa/ajustes");
    // Só os terminais: o que a pessoa digitou nos outros blocos continua.
    if (r.ok && r.dados) aoMudar(r.dados);
  }

  async function criar() {
    setErro("");
    setOk("");
    setOcupado(true);
    const r = await chamar<{ id: number; nome: string }>("/api/caixa/terminais", "POST", { nome: novo ?? "" });
    setOcupado(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setDesfazer(null);
    setNovo(null);
    setOk(`Terminal ${r.dados.nome} criado.`);
    await recarregar();
  }

  async function mudar(t: { id: number; nome: string }, ativo: boolean) {
    setErro("");
    setOk("");
    setDesfazer(null);
    setOcupado(true);
    const r = await chamar<Ajustes>("/api/caixa/terminais/ativo", "POST", { terminalId: t.id, ativo });
    setOcupado(false);
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    aoMudar(r.dados);
    setOk(ativo ? `Terminal ${t.nome} reativado.` : `Terminal ${t.nome} desativado: não aparece mais na abertura do caixa.`);
    if (!ativo) setDesfazer(t);
  }

  return (
    <Bloco
      id="terminais"
      titulo="Terminais"
      explicacao="Os computadores do caixa. Um caixa aberto por terminal e por pessoa. Criar e desativar valem na hora."
      erro={erro}
      largo
    >
      <ul className="cfg-linhas" data-testid="terminais">
        {dados.terminais.map((t) => (
          <li key={t.id} className="cfg-linha">
            <Icone nome="terminal" />
            <span className="cfg-linha__nome">{t.nome}</span>
            <Botao variante="secundario" disabled={ocupado} aria-label={`Desativar o terminal ${t.nome}`} onClick={() => void mudar(t, false)}>
              Desativar
            </Botao>
          </li>
        ))}
      </ul>
      {dados.desativados.length > 0 && (
        <>
          <p className="cfg-subtitulo">Desativados</p>
          <ul className="cfg-linhas" data-testid="terminais-desativados">
            {dados.desativados.map((t) => (
              <li key={t.id} className="cfg-linha cfg-linha--inativa">
                <Icone nome="terminal" />
                <span className="cfg-linha__nome">{t.nome}</span>
                <Botao variante="secundario" disabled={ocupado} aria-label={`Reativar o terminal ${t.nome}`} onClick={() => void mudar(t, true)}>
                  Reativar
                </Botao>
              </li>
            ))}
          </ul>
        </>
      )}
      <div aria-live="polite">
        {ok && (
          <Aviso tipo="sucesso">
            {ok}{" "}
            {desfazer && (
              <Botao variante="secundario" onClick={() => void mudar(desfazer, true)}>
                Desfazer
              </Botao>
            )}
          </Aviso>
        )}
      </div>
      {novo === null ? (
        <div className="cfg-botoes">
          <Botao variante="secundario" onClick={() => setNovo("")}>
            <Icone nome="mais" />
            Novo terminal
          </Botao>
        </div>
      ) : (
        <form
          className="cfg-novo"
          onSubmit={(e) => {
            e.preventDefault();
            void criar();
          }}
        >
          <Campo
            rotulo="Nome do novo terminal"
            explicacao="O nome que o caixa escolhe ao abrir. Vale na hora."
            exemplo="Caixa 2"
            maxLength={30}
            required
            autoFocus
            value={novo}
            onChange={(e) => setNovo(e.target.value)}
            data-testid="novo-terminal"
          />
          <div className="cfg-botoes">
            <Botao type="submit" variante="secundario" disabled={ocupado}>
              Criar terminal
            </Botao>
            <Botao variante="secundario" onClick={() => setNovo(null)}>
              Cancelar
            </Botao>
          </div>
        </form>
      )}
    </Bloco>
  );
}

/** Percentual do desconto de funcionário. Quem não tem configuracao.gerenciar vê só para ler (o servidor diz). */
function DescontoDoFuncionario() {
  const [dados, setDados] = useState<Desconto | null>(null);
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState("");
  const [erroLeitura, setErroLeitura] = useState("");
  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErroLeitura("");
    const r = await chamar<Desconto>("/api/caixa/desconto-funcionario/config");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setValor(String(r.dados.porcento));
    } else setErroLeitura(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);
  const mudou = !!dados?.podeMudar && valor !== String(dados.porcento);
  const quem = useMemo(() => quemPode("configuracao.gerenciar"), []);

  async function salvar(): Promise<boolean> {
    setErro("");
    if (!/^\d{1,3}$/.test(valor.trim())) {
      setErro("Porcentagem inteira, de 1 a 100.");
      return false;
    }
    const r = await chamar<Desconto>("/api/caixa/desconto-funcionario/config", "POST", { porcento: Number(valor.trim()) });
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return false;
    }
    setDados(r.dados);
    setValor(String(r.dados.porcento));
    return true;
  }
  usarPendencia("desconto-funcionario", "Desconto de funcionário", mudou, salvar, () => {
    if (dados) setValor(String(dados.porcento));
    setErro("");
  });

  return (
    <Bloco
      id="desconto-funcionario"
      titulo="Desconto de funcionário"
      explicacao="Percentual de desconto nas compras da equipe. Vale para os próximos descontos; os pedidos antigos não mudam."
      erro={erro}
      testid="desconto-funcionario"
    >
      {!dados && !erroLeitura && <p className="cfg-carregando">Carregando...</p>}
      {!dados && erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} />}
      {dados && !dados.podeMudar && (
        <div className="cfg-leitura" data-testid="desconto-so-leitura">
          <p className="cfg-leitura__valor">{dados.porcento}%</p>
          <p className="cfg-leitura__quem">Só para ler. Quem muda: {quem}.</p>
        </div>
      )}
      {dados?.podeMudar && (
        <Campo
          rotulo="Desconto de funcionário (%)"
          explicacao="O desconto que todo funcionário tem nos produtos da loja."
          exemplo="15"
          inputMode="numeric"
          maxLength={3}
          className="cfg-porcento"
          sufixo="%"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          data-testid="porcento-funcionario"
        />
      )}
    </Bloco>
  );
}

type AvisoDaContaDoFuncionario = { limiteCentavos: number; podeMudar: boolean };

/** Limite do aviso da conta do funcionário: acima dele, a gerência e o financeiro recebem um alerta (uma vez até a próxima quitação). */
function AvisoDaConta() {
  const [dados, setDados] = useState<AvisoDaContaDoFuncionario | null>(null);
  const [valor, setValor] = useState("");
  const [erro, setErro] = useState("");
  const [erroLeitura, setErroLeitura] = useState("");
  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErroLeitura("");
    const r = await chamar<AvisoDaContaDoFuncionario>("/api/caixa/conta-funcionario/aviso");
    if (!vivo()) return;
    if (r.ok && r.dados) {
      setDados(r.dados);
      setValor(reaisNoCampo(r.dados.limiteCentavos));
    } else setErroLeitura(r.mensagem);
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);
  const mudou = !!dados?.podeMudar && centavosDoTexto(valor) !== dados.limiteCentavos;
  const quemMuda = useMemo(() => quemPode("funcionarios.aviso_conta"), []);

  async function salvar(): Promise<boolean> {
    setErro("");
    const c = centavosDoTexto(valor);
    if (c === null) {
      setErro("Digite o valor em reais, como 200,00.");
      return false;
    }
    const r = await chamar<AvisoDaContaDoFuncionario>("/api/caixa/conta-funcionario/aviso", "POST", { limiteCentavos: c });
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return false;
    }
    setDados(r.dados);
    setValor(reaisNoCampo(r.dados.limiteCentavos));
    return true;
  }
  usarPendencia("aviso-conta-funcionario", "Aviso da conta do funcionário", mudou, salvar, () => {
    if (dados) setValor(reaisNoCampo(dados.limiteCentavos));
    setErro("");
  });

  return (
    <Bloco
      id="aviso-conta-funcionario"
      titulo="Aviso da conta do funcionário"
      explicacao="Quando o que um funcionário deve na conta passa deste valor, os sócios, o administrador e o financeiro recebem um alerta. Não há limite de compra: é só o aviso. Só os sócios e o programador mudam o valor."
      erro={erro}
      testid="aviso-conta-funcionario"
    >
      {!dados && !erroLeitura && <p className="cfg-carregando">Carregando...</p>}
      {!dados && erroLeitura && <ErroDaLeitura mensagem={erroLeitura} aoTentarDeNovo={() => void carregar()} />}
      {dados && !dados.podeMudar && (
        <div className="cfg-leitura" data-testid="aviso-conta-so-leitura">
          <p className="cfg-leitura__valor">{reais(dados.limiteCentavos)}</p>
          <p className="cfg-leitura__quem">Só para ler. Quem muda: {quemMuda}.</p>
        </div>
      )}
      {dados?.podeMudar && (
        <Campo
          rotulo="Avisar acima de (R$)"
          explicacao="O valor da conta do funcionário que gera o alerta."
          exemplo="200,00"
          inputMode="decimal"
          className="cfg-dinheiro"
          prefixo="R$"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          data-testid="limite-aviso-conta"
        />
      )}
      {mudou && dados && (
        <Aviso tipo="atencao" data-testid="aviso-limite-conta">
          Ao salvar, {nomesDosCargos(CARGOS_AVISADOS_DA_TOLERANCIA)} recebem um alerta com o valor de antes ({reais(dados.limiteCentavos)}) e o novo.
        </Aviso>
      )}
    </Bloco>
  );
}
