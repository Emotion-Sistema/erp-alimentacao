"use client";

/**
 * Gavetas da aba Potes de sorvete (decisão 0042: à direita; no celular, folha de baixo). Cada envio leva a chave
 * contra toque duplo (`useEnvio`); o servidor confere a permissão e as regras de novo.
 * - Sabor: Potes (no buffet, guardados, "Acabou" e perda), Linhas e cadastro, Histórico. O forte do rodapé é o
 *   "Trocar pote" (na aba Potes) ou o "Salvar" (na aba Linhas).
 * - Receber, Contar e Novo sabor.
 */
import { useEffect, useId, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone, SeloDeSituacao } from "@erp/interface";
import { DIAS_DO_RECEBIMENTO_ATRASADO, DIAS_MAXIMOS_DA_VALIDADE, MOTIVOS_DE_PERDA_DO_POTE, NOME_DA_SOBRA, NOME_DO_MOTIVO_DO_POTE, NOME_DO_MOVIMENTO_DO_POTE, SOBRAS, type MovimentoDoSabor, type PainelDosPotes, type SaborNoPainel } from "@erp/dominio/potes";
import { AjudaRecolhida, AreaDeTexto, Campo, Marcador, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { JanelaModal } from "../../cadastros/JanelaModal";
import { formatarDataHora } from "../../formatar";
import { AbasDaGaveta, PainelDaAba } from "../../lista-padrao";
import { hojeNaLoja, somarDias } from "../comum";
import { useEnvio } from "../envio";
import { TP } from "./textos";

type AoGravar = (mensagem: string) => void;
const hojeMais = (dias: number) => somarDias(hojeNaLoja(), dias);
const inteiroOuNulo = (t: string) => (t.trim() === "" ? null : Number(t));
const ehInteiro = (t: string) => /^\d{1,3}$/.test(t.trim());

// ---------------------------------------------------------------- formulário do sabor (novo e aba Linhas)

type DadosDoSabor = { nome: string; saudavel: string; emergencia: string; ativo: boolean };

function FormularioDoSabor({ id, inicial, comAtivo, aoEnviar }: { id: string; inicial: DadosDoSabor; comAtivo: boolean; aoEnviar: (d: DadosDoSabor) => void }) {
  const [d, setD] = useState(inicial);
  function enviar(e: FormEvent) {
    e.preventDefault();
    aoEnviar(d);
  }
  return (
    <form id={id} className="pts-form" onSubmit={enviar} noValidate>
      <AjudaRecolhida>
        <Campo rotulo={TP.nome} explicacao={TP.nomeExplicacao} exemplo={TP.nomeExemplo} value={d.nome} maxLength={60} required onChange={(e) => setD({ ...d, nome: e.target.value })} />
        <div className="pts-form__linha">
          <Campo rotulo={TP.saudavel} explicacao={TP.saudavelExplicacao} exemplo={TP.saudavelExemplo} inputMode="numeric" value={d.saudavel} onChange={(e) => setD({ ...d, saudavel: e.target.value })} />
          <Campo rotulo={TP.emergencia} explicacao={TP.emergenciaExplicacao} exemplo={TP.emergenciaExemplo} inputMode="numeric" value={d.emergencia} onChange={(e) => setD({ ...d, emergencia: e.target.value })} />
        </div>
        {comAtivo && <Marcador rotulo={TP.ativo} explicacao={TP.ativoExplicacao} exemplo={TP.ativoExemplo} checked={d.ativo} onChange={(e) => setD({ ...d, ativo: e.target.checked })} />}
      </AjudaRecolhida>
    </form>
  );
}

/** Confere na tela o que o servidor também confere (só para a mensagem chegar antes). */
function conferirSabor(d: DadosDoSabor): string {
  if (!d.nome.trim()) return "Escreva o nome do sabor.";
  if ((d.saudavel.trim() && !ehInteiro(d.saudavel)) || (d.emergencia.trim() && !ehInteiro(d.emergencia))) return "Linha: um número inteiro de potes, de 0 a 999.";
  return "";
}
const corpoDoSabor = (d: DadosDoSabor, comAtivo: boolean) => ({ nome: d.nome.trim(), saudavel: inteiroOuNulo(d.saudavel), emergencia: inteiroOuNulo(d.emergencia), ...(comAtivo ? { ativo: d.ativo } : {}) });

export function GavetaNovoSabor({ aoFechar, aoGravar }: { aoFechar: () => void; aoGravar: AoGravar }) {
  const idForm = useId();
  const [sujo, setSujo] = useState(false);
  const envio = useEnvio();
  async function criar(d: DadosDoSabor) {
    const erro = conferirSabor(d);
    if (erro) return envio.setErro(erro);
    if (await envio.enviar("/api/estoque/sorvete/sabores", corpoDoSabor(d, false))) {
      aoGravar(TP.criado(d.nome.trim()));
      aoFechar();
    }
  }
  return (
    <JanelaModal
      titulo={TP.novoSabor}
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-novo-sabor"
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            {TP.cancelar}
          </Botao>
          <Botao type="submit" form={idForm} disabled={envio.ocupado}>
            {TP.criar}
          </Botao>
        </>
      }
    >
      <div className="pts-gaveta">
        {envio.erro && <Aviso tipo="perigo">{envio.erro}</Aviso>}
        <FormularioDoSabor id={idForm} inicial={{ nome: "", saudavel: "", emergencia: "", ativo: true }} comAtivo={false} aoEnviar={(d) => void criar(d)} />
      </div>
    </JanelaModal>
  );
}

