"use client";

/**
 * Entrada de mercadoria (E09 parte 2, decisão 0027): fornecedor da lista, número e data da nota e
 * os itens que chegaram (quantidade na unidade que veio: kg, g, L, ml, un, dz ou uma embalagem do
 * ingrediente), com local, área, validade, lote e, só para quem vê custos, o valor pago. Depois de
 * gravar, oferece anexar a foto da nota. O servidor confere tudo (área, custos, validade).
 * Layout novo (conferência final, decisão 0042), como a ficha técnica e o início do turno: os blocos à esquerda (a nota
 * e os itens, cada item uma parte do bloco com uma linha fina entre eles, sem cartão dentro de cartão), os campos na
 * largura certa com a ajuda no "?", e o resumo fixo à direita com o único botão forte ("Dar entrada em N itens"). O
 * resumo só repete o que a pessoa escolheu (nenhuma conta). Carregando e erro das listas com "Tentar de novo". A mesma
 * chamada (POST /api/estoque/entradas), com o mesmo corpo e a mesma chave contra toque duplo.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Aviso, Botao } from "@erp/interface";
import type { EtiquetaDoLote, Fornecedor, Ingrediente, OpcoesDoJaPago, ValidadeCurta } from "@erp/dominio";
import { centavosDoTexto } from "@erp/dominio/produtos";
import { chamar } from "../../chamar";
import { AjudaRecolhida, Campo, Selecao } from "../../Campo";
import { EstadoDaLista } from "../../lista-padrao";
import { dia, novaChave, podeTentarDeNovo, unidadesDoItem } from "../comum";
import type { ContextoDoEstoque } from "../contexto";
import { NOME_DO_LOCAL, TE } from "../textos";
import { EscrevaNaEtiqueta } from "../EscrevaNaEtiqueta";
import { AnexarFoto } from "./AnexarFoto";

const T = TE.entrada;
type Linha = { id: number; ingredienteId: string; quantidade: string; unidade: string; local: string; area: string; validade: string; lote: string; valor: string };
let proxima = 1;
const linhaVazia = (): Linha => ({ id: proxima++, ingredienteId: "", quantidade: "", unidade: "", local: "guardado", area: "", validade: "", lote: "", valor: "" });

export function EntradaDeMercadoria({ contexto, aoGravar }: { contexto: ContextoDoEstoque; aoGravar: () => void }) {
  const [fornecedores, setFornecedores] = useState<Fornecedor[] | null>(null);
  const [ingredientes, setIngredientes] = useState<Ingrediente[] | null>(null);
  // Sem ingredientes não dá para lançar; sem a lista de fornecedores dá (o fornecedor é opcional): o aviso fica no campo.
  const [erroDosIngredientes, setErroDosIngredientes] = useState<{ mensagem: string; repetir: boolean } | null>(null);
  const [erroDosFornecedores, setErroDosFornecedores] = useState<{ mensagem: string; repetir: boolean } | null>(null);
  const [erro, setErro] = useState("");
  const [fornecedorId, setFornecedorId] = useState("");
  const [numero, setNumero] = useState("");
  const [data, setData] = useState("");
  // Quando a compra vence (E30 PR 6, H11 e H12): opcional; a conta a pagar da compra nasce com ele (quem dá a entrada não vê a
  // conta). Sem ele, a conta vence no prazo de pagamento cadastrado no fornecedor; sem prazo cadastrado, em 30 dias, e o
  // financeiro é avisado para conferir (D37, atualizada em 31/12/2026).
  const [venceEm, setVenceEm] = useState("");
  // A compra JÁ PAGA (E30 PR 6b, H11 e H12): como foi paga (débito ou Pix de uma conta do banco, cartão de crédito da empresa ou
  // dinheiro de um sócio) e qual. A conta a pagar nasce paga (quem dá a entrada não vê a conta). Só para quem vê custos (o "já
  // pago" pede o valor das linhas); as escolhas vêm do servidor (só o nome das contas, dos cartões e dos sócios).
  const [formaPaga, setFormaPaga] = useState<"" | "conta" | "cartao" | "socio">("");
  const [pagoCom, setPagoCom] = useState("");
  const [opcoesPago, setOpcoesPago] = useState<OpcoesDoJaPago | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>(() => [linhaVazia()]);
  const [chave, setChave] = useState(novaChave);
  const [ocupado, setOcupado] = useState(false);
  const [gravada, setGravada] = useState<{ movimentoId: string; repetido: boolean; itens: number; validadeCurta: ValidadeCurta[]; etiquetas: EtiquetaDoLote[] } | null>(null);
  const travado = useRef(false);
  // As áreas desta tela (só as da pessoa): a lista de ingredientes é lida uma vez, ao abrir a aba.
  const minhas = useRef(contexto.areas.map((a) => a.valor));

  const carregarFornecedores = useCallback(async () => {
    const f = await chamar<Fornecedor[]>("/api/cadastros/fornecedores");
    if (!f.ok || !f.dados) return setErroDosFornecedores({ mensagem: f.mensagem, repetir: podeTentarDeNovo(f.status) });
    setFornecedores(f.dados.filter((x) => x.ativo));
    setErroDosFornecedores(null);
  }, []);
  const carregarIngredientes = useCallback(async () => {
    const i = await chamar<{ ingredientes: Ingrediente[] }>("/api/cadastros/ingredientes");
    if (!i.ok || !i.dados) return setErroDosIngredientes({ mensagem: i.mensagem, repetir: podeTentarDeNovo(i.status) });
    setIngredientes(i.dados.ingredientes.filter((x) => x.ativo && minhas.current.includes(x.area)));
    setErroDosIngredientes(null);
  }, []);

  useEffect(() => {
    void carregarFornecedores();
    void carregarIngredientes();
  }, [carregarFornecedores, carregarIngredientes]);
  useEffect(() => {
    if (!contexto.podeVerCusto) return;
    void chamar<OpcoesDoJaPago>("/api/estoque/entradas/pago").then((r) => {
      if (r.ok && r.dados) setOpcoesPago(r.dados);
    });
  }, [contexto.podeVerCusto]);
  const escolhasDoPago = formaPaga === "conta" ? (opcoesPago?.contas ?? []) : formaPaga === "cartao" ? (opcoesPago?.cartoes ?? []) : formaPaga === "socio" ? (opcoesPago?.socios ?? []) : [];

  const mudar = (id: number, campo: keyof Linha, valor: string) =>
    setLinhas((ls) =>
      ls.map((l) => {
        if (l.id !== id) return l;
        if (campo !== "ingredienteId") return { ...l, [campo]: valor };
        const ing = ingredientes?.find((x) => String(x.id) === valor);
        return { ...l, ingredienteId: valor, unidade: ing ? unidadesDoItem(ing.unidadeBase)[0]!.valor : "", area: ing?.area ?? "" };
      }),
    );

  async function gravar() {
    if (travado.current) return;
    setErro("");
    const itens: Record<string, unknown>[] = [];
    for (const [k, l] of linhas.entries()) {
      let valorCentavos: number | undefined;
      if (contexto.podeVerCusto && l.valor.trim()) {
        const c = centavosDoTexto(l.valor);
        if (c === null) return setErro(`${T.itemN(k + 1)}: valor em reais, como 137,70.`);
        valorCentavos = c;
      }
      itens.push({
        ...(l.ingredienteId ? { ingredienteId: Number(l.ingredienteId) } : {}),
        quantidade: l.quantidade,
        ...(l.unidade ? { unidade: l.unidade } : {}),
        local: l.local,
        ...(l.area ? { area: l.area } : {}),
        ...(l.validade ? { validade: l.validade } : {}),
        ...(l.lote.trim() ? { lote: l.lote } : {}),
        ...(valorCentavos !== undefined ? { valorCentavos } : {}),
      });
    }
    if (formaPaga && !pagoCom) return setErro(formaPaga === "socio" ? "Escolha o sócio que pagou a compra." : formaPaga === "cartao" ? "Escolha o cartão em que a compra foi paga." : "Escolha a conta do banco de onde saiu o dinheiro.");
    const pago = formaPaga === "socio" ? { forma: "socio", socioId: Number(pagoCom) } : formaPaga ? { forma: formaPaga, contaId: Number(pagoCom) } : null;
    travado.current = true;
    setOcupado(true);
    const r = await chamar<{ movimentoId: string; repetido: boolean; validadeCurta?: ValidadeCurta[]; etiquetas?: EtiquetaDoLote[] }>("/api/estoque/entradas", "POST", {
      chave,
      ...(fornecedorId ? { fornecedorId: Number(fornecedorId) } : {}),
      ...(numero.trim() ? { notaNumero: numero } : {}),
      ...(data ? { notaData: data } : {}),
      ...(venceEm && !pago ? { venceEm } : {}),
      ...(pago ? { pago } : {}),
      itens,
    });
    travado.current = false;
    setOcupado(false);
    // A chave troca SÓ quando o servidor grava (2xx), em `outra()`. Na recusa (4xx), no 5xx e sem conexão ela fica: o 409 "já foi
    // gravado com outros dados" quer dizer que a 1ª tentativa GRAVOU (a resposta se perdeu); com chave nova, o toque seguinte
    // gravaria de novo. A recusa comum desfaz a transação e não guarda a chave: reenviar com ela, corrigido, grava normal
    // (revisão do PR 711).
    if (!r.ok || !r.dados) return setErro(r.mensagem);
    setGravada({ ...r.dados, itens: itens.length, validadeCurta: r.dados.validadeCurta ?? [], etiquetas: r.dados.etiquetas ?? [] });
    aoGravar();
  }

  function outra() {
    setGravada(null);
    setFornecedorId("");
    setNumero("");
    setData("");
    setVenceEm("");
    setFormaPaga("");
    setPagoCom("");
    setLinhas([linhaVazia()]);
    setChave(novaChave());
    setErro("");
  }

  if (gravada)
    return (
      <div className="est-entrada-feita">
        <Aviso tipo="sucesso" data-testid="entrada-gravada">
          {gravada.repetido ? T.repetida : T.gravada(gravada.itens)}
        </Aviso>
        {/* Ideia nº 16: o texto de cada etiqueta, para escrever no pacote antes de guardar. */}
        <EscrevaNaEtiqueta etiquetas={gravada.etiquetas} tipo="entrada" nivel={2} />
        {/* D4a: a entrada valeu; é só um alerta para falar com o fornecedor. */}
        {gravada.validadeCurta.length > 0 && (
          <Aviso tipo="atencao" data-testid="validade-curta">
            <p>{T.validadeCurta}</p>
            <ul>
              {gravada.validadeCurta.map((c, k) => (
                <li key={`${c.itemId}-${k}`}>{T.validadeCurtaItem(c.nome, dia(c.validade).slice(0, 5), c.dias, c.minimoDias)}</li>
              ))}
            </ul>
          </Aviso>
        )}
        <AnexarFoto movimentoId={gravada.movimentoId} />
        <div className="hor-secao__botoes">
          <Botao onClick={outra}>{T.outra}</Botao>
        </div>
      </div>
    );

  // Sem a lista de ingredientes não dá para lançar: carregando ou erro com "Tentar de novo". A de fornecedores só
  // segura o formulário enquanto carrega; se falhar, dá para lançar sem fornecedor (o aviso fica no campo).
  if (!ingredientes || (!fornecedores && !erroDosFornecedores))
    return (
      <EstadoDaLista
        carregando={!erroDosIngredientes}
        erro={erroDosIngredientes?.mensagem ?? ""}
        vazio={null}
        textoCarregando={T.carregando}
        aoTentarDeNovo={
          erroDosIngredientes?.repetir
            ? () => {
                setErroDosIngredientes(null);
                void carregarIngredientes();
              }
            : undefined
        }
      >
        {null}
      </EstadoDaLista>
    );

  const unidadesDe = (l: Linha) => {
    const ing = ingredientes.find((x) => String(x.id) === l.ingredienteId);
    return ing ? unidadesDoItem(ing.unidadeBase, ing.conversoes.filter((c) => c.ativo).map((c) => c.nome)) : [];
  };
  const fornecedor = (fornecedores ?? []).find((f) => String(f.id) === fornecedorId);

  return (
    <form
      className="est-entrada"
      data-testid="form-entrada"
      onSubmit={(e) => {
        e.preventDefault();
        void gravar();
      }}
    >
      <div className="est-entrada__blocos">
        <AjudaRecolhida>
          <section className="hor-secao est-entrada__bloco" aria-labelledby="est-nota">
            <h2 id="est-nota">{T.nota}</h2>
            <div className="est-entrada__linha">
              <div className="est-entrada__campo est-entrada__campo--largo">
                <Selecao
                  rotulo={T.fornecedor}
                  explicacao={T.fornecedorAjuda}
                  exemplo={T.fornecedorExemplo}
                  value={fornecedorId}
                  onChange={(e) => setFornecedorId(e.target.value)}
                  opcoes={[{ valor: "", texto: T.semFornecedor }, ...(fornecedores ?? []).map((f) => ({ valor: String(f.id), texto: f.nome }))]}
                />
                {erroDosFornecedores && (
                  <div className="lp-estado est-entrada__aviso" data-testid="erro-dos-fornecedores">
                    <Aviso tipo="atencao">{T.semListaDeFornecedores(erroDosFornecedores.mensagem)}</Aviso>
                    {erroDosFornecedores.repetir && (
                      <Botao
                        variante="secundario"
                        onClick={() => {
                          setErroDosFornecedores(null);
                          void carregarFornecedores();
                        }}
                      >
                        Tentar de novo
                      </Botao>
                    )}
                  </div>
                )}
              </div>
              <div className="est-entrada__campo est-entrada__campo--numero">
                <Campo rotulo={T.numero} explicacao={T.numeroAjuda} exemplo={T.numeroExemplo} value={numero} maxLength={60} onChange={(e) => setNumero(e.target.value)} />
              </div>
              <div className="est-entrada__campo est-entrada__campo--data">
                <Campo rotulo={T.data} explicacao={T.dataAjuda} exemplo={T.dataExemplo} type="date" value={data} onChange={(e) => setData(e.target.value)} />
              </div>
              {!formaPaga && (
              <div className="est-entrada__campo est-entrada__campo--data">
                <Campo
                  rotulo="Vence em (opcional)"
                  explicacao="Quando a compra precisa ser paga (a data do boleto). Vai para o financeiro, que paga. Em branco, vale o prazo de pagamento cadastrado no fornecedor."
                  exemplo="Boleto para daqui a 28 dias"
                  type="date"
                  value={venceEm}
                  onChange={(e) => setVenceEm(e.target.value)}
                  data-testid="vence-em"
                />
              </div>
              )}
            </div>
            {contexto.podeVerCusto && opcoesPago && (
              <div className="est-entrada__linha">
                <div className="est-entrada__campo est-entrada__campo--largo">
                  <Selecao
                    rotulo="Já pago? (opcional)"
                    explicacao="Se a compra já foi paga, diga como. A conta a pagar nasce paga e ninguém paga de novo. Precisa do fornecedor e do valor de todas as linhas."
                    exemplo="Paguei no mercado com o cartão da empresa"
                    value={formaPaga}
                    onChange={(e) => {
                      setFormaPaga(e.target.value as typeof formaPaga);
                      setPagoCom("");
                    }}
                    data-testid="ja-pago"
                    opcoes={[
                      { valor: "", texto: "Não: vai ser paga depois" },
                      { valor: "conta", texto: "Débito ou Pix de uma conta do banco" },
                      { valor: "cartao", texto: "Cartão de crédito da empresa" },
                      { valor: "socio", texto: "Dinheiro de um sócio" },
                    ]}
                  />
                </div>
                {formaPaga && (
                  <div className="est-entrada__campo est-entrada__campo--largo">
                    <Selecao
                      rotulo={formaPaga === "socio" ? "Sócio que pagou" : formaPaga === "cartao" ? "Cartão" : "Conta do banco"}
                      explicacao={
                        formaPaga === "socio"
                          ? "O dinheiro saiu do bolso do sócio: entra como aporte dele, e a conta fica paga."
                          : formaPaga === "cartao"
                            ? "A compra fica paga hoje e entra na fatura deste cartão (o financeiro paga a fatura)."
                            : "A conta do banco de onde saiu o débito ou o Pix."
                      }
                      exemplo={formaPaga === "socio" ? "O sócio investidor" : formaPaga === "cartao" ? "Cartão Itaú" : "Itaú"}
                      value={pagoCom}
                      onChange={(e) => setPagoCom(e.target.value)}
                      data-testid="ja-pago-com"
                      opcoes={[{ valor: "", texto: escolhasDoPago.length ? "Escolha" : "Nenhum cadastrado: peça ao financeiro" }, ...escolhasDoPago.map((x) => ({ valor: String(x.id), texto: x.nome }))]}
                    />
                  </div>
                )}
              </div>
            )}
          </section>
          <section className="hor-secao est-entrada__bloco" aria-labelledby="est-itens-da-nota">
            <h2 id="est-itens-da-nota">{T.itens}</h2>
            <ol className="est-entrada__itens">
              {linhas.map((l, k) => (
                <li key={l.id} className="est-entrada__item" data-testid={`linha-da-entrada-${k + 1}`}>
                  <fieldset className="est-entrada__campos">
                    <legend className="ajuda__so-leitor">{T.itemN(k + 1)}</legend>
                    <div className="est-entrada__cabeca-do-item">
                      <span className="est-entrada__titulo-do-item" aria-hidden="true">
                        {T.itemN(k + 1)}
                      </span>
                      {linhas.length > 1 && (
                        <Botao variante="secundario" className="est-entrada__tirar" onClick={() => setLinhas((ls) => ls.filter((x) => x.id !== l.id))}>
                          {T.tirarItem(k + 1)}
                        </Botao>
                      )}
                    </div>
                    <div className="est-entrada__linha">
                      <div className="est-entrada__campo est-entrada__campo--largo">
                        <Selecao
                          rotulo={T.item}
                          explicacao={T.itemAjuda}
                          exemplo={T.itemExemplo}
                          value={l.ingredienteId}
                          onChange={(e) => mudar(l.id, "ingredienteId", e.target.value)}
                          opcoes={[{ valor: "", texto: T.escolhaItem }, ...ingredientes.map((i) => ({ valor: String(i.id), texto: i.nome }))]}
                        />
                      </div>
                      <div className="est-entrada__campo est-entrada__campo--curto">
                        <Campo rotulo={TE.form.quantidade} explicacao={TE.form.quantidadeAjuda} exemplo={TE.form.quantidadeExemplo} inputMode="decimal" value={l.quantidade} onChange={(e) => mudar(l.id, "quantidade", e.target.value)} />
                      </div>
                      <div className="est-entrada__campo est-entrada__campo--unidade">
                        <Selecao rotulo={TE.form.unidade} explicacao={TE.form.unidadeAjuda} exemplo={TE.form.unidadeExemplo} value={l.unidade} onChange={(e) => mudar(l.id, "unidade", e.target.value)} opcoes={unidadesDe(l).length ? unidadesDe(l) : [{ valor: "", texto: "-" }]} />
                      </div>
                      {contexto.podeVerCusto && (
                        <div className="est-entrada__campo est-entrada__campo--valor">
                          <Campo rotulo={T.valor} explicacao={T.valorAjuda} exemplo={T.valorExemplo} inputMode="decimal" value={l.valor} maxLength={20} onChange={(e) => mudar(l.id, "valor", e.target.value)} />
                        </div>
                      )}
                    </div>
                    <div className="est-entrada__linha">
                      <div className="est-entrada__campo est-entrada__campo--local">
                        <Selecao
                          rotulo={TE.form.local}
                          explicacao={TE.form.localAjuda}
                          exemplo={TE.form.localExemplo}
                          value={l.local}
                          onChange={(e) => mudar(l.id, "local", e.target.value)}
                          opcoes={Object.entries(NOME_DO_LOCAL).map(([valor, texto]) => ({ valor, texto }))}
                        />
                      </div>
                      <div className="est-entrada__campo est-entrada__campo--area">
                        <Selecao rotulo={TE.form.area} explicacao={TE.form.areaAjuda} exemplo={TE.form.areaExemplo} value={l.area} onChange={(e) => mudar(l.id, "area", e.target.value)} opcoes={[{ valor: "", texto: "Área do cadastro" }, ...contexto.areas]} />
                      </div>
                      <div className="est-entrada__campo est-entrada__campo--data">
                        <Campo rotulo={TE.form.validade} explicacao="Último dia em que pode ser usado. Vazia: sem validade." exemplo={TE.form.validadeExemplo} type="date" value={l.validade} onChange={(e) => mudar(l.id, "validade", e.target.value)} />
                      </div>
                      <div className="est-entrada__campo est-entrada__campo--lote">
                        <Campo rotulo={TE.form.codigoLote} explicacao={TE.form.codigoLoteAjuda} exemplo={TE.form.codigoLoteExemplo} value={l.lote} maxLength={60} onChange={(e) => mudar(l.id, "lote", e.target.value)} />
                      </div>
                    </div>
                  </fieldset>
                </li>
              ))}
            </ol>
            <div className="hor-secao__botoes">
              <Botao variante="secundario" onClick={() => setLinhas((ls) => [...ls, linhaVazia()])}>
                {T.adicionarItem}
              </Botao>
            </div>
          </section>
        </AjudaRecolhida>
      </div>
      {/* Resumo fixo com o botão forte (como a ficha técnica e o início do turno): só o que a pessoa escolheu. */}
      <aside className="est-entrada__lado" aria-labelledby="est-entrada-resumo" data-testid="resumo-da-entrada">
        <h2 id="est-entrada-resumo" className="est-entrada__lado-titulo">
          {T.resumo}
        </h2>
        <dl className="est-entrada__resumo">
          <div>
            <dt>{T.resumoFornecedor}</dt>
            <dd>{fornecedor?.nome ?? T.semFornecedor}</dd>
          </div>
          <div>
            <dt>{T.resumoNota}</dt>
            <dd>
              {numero.trim() ? T.numeroDaNota(numero.trim()) : T.semNumero}
              {data ? `, ${dia(data)}` : ""}
            </dd>
          </div>
          {formaPaga && (
            <div>
              <dt>Pagamento</dt>
              <dd data-testid="resumo-pago">
                {`Já pago ${formaPaga === "socio" ? "pelo sócio" : formaPaga === "cartao" ? "no cartão" : "na conta"}${pagoCom ? ` ${escolhasDoPago.find((x) => String(x.id) === pagoCom)?.nome ?? ""}` : ""}`}
              </dd>
            </div>
          )}
          <div>
            <dt>{T.resumoItens}</dt>
            <dd>{T.itensNaNota(linhas.length)}</dd>
          </div>
        </dl>
        {erro && (
          <Aviso tipo="perigo" data-testid="erro-da-entrada">
            {erro}
          </Aviso>
        )}
        <Botao type="submit" disabled={ocupado} aria-busy={ocupado} className="est-entrada__botao">
          {ocupado ? TE.form.gravando : T.gravar(linhas.length)}
        </Botao>
      </aside>
    </form>
  );
}
