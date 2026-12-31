"use client";

/**
 * Cadastrar o modelo de colunas do CSV de um banco (E30 PR 15; o servidor é o do PR 13, D98): o separador, a codificação, as
 * linhas antes do cabeçalho, o formato da data, o separador dos centavos e o NOME de cada coluna no cabeçalho (data, descrição,
 * valor numa coluna OU entrada e saída, e o identificador, opcional). Nenhum modelo de banco vem no sistema (pergunta R2): a
 * pessoa olha um arquivo de exemplo e cadastra. O modelo não muda: quem errou cadastra outro, com outro nome.
 * A proteção do envio é a das outras telas do financeiro (com `responderAqui`: o mesmo modelo de novo volta 409 "já existe").
 */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Aviso, Botao, Icone } from "@erp/interface";
import { CODIFICACOES_DO_CSV, DECIMAIS_DO_CSV, FORMATOS_DE_DATA_DO_CSV, SEPARADORES_DO_CSV, type ModeloDeExtrato } from "@erp/dominio/extrato";
import { AjudaRecolhida, BotaoExemplos, Campo, Selecao } from "../../Campo";
import { chamar } from "../../chamar";
import { JanelaModal, usarPedirFechar } from "../../pecas/JanelaModal";
import { pendenciasDasContas } from "../contas-a-pagar/pendencias-das-contas";
import { AvisoDoEnvio } from "./AvisoDoEnvio";
import { alvoDoModelo, novaChave, responderAqui } from "./comum";

export type CamposDoModelo = {
  nome: string;
  separador: string;
  codificacao: string;
  linhasAntes: string;
  formatoData: string;
  decimal: string;
  colunas: "uma" | "duas";
  colunaData: string;
  colunaDescricao: string;
  colunaValor: string;
  colunaEntrada: string;
  colunaSaida: string;
  colunaIdentificador: string;
};

const NOME_DO_SEPARADOR: Record<string, string> = { ";": "Ponto e vírgula (;)", ",": "Vírgula (,)", "\t": "Tabulação", "|": "Barra vertical (|)" };
const NOME_DA_CODIFICACAO: Record<string, string> = { "utf-8": "UTF-8", "windows-1252": "Padrão do Windows (Windows-1252)" };

const INICIAIS: CamposDoModelo = {
  nome: "",
  separador: ";",
  codificacao: "utf-8",
  linhasAntes: "0",
  formatoData: "dd/mm/aaaa",
  decimal: ",",
  colunas: "uma",
  colunaData: "",
  colunaDescricao: "",
  colunaValor: "",
  colunaEntrada: "",
  colunaSaida: "",
  colunaIdentificador: "",
};

function Cancelar() {
  const pedirFechar = usarPedirFechar();
  return (
    <Botao type="button" variante="secundario" onClick={pedirFechar}>
      Cancelar
    </Botao>
  );
}

function conferir(c: CamposDoModelo): string {
  if (c.nome.trim().length < 2) return "Dê um nome ao modelo (pelo menos 2 letras), por exemplo o nome do banco.";
  if (!/^\d{1,2}$/.test(c.linhasAntes.trim()) || Number(c.linhasAntes) > 50) return "Linhas antes do cabeçalho: um número de 0 a 50.";
  if (!c.colunaData.trim() || !c.colunaDescricao.trim()) return "Escreva o nome das colunas da data e da descrição, como estão no cabeçalho do arquivo.";
  if (c.colunas === "uma" && !c.colunaValor.trim()) return "Escreva o nome da coluna do valor.";
  if (c.colunas === "duas" && (!c.colunaEntrada.trim() || !c.colunaSaida.trim())) return "Escreva o nome das colunas de entrada e de saída.";
  return "";
}