// ---------------------------------------------------------------- gaveta do sabor

type AbaDoSabor = "potes" | "linhas" | "historico";

export function GavetaDoSabor({ sabor, trocaComSobra, aoFechar, aoGravar }: { sabor: SaborNoPainel; trocaComSobra: boolean; aoFechar: () => void; aoGravar: AoGravar }) {
  const prefixo = useId();
  const idForm = useId();
  const [aba, setAba] = useState<AbaDoSabor>("potes");
  const [sujo, setSujo] = useState(false);
  const [sobra, setSobra] = useState(trocaComSobra ? "1" : "0");
  const troca = useEnvio();
  const fim = useEnvio();
  const salvar = useEnvio();
  const erro = troca.erro || fim.erro || salvar.erro;

  async function trocar() {
    const r = await troca.enviar<{ aberto: { validade: string | null; lote: string | null } | null }>("/api/estoque/sorvete/trocar", {
      saborId: sabor.id,
      poteEmUsoId: sabor.emUso?.id ?? null,
      sobraQuartos: sabor.emUso ? Number(sobra) : 0,
    });
    if (r) {
      aoGravar(TP.trocou(sabor.nome, r.aberto?.validade ?? null, r.aberto?.lote ?? null));
      aoFechar();
    }
  }
  async function acabou() {
    if (!sabor.emUso) return;
    if (await fim.enviar("/api/estoque/sorvete/acabou", { saborId: sabor.id, poteEmUsoId: sabor.emUso.id, sobraQuartos: Number(sobra) })) {
      aoGravar(TP.acabouFeito(sabor.nome));
      aoFechar();
    }
  }
  async function gravarSabor(d: DadosDoSabor) {
    const e = conferirSabor(d);
    if (e) return salvar.setErro(e);
    if (await salvar.enviar("/api/estoque/sorvete/sabores", { id: sabor.id, ...corpoDoSabor(d, true) })) {
      aoGravar(TP.salvo(d.nome.trim()));
      aoFechar();
    }
  }

  const forte =
    aba === "potes" && sabor.ativo ? (
      <Botao onClick={() => void trocar()} disabled={troca.ocupado} data-testid="trocar-na-gaveta">
        <Icone nome="desfazer" />
        {sabor.emUso ? TP.trocar : TP.abrir}
      </Botao>
    ) : aba === "linhas" ? (
      <Botao type="submit" form={idForm} disabled={salvar.ocupado}>
        {TP.salvar}
      </Botao>
    ) : null;

  return (
    <JanelaModal
      titulo={sabor.nome}
      tituloVisivel={sabor.nome}
      sujo={sujo && aba === "linhas"}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-do-sabor"
      topo={
        <AbasDaGaveta
          prefixo={prefixo}
          atual={aba}
          aoEscolher={(a) => setAba(a as AbaDoSabor)}
          abas={[
            { id: "potes", nome: TP.abasDoSabor.potes },
            { id: "linhas", nome: TP.abasDoSabor.linhas },
            { id: "historico", nome: TP.abasDoSabor.historico },
          ]}
        />
      }
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            {TP.fechar}
          </Botao>
          {forte}
        </>
      }
    >
      <div className="pts-gaveta">
        {erro && (
          <Aviso tipo="perigo" data-testid="erro-na-gaveta">
            {erro}
          </Aviso>
        )}
        <PainelDaAba id="potes" atual={aba} prefixo={prefixo}>
          <div className="pts-gaveta">
            <section className="pts-bloco" aria-labelledby={`${prefixo}-buffet`}>
              <h3 id={`${prefixo}-buffet`}>{TP.emUsoTitulo}</h3>
              {sabor.emUso ? (
                <>
                  <p className="pts-pote" data-testid="pote-em-uso">
                    <strong>{TP.validadeLote(sabor.emUso.validade, sabor.emUso.lote)}</strong>
                    <span className="pts-suave">{TP.abertoPor(formatarDataHora(sabor.emUso.abertoEm), sabor.emUso.abertoPor)}</span>
                  </p>
                  <AjudaRecolhida>
                    <Selecao
                      rotulo={TP.sobra}
                      explicacao={TP.sobraExplicacao}
                      exemplo={TP.sobraExemplo}
                      opcoes={SOBRAS.map((q) => ({ valor: String(q), texto: NOME_DA_SOBRA[q]! }))}
                      value={sobra}
                      onChange={(e) => setSobra(e.target.value)}
                      autoFocus={trocaComSobra}
                    />
                  </AjudaRecolhida>
                  <Botao variante="secundario" onClick={() => void acabou()} disabled={fim.ocupado} data-testid="pote-acabou">
                    {TP.acabou}
                  </Botao>
                </>
              ) : (
                <p className="pts-suave">{TP.nadaEmUso}</p>
              )}
            </section>
            <section className="pts-bloco" aria-labelledby={`${prefixo}-guardados`}>
              <h3 id={`${prefixo}-guardados`}>{TP.guardadosTitulo(sabor.potes.length)}</h3>
              {sabor.potes.length === 0 ? (
                <p className="pts-suave">{TP.nadaGuardado}</p>
              ) : (
                <>
                  <p className="pts-suave">{TP.ordemDaTroca}</p>
                  <ul className="pts-potes" data-testid="potes-guardados">
                    {sabor.potes.map((p) => (
                      <li key={p.id} className="pts-potes__item">
                        <span>
                          <strong>{TP.validadeLote(p.validade, p.lote)}</strong>
                          <span className="pts-suave"> {TP.recebidoEm(p.recebidoEm)}</span>
                        </span>
                        {p.vencido ? <SeloDeSituacao situacao="urgente">{TP.vencido}</SeloDeSituacao> : p.perto ? <SeloDeSituacao situacao="atencao">{TP.venceLogo}</SeloDeSituacao> : null}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
            {(sabor.potes.length > 0 || sabor.emUso) && <FormularioDePerda sabor={sabor} aoGravar={aoGravar} aoFechar={aoFechar} />}
          </div>
        </PainelDaAba>
        <PainelDaAba id="linhas" atual={aba} prefixo={prefixo}>
          <FormularioDoSabor
            id={idForm}
            inicial={{ nome: sabor.nome, saudavel: sabor.saudavel === null ? "" : String(sabor.saudavel), emergencia: sabor.emergencia === null ? "" : String(sabor.emergencia), ativo: sabor.ativo }}
            comAtivo
            aoEnviar={(d) => void gravarSabor(d)}
          />
        </PainelDaAba>
        <PainelDaAba id="historico" atual={aba} prefixo={prefixo}>
          {aba === "historico" && <HistoricoDoSabor saborId={sabor.id} />}
        </PainelDaAba>
      </div>
    </JanelaModal>
  );
}

function FormularioDePerda({ sabor, aoGravar, aoFechar }: { sabor: SaborNoPainel; aoGravar: AoGravar; aoFechar: () => void }) {
  const [lugar, setLugar] = useState<"guardado" | "em_uso">(sabor.potes.length > 0 ? "guardado" : "em_uso");
  const [quantidade, setQuantidade] = useState("1");
  const [motivo, setMotivo] = useState("");
  const [observacao, setObservacao] = useState("");
  const envio = useEnvio();
  async function registrar(e: FormEvent) {
    e.preventDefault();
    if (!motivo) return envio.setErro("Escolha o motivo da perda.");
    if (motivo === "outro" && !observacao.trim()) return envio.setErro("Escreva o motivo na observação.");
    if (lugar === "guardado" && !/^\d{1,2}$/.test(quantidade.trim())) return envio.setErro("Quantidade: de 1 a 50 potes.");
    const corpo =
      lugar === "em_uso"
        ? { saborId: sabor.id, lugar, poteId: sabor.emUso?.id, motivo, observacao: observacao.trim() }
        : { saborId: sabor.id, lugar, quantidade: Number(quantidade), motivo, observacao: observacao.trim() };
    if (await envio.enviar("/api/estoque/sorvete/perda", corpo)) {
      aoGravar(TP.perdaFeita(sabor.nome));
      aoFechar();
    }
  }
  return (
    <form className="pts-bloco pts-form" onSubmit={(e) => void registrar(e)} noValidate data-testid="formulario-de-perda">
      <h3>{TP.perdaTitulo}</h3>
      {envio.erro && <Aviso tipo="perigo">{envio.erro}</Aviso>}
      <AjudaRecolhida>
        <div className="pts-form__linha">
          <Selecao
            rotulo={TP.perdaDeOnde}
            explicacao={TP.perdaDeOndeExplicacao}
            exemplo={TP.perdaDeOndeExemplo}
            opcoes={[...(sabor.potes.length > 0 ? [{ valor: "guardado", texto: TP.guardado }] : []), ...(sabor.emUso ? [{ valor: "em_uso", texto: TP.emUso }] : [])]}
            value={lugar}
            onChange={(e) => setLugar(e.target.value as "guardado" | "em_uso")}
          />
          {lugar === "guardado" && <Campo rotulo={TP.quantos} explicacao={TP.quantosExplicacao} exemplo={TP.quantosExemplo} inputMode="numeric" value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />}
        </div>
        <Selecao
          rotulo={TP.motivo}
          explicacao={TP.motivoExplicacao}
          exemplo={TP.motivoExemplo}
          opcoes={[{ valor: "", texto: TP.escolha }, ...MOTIVOS_DE_PERDA_DO_POTE.map((m) => ({ valor: m, texto: NOME_DO_MOTIVO_DO_POTE[m] }))]}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
        />
        <AreaDeTexto rotulo={TP.observacao} explicacao={TP.observacaoExplicacao} exemplo={TP.observacaoExemplo} rows={2} maxLength={500} value={observacao} onChange={(e) => setObservacao(e.target.value)} />
      </AjudaRecolhida>
      <Botao type="submit" variante="secundario" disabled={envio.ocupado} data-testid="registrar-perda">
        {TP.registrarPerda}
      </Botao>
    </form>
  );
}

function HistoricoDoSabor({ saborId }: { saborId: number }) {
  const [movs, setMovs] = useState<MovimentoDoSabor[] | null>(null);
  const [erro, setErro] = useState("");
  const [versao, setVersao] = useState(0);
  useEffect(() => {
    let vivo = true;
    void chamar<MovimentoDoSabor[]>(`/api/estoque/sorvete/movimentos?saborId=${saborId}`).then((r) => {
      if (!vivo) return;
      if (r.ok && r.dados) {
        setMovs(r.dados);
        setErro("");
      } else setErro(r.mensagem);
    });
    return () => {
      vivo = false;
    };
  }, [saborId, versao]);
  if (erro)
    return (
      <div className="pts-bloco">
        <Aviso tipo="perigo">{erro}</Aviso>
        <Botao variante="secundario" onClick={() => setVersao((v) => v + 1)}>
          Tentar de novo
        </Botao>
      </div>
    );
  if (!movs) return <p aria-busy="true">{TP.carregandoHistorico}</p>;
  if (movs.length === 0) return <p className="hor-vazio">{TP.historicoVazio}</p>;
  return (
    <ul className="est-historico" data-testid="historico-do-sabor">
      {movs.map((m) => (
        <li key={m.id} className="est-mov">
          <span className="est-mov__cabeca">
            <strong>{NOME_DO_MOVIMENTO_DO_POTE[m.tipo]}</strong>
            <span className="est-mov__quando">
              {formatarDataHora(m.em)}, {m.autor}
            </span>
          </span>
          <p className="est-mov__obs">{m.detalhe}</p>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------- receber

type LinhaDoRecebimento = { chave: number; saborId: string; quantidade: string; lote: string; validade: string };

export function GavetaDeReceber({ sabores, hoje, aoFechar, aoGravar }: { sabores: SaborNoPainel[]; hoje: string; aoFechar: () => void; aoGravar: AoGravar }) {
  const idForm = useId();
  const [sujo, setSujo] = useState(false);
  const [data, setData] = useState(hoje);
  const [proxima, setProxima] = useState(2);
  const [linhas, setLinhas] = useState<LinhaDoRecebimento[]>([{ chave: 1, saborId: "", quantidade: "1", lote: "", validade: "" }]);
  const envio = useEnvio();
  const mudar = (chave: number, campo: Partial<LinhaDoRecebimento>) => setLinhas((ls) => ls.map((l) => (l.chave === chave ? { ...l, ...campo } : l)));
  async function receber(e: FormEvent) {
    e.preventDefault();
    if (linhas.some((l) => !l.saborId)) return envio.setErro(TP.faltaSabor);
    if (linhas.some((l) => !/^\d{1,2}$/.test(l.quantidade.trim()))) return envio.setErro("Quantidade: de 1 a 50 potes.");
    if (linhas.some((l) => !l.validade)) return envio.setErro("Escreva a validade de cada linha.");
    const itens = linhas.map((l) => ({ saborId: Number(l.saborId), quantidade: Number(l.quantidade), validade: l.validade, ...(l.lote.trim() ? { lote: l.lote.trim() } : {}) }));
    if (await envio.enviar("/api/estoque/sorvete/receber", { recebidoEm: data, itens })) {
      aoGravar(TP.recebidos(itens.reduce((n, i) => n + i.quantidade, 0)));
      aoFechar();
    }
  }
  const opcoes = [{ valor: "", texto: TP.escolha }, ...sabores.map((s) => ({ valor: String(s.id), texto: s.nome }))];
  return (
    <JanelaModal
      titulo={TP.receberTitulo}
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-receber"
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            {TP.cancelar}
          </Botao>
          <Botao type="submit" form={idForm} disabled={envio.ocupado} data-testid="confirmar-recebimento">
            {TP.receber}
          </Botao>
        </>
      }
    >
      <form id={idForm} className="pts-gaveta pts-form" onSubmit={(e) => void receber(e)} noValidate>
        <p className="hor-tela__intro">{TP.receberIntro}</p>
        {envio.erro && <Aviso tipo="perigo">{envio.erro}</Aviso>}
        <AjudaRecolhida>
          <Campo rotulo={TP.dataDoRecebimento} explicacao={TP.dataExplicacao} exemplo={TP.dataExemplo} type="date" min={somarDias(hoje, -DIAS_DO_RECEBIMENTO_ATRASADO)} max={hoje} value={data} onChange={(e) => setData(e.target.value)} />
          {linhas.map((l, i) => (
            <fieldset key={l.chave} className="pts-linha-receber" data-testid="linha-do-recebimento">
              <legend>{TP.linhaN(i + 1)}</legend>
              <div className="pts-form__linha">
                <Selecao rotulo={TP.sabor} explicacao={TP.saborExplicacao} exemplo={TP.saborExemplo} opcoes={opcoes} value={l.saborId} onChange={(e) => mudar(l.chave, { saborId: e.target.value })} />
                <Campo rotulo={TP.quantidade} explicacao={TP.quantidadeExplicacao} exemplo={TP.quantidadeExemplo} inputMode="numeric" value={l.quantidade} onChange={(e) => mudar(l.chave, { quantidade: e.target.value })} />
              </div>
              <div className="pts-form__linha">
                <Campo rotulo={TP.validade} explicacao={TP.validadeExplicacao} exemplo={TP.validadeExemplo} type="date" min={hoje} max={somarDias(hoje, DIAS_MAXIMOS_DA_VALIDADE)} value={l.validade} onChange={(e) => mudar(l.chave, { validade: e.target.value })} />
                <Campo rotulo={TP.lote} explicacao={TP.loteExplicacao} exemplo={TP.loteExemplo} maxLength={40} value={l.lote} onChange={(e) => mudar(l.chave, { lote: e.target.value })} />
              </div>
              {linhas.length > 1 && (
                <Botao variante="secundario" onClick={() => setLinhas((ls) => ls.filter((x) => x.chave !== l.chave))} aria-label={TP.tirarLinha(i + 1)}>
                  <Icone nome="menos" />
                  {TP.tirarLinha(i + 1)}
                </Botao>
              )}
            </fieldset>
          ))}
        </AjudaRecolhida>
        <Botao
          variante="secundario"
          onClick={() => {
            setLinhas((ls) => [...ls, { chave: proxima, saborId: "", quantidade: "1", lote: "", validade: "" }]);
            setProxima((n) => n + 1);
          }}
          data-testid="outra-linha"
        >
          <Icone nome="mais" />
          {TP.outraLinha}
        </Botao>
      </form>
    </JanelaModal>
  );
}

// ---------------------------------------------------------------- contar

export function GavetaDeContar({ sabores: iniciais, aoFechar, aoGravar }: { sabores: SaborNoPainel[]; aoFechar: () => void; aoGravar: AoGravar }) {
  const idForm = useId();
  const [sujo, setSujo] = useState(false);
  // O que a pessoa vê ao começar a contar (número do sistema e versão de cada sabor) é o que vai ao servidor. Se outra
  // pessoa mexeu num sabor no meio, o servidor recusa; a gaveta lê de novo e mostra o número novo para contar de novo.
  const [sabores, setSabores] = useState(iniciais);
  const [contados, setContados] = useState<Record<number, string>>({});
  const [justificativas, setJustificativas] = useState<Record<number, string>>({});
  const [validades, setValidades] = useState<Record<number, string>>({});
  const [recontar, setRecontar] = useState<Set<number>>(new Set());
  const envio = useEnvio();
  // O sistema espera TODOS os potes fechados no freezer (também os vencidos: eles estão lá).
  const esperado = (s: SaborNoPainel) => s.guardado + s.vencidos;
  const contado = (s: SaborNoPainel) => {
    const c = contados[s.id] ?? "";
    return ehInteiro(c) ? Number(c) : null;
  };
  const difere = (s: SaborNoPainel) => contado(s) !== null && contado(s) !== esperado(s);
  const sobrou = (s: SaborNoPainel) => (contado(s) ?? 0) > esperado(s);
  async function gravar(e: FormEvent) {
    e.preventDefault();
    const contadosAgora = sabores.filter((s) => (contados[s.id] ?? "").trim() !== "");
    if (contadosAgora.length === 0) return envio.setErro(TP.nadaContado);
    if (contadosAgora.some((s) => !ehInteiro(contados[s.id]!))) return envio.setErro("Contado: um número inteiro de potes, de 0 a 999.");
    const itens = contadosAgora.map((s) => ({
      saborId: s.id,
      versao: s.versao,
      contado: Number(contados[s.id]),
      ...(difere(s) ? { justificativa: (justificativas[s.id] ?? "").trim() } : {}),
      ...(sobrou(s) && validades[s.id] ? { validadeDaSobra: validades[s.id] } : {}),
    }));
    const r = await envio.enviar<{ diferencas: unknown[] }>("/api/estoque/sorvete/contagem", { itens });
    if (r) {
      aoGravar(TP.contagemFeita(r.diferencas.length));
      aoFechar();
      return;
    }
    // Recusou (ex.: o sabor mudou no meio): lê de novo o número do sistema. O sabor que mudou perde o contado, a
    // justificativa e a validade (o número digitado era de antes e pode parecer que bate): a pessoa conta de novo. Os
    // outros sabores ficam como foram digitados.
    const novo = await chamar<PainelDosPotes>("/api/estoque/sorvete");
    if (!novo.ok || !novo.dados) return;
    const agora = novo.dados.sabores.filter((s) => s.ativo);
    const mudou = new Set(agora.filter((s) => sabores.find((x) => x.id === s.id)?.versao !== s.versao).map((s) => s.id));
    if (mudou.size > 0) {
      const sem = <T,>(m: Record<number, T>) => Object.fromEntries(Object.entries(m).filter(([k]) => !mudou.has(Number(k)))) as Record<number, T>;
      setContados(sem);
      setJustificativas(sem);
      setValidades(sem);
      setRecontar(mudou);
    }
    setSabores(agora);
  }
  return (
    <JanelaModal
      titulo={TP.contarTitulo}
      sujo={sujo}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      className="lp-gaveta"
      data-testid="gaveta-contar"
      rodape={
        <>
          <Botao variante="secundario" onClick={aoFechar}>
            {TP.cancelar}
          </Botao>
          <Botao type="submit" form={idForm} disabled={envio.ocupado || sabores.length === 0} data-testid="gravar-contagem">
            {TP.gravarContagem}
          </Botao>
        </>
      }
    >
      <form id={idForm} className="pts-gaveta pts-form" onSubmit={(e) => void gravar(e)} noValidate>
        <p className="hor-tela__intro">{TP.contarIntro}</p>
        {envio.erro && (
          <Aviso tipo="perigo" data-testid="erro-da-contagem">
            {envio.erro}
          </Aviso>
        )}
        {sabores.length === 0 && <p className="hor-vazio">{TP.semAtivos}</p>}
        <AjudaRecolhida>
          <ul className="pts-contar">
            {sabores.map((s) => (
              <li key={s.id} className="pts-contar__item" data-testid={`contar-${s.nome}`}>
                <div className="pts-contar__cabeca">
                  <strong>{s.nome}</strong>
                  <span className="pts-suave" data-testid="no-sistema">
                    {TP.noSistema(esperado(s))}
                  </span>
                </div>
                <Campo
                  rotulo={TP.contado(s.nome)}
                  explicacao={TP.contadoExplicacao}
                  exemplo={TP.contadoExemplo}
                  inputMode="numeric"
                  value={contados[s.id] ?? ""}
                  onChange={(e) => {
                    setContados((c) => ({ ...c, [s.id]: e.target.value }));
                    if (recontar.has(s.id)) setRecontar((r) => new Set([...r].filter((x) => x !== s.id)));
                  }}
                />
                {recontar.has(s.id) && (
                  <Aviso tipo="atencao" data-testid="recontar">
                    {TP.recontar}
                  </Aviso>
                )}
                {difere(s) && (
                  <AreaDeTexto
                    rotulo={TP.justificativa(s.nome)}
                    explicacao={TP.justificativaExplicacao}
                    exemplo={TP.justificativaExemplo}
                    rows={2}
                    maxLength={500}
                    value={justificativas[s.id] ?? ""}
                    onChange={(e) => setJustificativas((j) => ({ ...j, [s.id]: e.target.value }))}
                  />
                )}
                {sobrou(s) && (
                  <Campo
                    rotulo={TP.validadeDaSobra(s.nome)}
                    explicacao={TP.validadeDaSobraExplicacao}
                    exemplo={TP.validadeExemplo}
                    type="date"
                    max={hojeMais(DIAS_MAXIMOS_DA_VALIDADE)}
                    value={validades[s.id] ?? ""}
                    onChange={(e) => setValidades((v) => ({ ...v, [s.id]: e.target.value }))}
                  />
                )}
              </li>
            ))}
          </ul>
        </AjudaRecolhida>
      </form>
    </JanelaModal>
  );
}
