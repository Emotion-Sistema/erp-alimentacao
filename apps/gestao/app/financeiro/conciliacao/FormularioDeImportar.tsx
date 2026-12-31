"use client";

/**
 * Importar o extrato do banco (E30 PR 15, dentro da tela da conciliação: D99; o servidor é o do PR 13): a conta de banco, o
 * arquivo (OFX ou CSV, até 5 MB) e, no CSV, o modelo de colunas do banco. O OFX é reconhecido pelo conteúdo. O servidor lê,
 * confere e grava; a tela só mostra o resultado (as linhas novas, as já importadas, as ignoradas e as divergências).
 * - O mesmo arquivo de novo volta 200 com a importação que já existe (nada novo): o envio que pode ter entrado é conferido
 *   mandando o mesmo arquivo de novo. O arquivo não fica guardado na aba (não cabe nem precisa); a pendência guarda a conta, o
 *   modelo e o nome do arquivo.
 * - A proteção do envio é a das outras telas do financeiro (`pendencias-das-contas.ts`, com `responderAqui`).
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { EXTRATO_BYTES_MAXIMO, type ImportacaoDoExtrato, type ModeloDeExtrato } from "@erp/dominio/extrato";
import { AjudaRecolhida, BotaoExemplos, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { AvisoDoEnvio } from "./AvisoDoEnvio";
import { alvoDoImportar, dataCurta, novaChave, responderAqui, valorComSinal } from "./comum";

type Guardado = { contaId: number; modeloId: number | null; nome: string };
export type ContaDoExtrato = { id: number; nome: string; instituicao: string | null; ativa: boolean };

/** O arquivo em base64 (sem o "data:...;base64,"). */
function emBase64(arquivo: File): Promise<string> {
  return new Promise((resolver, recusar) => {
    const leitor = new FileReader();
    leitor.onload = () => resolver(String(leitor.result).replace(/^data:[^,]*,/, ""));
    leitor.onerror = () => recusar(new Error("Não foi possível ler o arquivo."));
    leitor.readAsDataURL(arquivo);
  });
}

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

/** O resultado de uma importação, em palavras. */
export function ResumoDaImportacao({ i }: { i: ImportacaoDoExtrato }) {
  return (
    <dl className="cad-gaveta__dados" data-testid={`resumo-importacao-${i.id}`}>
      <dt>Conta</dt>
      <dd>{i.conta}</dd>
      <dt>Período</dt>
      <dd>
        {dataCurta(i.inicio)} a {dataCurta(i.fim)}
      </dd>
      <dt>Formato</dt>
      <dd>{i.formato === "ofx" ? "OFX" : `CSV (modelo "${i.modelo ?? "-"}")`}</dd>
      <dt>Lançamentos no arquivo</dt>
      <dd>{i.linhasNoArquivo}</dd>
      <dt>Novos</dt>
      <dd data-testid="linhas-novas">{i.novas}</dd>
      <dt>Já importados antes</dt>
      <dd>{i.jaImportadas}</dd>
      <dt>Ignorados</dt>
      <dd>{i.ignoradas === 0 ? "0" : `${i.ignoradas} (valor zero ou linha sem data, como o saldo do dia)`}</dd>
      <dt>Divergentes</dt>
      <dd>{i.divergentes}</dd>
      <dt>Saldo que o banco informou</dt>
      <dd>{i.saldoCentavos === null ? "O arquivo não trouxe o saldo" : `${valorComSinal(i.saldoCentavos)}${i.saldoDia ? ` em ${dataCurta(i.saldoDia)}` : ""}`}</dd>
    </dl>
  );
}

/** As linhas que não entraram porque o banco já tinha o mesmo identificador com outro dia ou valor (D95). */
export function DivergenciasDaImportacao({ i }: { i: ImportacaoDoExtrato }) {
  if (!i.divergentes) return null;
  return (
    <div data-testid={`divergencias-importacao-${i.id}`}>
      <Aviso tipo="atencao">
        {i.divergentes === 1 ? "1 linha não entrou" : `${i.divergentes} linhas não entraram`}: o banco já tinha mandado o mesmo identificador com outro dia ou
        valor. Nada foi trocado. Se o arquivo certo é este, estorne a importação antiga e envie este de novo.
      </Aviso>
      <ul className="cp-lista-simples">
        {i.divergencias.map((d) => (
          <li key={`${d.linha}-${d.identificador}`}>
            <span>
              Linha {d.linha} do arquivo: {dataCurta(d.dia)}, {valorComSinal(d.valorCentavos)}
              <span className="fat-apoio">
                Já gravado: {dataCurta(d.diaGravado)}, {valorComSinal(d.valorGravadoCentavos)} (identificador {d.identificador})
              </span>
            </span>
          </li>
        ))}
      </ul>
      {i.divergentes > i.divergencias.length && <p className="lp-suave">Mostrando {i.divergencias.length} de {i.divergentes}.</p>}
    </div>
  );
}