export function FormularioDoModelo({ usuarioId, aoFechar, aoGravar, aoFalhar }: { usuarioId: number; aoFechar: () => void; aoGravar: (m: ModeloDeExtrato) => void; aoFalhar: () => void }) {
  const [pendente, setPendente] = useState(() => pendenciasDasContas.ler<CamposDoModelo>(usuarioId, alvoDoModelo));
  const [c, setC] = useState<CamposDoModelo>(() => pendente?.campos ?? INICIAIS);
  const mudar = <K extends keyof CamposDoModelo>(k: K, v: CamposDoModelo[K]) => setC((x) => ({ ...x, [k]: v }));
  const [chave, setChave] = useState(() => pendente?.chave ?? novaChave());
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const enviandoAgora = useRef(false);
  const [sujo, setSujo] = useState(false);
  const idDoForm = useId();
  const aberto = useRef(true);
  useEffect(() => {
    aberto.current = true;
    return () => {
      aberto.current = false;
    };
  }, []);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (enviandoAgora.current) return;
    const problema = conferir(c);
    if (problema) return setErro(problema);
    setErro("");
    enviandoAgora.current = true;
    setEnviando(true);
    const chaveUsada = chave;
    pendenciasDasContas.guardar<CamposDoModelo>(usuarioId, alvoDoModelo, chaveUsada, c);
    const texto = (v: string) => (v.trim() ? v.trim() : null);
    const r = await chamar<ModeloDeExtrato>("/api/financeiro/extratos/modelos", "POST", {
      nome: c.nome.trim(),
      separador: c.separador,
      codificacao: c.codificacao,
      linhasAntes: Number(c.linhasAntes),
      formatoData: c.formatoData,
      decimal: c.decimal,
      colunaData: c.colunaData.trim(),
      colunaDescricao: c.colunaDescricao.trim(),
      colunaValor: c.colunas === "uma" ? texto(c.colunaValor) : null,
      colunaEntrada: c.colunas === "duas" ? texto(c.colunaEntrada) : null,
      colunaSaida: c.colunas === "duas" ? texto(c.colunaSaida) : null,
      colunaIdentificador: texto(c.colunaIdentificador),
    });
    responderAqui(usuarioId, alvoDoModelo, chaveUsada, r);
    enviandoAgora.current = false;
    if (!aberto.current) return aoFalhar();
    setEnviando(false);
    setPendente(pendenciasDasContas.ler<CamposDoModelo>(usuarioId, alvoDoModelo));
    if (r.ok && r.dados) {
      setChave(novaChave());
      return aoGravar(r.dados);
    }
    setErro(r.status === 409 ? `${r.mensagem} Se foi o seu envio anterior, ele já está na lista dos modelos.` : r.mensagem);
    aoFalhar();
  }

  return (
    <JanelaModal
      titulo="Cadastrar modelo de colunas do CSV"
      className="lp-gaveta"
      sujo={sujo && !enviando}
      aoMexer={() => setSujo(true)}
      aoFechar={aoFechar}
      data-testid="janela-modelo"
      tituloVisivel={
        <>
          <span className="cad-gaveta__olho">Extrato em CSV</span>
          <span className="cad-gaveta__nome">
            <span className="cad-gaveta__titulo">{c.nome.trim() || "Novo modelo de colunas"}</span>
            <span className="cad-gaveta__sub">Onde está cada coisa no arquivo do banco</span>
          </span>
        </>
      }
      rodape={
        <>
          <div className="lp-gaveta-erro" aria-live="polite">
            {erro && (
              <Aviso tipo="perigo" data-testid="erro-do-modelo">
                {erro}
              </Aviso>
            )}
          </div>
          <Cancelar />
          <Botao type="submit" form={idDoForm} disabled={enviando} data-testid="salvar-modelo">
            <Icone nome="ok" />
            Cadastrar modelo
          </Botao>
        </>
      }
    >
      <AjudaRecolhida>
        <form id={idDoForm} className="cad-form" onSubmit={(e) => void enviar(e)} noValidate>
          <fieldset className="cc-campos" disabled={enviando}>
            <BotaoExemplos />
            {pendente && (
              <AvisoDoEnvio
                em={pendente.em}
                aoDescartar={() => {
                  pendenciasDasContas.descartar(usuarioId, alvoDoModelo);
                  setPendente(null);
                  setChave(novaChave());
                }}
              >
                Tocar em Cadastrar modelo confere: se ele já entrou, o sistema avisa que o nome já existe.
              </AvisoDoEnvio>
            )}
            <Aviso tipo="info">
              Abra um arquivo de exemplo do banco como texto (no bloco de notas) e copie o nome de cada coluna como está na linha do cabeçalho. O modelo não
              muda depois: se errar, cadastre outro com outro nome.
            </Aviso>
            <Campo
              rotulo="Nome do modelo"
              explicacao="Um nome para reconhecer o modelo na hora de importar, como o nome do banco."
              exemplo="Banco Exemplo (CSV)"
              value={c.nome}
              maxLength={60}
              onChange={(e) => mudar("nome", e.target.value)}
              autoComplete="off"
              data-testid="campo-nome-do-modelo"
            />
            <Selecao
              rotulo="Separador das colunas"
              explicacao="O caractere entre uma coluna e outra no arquivo."
              exemplo="Ponto e vírgula (;)"
              opcoes={SEPARADORES_DO_CSV.map((s) => ({ valor: s, texto: NOME_DO_SEPARADOR[s] ?? s }))}
              value={c.separador}
              onChange={(e) => mudar("separador", e.target.value)}
              data-testid="campo-separador"
            />
            <Selecao
              rotulo="Codificação"
              explicacao="Como as letras com acento foram gravadas. Se os acentos aparecerem estranhos no bloco de notas, é o padrão do Windows."
              exemplo="UTF-8"
              opcoes={CODIFICACOES_DO_CSV.map((s) => ({ valor: s, texto: NOME_DA_CODIFICACAO[s] ?? s }))}
              value={c.codificacao}
              onChange={(e) => mudar("codificacao", e.target.value)}
              data-testid="campo-codificacao"
            />
            <Campo
              rotulo="Linhas antes do cabeçalho"
              explicacao="Quantas linhas o arquivo tem antes da linha com o nome das colunas (o nome do banco, a agência, o período). De 0 a 50."
              exemplo="2"
              inputMode="numeric"
              value={c.linhasAntes}
              maxLength={2}
              onChange={(e) => mudar("linhasAntes", e.target.value)}
              autoComplete="off"
              data-testid="campo-linhas-antes"
            />
            <Selecao
              rotulo="Formato da data"
              explicacao="Como a data aparece no arquivo. A hora depois da data não conta."
              exemplo="dd/mm/aaaa"
              opcoes={FORMATOS_DE_DATA_DO_CSV.map((s) => ({ valor: s, texto: s }))}
              value={c.formatoData}
              onChange={(e) => mudar("formatoData", e.target.value)}
              data-testid="campo-formato-data"
            />
            <Selecao
              rotulo="Separador dos centavos"
              explicacao="Vírgula (1.234,56) ou ponto (1234.56)."
              exemplo="Vírgula"
              opcoes={DECIMAIS_DO_CSV.map((s) => ({ valor: s, texto: s === "," ? "Vírgula" : "Ponto" }))}
              value={c.decimal}
              onChange={(e) => mudar("decimal", e.target.value)}
              data-testid="campo-decimal"
            />
            <Campo
              rotulo="Coluna da data"
              explicacao="O nome da coluna da data, como no cabeçalho."
              exemplo="Data"
              value={c.colunaData}
              maxLength={60}
              onChange={(e) => mudar("colunaData", e.target.value)}
              autoComplete="off"
              data-testid="campo-coluna-data"
            />
            <Campo
              rotulo="Coluna da descrição"
              explicacao="O nome da coluna com a descrição do lançamento."
              exemplo="Histórico"
              value={c.colunaDescricao}
              maxLength={60}
              onChange={(e) => mudar("colunaDescricao", e.target.value)}
              autoComplete="off"
              data-testid="campo-coluna-descricao"
            />
            <Selecao
              rotulo="O valor vem em"
              explicacao="Numa coluna só (a saída com sinal de menos) ou em duas colunas, uma de entrada e outra de saída."
              exemplo="Uma coluna só"
              opcoes={[
                { valor: "uma", texto: "Uma coluna só" },
                { valor: "duas", texto: "Duas colunas: entrada e saída" },
              ]}
              value={c.colunas}
              onChange={(e) => mudar("colunas", e.target.value as "uma" | "duas")}
              data-testid="campo-colunas-do-valor"
            />
            {c.colunas === "uma" ? (
              <Campo
                rotulo="Coluna do valor"
                explicacao="O nome da coluna do valor (saída com sinal de menos)."
                exemplo="Valor"
                value={c.colunaValor}
                maxLength={60}
                onChange={(e) => mudar("colunaValor", e.target.value)}
                autoComplete="off"
                data-testid="campo-coluna-valor"
              />
            ) : (
              <>
                <Campo
                  rotulo="Coluna da entrada"
                  explicacao="O nome da coluna do que entrou na conta."
                  exemplo="Crédito"
                  value={c.colunaEntrada}
                  maxLength={60}
                  onChange={(e) => mudar("colunaEntrada", e.target.value)}
                  autoComplete="off"
                  data-testid="campo-coluna-entrada"
                />
                <Campo
                  rotulo="Coluna da saída"
                  explicacao="O nome da coluna do que saiu da conta."
                  exemplo="Débito"
                  value={c.colunaSaida}
                  maxLength={60}
                  onChange={(e) => mudar("colunaSaida", e.target.value)}
                  autoComplete="off"
                  data-testid="campo-coluna-saida"
                />
              </>
            )}
            <Campo
              rotulo="Coluna do identificador (opcional)"
              explicacao="O número que o banco dá a cada lançamento, se o arquivo tiver. Com ele, baixar o mesmo período de novo nunca duplica."
              exemplo="Documento"
              value={c.colunaIdentificador}
              maxLength={60}
              onChange={(e) => mudar("colunaIdentificador", e.target.value)}
              autoComplete="off"
              data-testid="campo-coluna-identificador"
            />
          </fieldset>
        </form>
      </AjudaRecolhida>
    </JanelaModal>
  );
}