export function FormularioDeImportar({
  usuarioId,
  contas,
  modelos,
  contaInicial,
  aoFechar,
  aoImportar,
  aoFalhar,
  aoCadastrarModelo,
}: {
  usuarioId: number;
  contas: ContaDoExtrato[];
  modelos: ModeloDeExtrato[];
  contaInicial: number | null;
  aoFechar: () => void;
  aoImportar: (i: ImportacaoDoExtrato) => void;
  aoFalhar: () => void;
  aoCadastrarModelo: () => void;
}) {
  const ativas = contas.filter((c) => c.ativa);
  const [contaId, setContaId] = useState<number>(() => (ativas.some((c) => c.id === contaInicial) ? contaInicial! : (ativas[0]?.id ?? 0)));
  const alvo = alvoDoImportar(contaId);
  const [pendente, setPendente] = useState(() => pendenciasDasContas.ler<Guardado>(usuarioId, alvo));
  const [modeloId, setModeloId] = useState<number | null>(() => pendente?.campos.modeloId ?? null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave());
  const [erro, setErro] = useState("");
  const [resultado, setResultado] = useState<{ importacao: ImportacaoDoExtrato; repetida: boolean } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const enviandoAgora = useRef(false);
  const campo = useRef<HTMLInputElement>(null);
  const idDoForm = useId();
  const aberto = useRef(true);
  useEffect(() => {
    aberto.current = true;
    return () => {
      aberto.current = false;
    };
  }, []);
  useEffect(() => {
    const p = pendenciasDasContas.ler<Guardado>(usuarioId, alvoDoImportar(contaId));
    setPendente(p);
    setChave(p?.chave ?? novaChave());
  }, [contaId, usuarioId]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (enviandoAgora.current) return;
    if (!contaId) return setErro("Escolha a conta do extrato.");
    if (!arquivo) return setErro("Escolha o arquivo do extrato (OFX ou CSV) que o banco deixa baixar.");
    if (arquivo.size > EXTRATO_BYTES_MAXIMO) return setErro("Arquivo grande demais: o extrato vai até 5 MB. Baixe um período menor.");
    setErro("");
    setResultado(null);
    enviandoAgora.current = true;
    setEnviando(true);
    let base64: string;
    try {
      base64 = await emBase64(arquivo);
    } catch {
      enviandoAgora.current = false;
      setEnviando(false);
      return setErro("Não foi possível ler o arquivo. Escolha de novo.");
    }
    const chaveUsada = chave;
    const alvoUsado = alvoDoImportar(contaId);
    pendenciasDasContas.guardar<Guardado>(usuarioId, alvoUsado, chaveUsada, { contaId, modeloId, nome: arquivo.name });
    const r = await chamar<{ importacao: ImportacaoDoExtrato; repetida: boolean }>("/api/financeiro/extratos", "POST", {
      contaId,
      modeloId,
      arquivo: base64,
      nome: arquivo.name,
    });
    responderAqui(usuarioId, alvoUsado, chaveUsada, r);
    enviandoAgora.current = false;
    if (!aberto.current) return aoFalhar();
    setEnviando(false);
    setPendente(pendenciasDasContas.ler<Guardado>(usuarioId, alvoUsado));
    if (r.ok && r.dados) {
      setChave(novaChave());
      setResultado(r.dados);
      setArquivo(null);
      return aoImportar(r.dados.importacao);
    }
    setErro(r.mensagem);
    aoFalhar();
  }

  const opcoesDoModelo = [{ valor: "", texto: "OFX (não precisa de modelo)" }, ...modelos.map((m) => ({ valor: String(m.id), texto: `CSV: ${m.nome}` }))];
  return (
    <JanelaModal
      titulo="Importar extrato"
      className="lp-gaveta"
      sujo={!!arquivo && !resultado}
      aoMexer={() => undefined}
      aoFechar={aoFechar}
      data-testid="janela-importar"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Extrato do banco</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">Importar extrato</span>
            <span className="cad-gaveta__sub">OFX ou CSV, até 5 MB</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && (
              <Aviso tipo="perigo" data-testid="erro-do-importar">
                {erro}
              </Aviso>
            )}
          </div>
          <Cancelar />
          <Botao type="submit" form={idDoForm} disabled={enviando || !ativas.length} data-testid="enviar-extrato">
            <Icone nome="enviar" />
            {enviando ? "Enviando…" : "Importar"}
          </Botao>
        </>
      }
    >
      <div className="pn-detalhe">
        {resultado && (
          <div data-testid="resultado-do-importar">
            <Aviso tipo={resultado.repetida ? "info" : "sucesso"} data-testid="aviso-do-importar">
              {resultado.repetida
                ? "Este arquivo já tinha sido importado nesta conta: nada novo entrou."
                : `Extrato importado: ${resultado.importacao.novas === 1 ? "1 lançamento novo" : `${resultado.importacao.novas} lançamentos novos`}.`}
            </Aviso>
            <ResumoDaImportacao i={resultado.importacao} />
            <DivergenciasDaImportacao i={resultado.importacao} />
          </div>
        )}
        {pendente && (
          <AvisoDoEnvio
            em={pendente.em}
            aoDescartar={() => {
              pendenciasDasContas.descartar(usuarioId, alvo);
              setPendente(null);
              setChave(novaChave());
            }}
          >
            Envie o mesmo arquivo ({pendente.campos.nome}) de novo: se ele já entrou, nada é gravado duas vezes.
          </AvisoDoEnvio>
        )}
        {!ativas.length ? (
          <Aviso tipo="atencao">Nenhuma conta de banco ativa. Cadastre a conta em Contas (o extrato só entra em conta de banco).</Aviso>
        ) : (
          <AjudaRecolhida>
            <form id={idDoForm} className="cad-form" onSubmit={(e) => void enviar(e)} noValidate>
              <fieldset className="cc-campos" disabled={enviando}>
                <BotaoExemplos />
                <Selecao
                  rotulo="Conta"
                  explicacao="A conta de banco de onde é o extrato. O sistema confere: um extrato de outra conta do banco não entra."
                  exemplo="Banco da loja"
                  opcoes={ativas.map((c) => ({ valor: String(c.id), texto: c.instituicao ? `${c.nome} (${c.instituicao})` : c.nome }))}
                  value={String(contaId)}
                  onChange={(e) => setContaId(Number(e.target.value))}
                  data-testid="campo-conta-do-extrato"
                />
                <Selecao
                  rotulo="Formato"
                  explicacao="OFX não precisa de nada. Para CSV, escolha o modelo de colunas do banco (cadastrado uma vez, depois de ver um arquivo de exemplo)."
                  exemplo="OFX (não precisa de modelo)"
                  opcoes={opcoesDoModelo}
                  value={modeloId === null ? "" : String(modeloId)}
                  onChange={(e) => setModeloId(e.target.value ? Number(e.target.value) : null)}
                  data-testid="campo-modelo-do-extrato"
                />
                <div className="cp-acoes">
                  <Botao type="button" variante="secundario" onClick={aoCadastrarModelo} data-testid="abrir-cadastrar-modelo">
                    Cadastrar modelo de CSV
                  </Botao>
                </div>
                <div className="cc-arquivo">
                  <Botao type="button" variante="secundario" onClick={() => campo.current?.click()} data-testid="escolher-arquivo">
                    <Icone nome="documento" />
                    {arquivo ? "Trocar o arquivo" : "Escolher o arquivo"}
                  </Botao>
                  <span data-testid="arquivo-escolhido">{arquivo ? `${arquivo.name} (${Math.max(1, Math.round(arquivo.size / 1024))} KB)` : "Nenhum arquivo escolhido."}</span>
                  <input
                    ref={campo}
                    type="file"
                    accept=".ofx,.qfx,.csv,.txt"
                    hidden
                    aria-label="Arquivo do extrato"
                    data-testid="arquivo-do-extrato"
                    onChange={(e) => {
                      setArquivo(e.target.files?.[0] ?? null);
                      setResultado(null);
                      setErro("");
                      e.target.value = "";
                    }}
                    onInput={(e) => e.stopPropagation()}
                  />
                </div>
                <p className="lp-suave">
                  O arquivo é lido como texto e guardado como veio; nunca é aberto nem executado. Enviar o mesmo arquivo de novo não duplica nada;
                  um que se sobrepõe a outro grava só os lançamentos novos.
                </p>
              </fieldset>
            </form>
          </AjudaRecolhida>
        )}
      </div>
    </JanelaModal>
  );
}
