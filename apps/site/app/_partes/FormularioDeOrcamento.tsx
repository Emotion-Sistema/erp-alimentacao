"use client";

import { useActionState, type FormEvent, useEffect, useRef, useState } from "react";
import {
  LIMITES_DO_ORCAMENTO,
  LUGARES_DO_EVENTO,
  NOME_DO_LUGAR,
  NOME_DO_SERVICO,
  SERVICOS_DE_EMPRESA,
  diasEntre,
  somarDias,
  type CampoDoOrcamento,
  type ServicoDeEmpresa,
} from "@erp/dominio/empresas";
import { enviarOrcamento } from "../para-empresas/acoes";
import type { EstadoDoOrcamento, ValoresDoFormulario } from "./orcamento";

/** Em que etapa fica cada campo (para voltar à etapa do primeiro erro). */
const ETAPA_DO_CAMPO: Record<CampoDoOrcamento, 1 | 2 | 3> = {
  servico: 1,
  chave: 1,
  data: 2,
  horario: 2,
  pessoas: 2,
  onde: 2,
  detalhes: 2,
  empresa: 3,
  cnpj: 3,
  nome: 3,
  email: 3,
  whatsapp: 3,
  consentimento: 3,
};

const TITULOS = ["O que você precisa?", "Quando e para quantos?", "Seus contatos"] as const;

function primeiraEtapaComErro(erros: Partial<Record<CampoDoOrcamento, string>>): 1 | 2 | 3 {
  const etapas = Object.keys(erros).map((c) => ETAPA_DO_CAMPO[c as CampoDoOrcamento] ?? 3);
  return etapas.length ? (Math.min(...etapas) as 1 | 2 | 3) : 1;
}

const ehServico = (v: string | undefined): v is ServicoDeEmpresa => !!v && (SERVICOS_DE_EMPRESA as readonly string[]).includes(v);

/**
 * Pedido de orçamento em 3 etapas (protótipo v20). Sem JavaScript: as 3 etapas aparecem juntas e o
 * botão manda o formulário normal (a página volta com a resposta). Com JavaScript (classe com-js no
 * <html>): uma etapa por vez, com Continuar e Voltar, e o aviso de prazo curto (P10) aparece ao escolher
 * a data. A chave de idempotência vem do servidor: duplo toque ou reenvio não cria outro pedido.
 */
type Props = {
  chave: string;
  hoje: string;
  servicoInicial?: ServicoDeEmpresa;
  pacoteInicial?: string;
  prazos: Record<ServicoDeEmpresa, number>;
  consentimento: string;
  armadilha: string;
};

/**
 * Com "Fazer outro pedido", o formulário começa do zero (estado novo) com uma chave de idempotência nova,
 * sorteada no aparelho. Sem JavaScript (ou sem sorteio seguro), o link recarrega a página com ?novo=1 e o
 * servidor manda a chave nova.
 */
export function FormularioDeOrcamento(props: Props) {
  const [vez, setVez] = useState(0);
  const [chave, setChave] = useState(props.chave);
  const recomecar = () => {
    if (typeof crypto === "undefined" || typeof crypto.randomUUID !== "function") return false;
    setChave(crypto.randomUUID());
    setVez((v) => v + 1);
    requestAnimationFrame(() => document.getElementById("orcamento")?.scrollIntoView({ block: "start" }));
    return true;
  };
  return <Formulario key={vez} {...props} chave={chave} recomecar={recomecar} />;
}

function Formulario({
  chave,
  hoje,
  servicoInicial,
  pacoteInicial,
  prazos,
  consentimento,
  armadilha,
  recomecar,
}: Props & { recomecar: () => boolean }) {
  const [estado, enviar, enviando] = useActionState(enviarOrcamento, { situacao: "inicio" } as EstadoDoOrcamento);
  const valores: ValoresDoFormulario = estado.situacao === "erro" || estado.situacao === "falha" ? estado.valores : {};
  const erros = estado.situacao === "erro" ? estado.erros : {};

  // Sem JavaScript, a página volta do servidor já com o erro: os valores iniciais vêm dele.
  const [etapa, setEtapa] = useState<1 | 2 | 3>(() => primeiraEtapaComErro(erros));
  const [servico, setServico] = useState<ServicoDeEmpresa | "">(() => (ehServico(valores.servico) ? valores.servico : (servicoInicial ?? "")));
  const [pacote, setPacote] = useState(() => valores.pacote ?? pacoteInicial ?? "");
  const [data, setData] = useState(() => valores.data ?? "");
  const formRef = useRef<HTMLFormElement>(null);
  const tituloRef = useRef<HTMLParagraphElement>(null);
  const primeiroQueFalta = useRef<HTMLElement | null>(null);

  // Voltou com erro: volta os valores digitados e leva à etapa do primeiro erro.
  useEffect(() => {
    if (estado.situacao !== "erro" && estado.situacao !== "falha") return;
    if (ehServico(estado.valores.servico)) setServico(estado.valores.servico);
    setPacote(estado.valores.pacote ?? "");
    setData(estado.valores.data ?? "");
    if (estado.situacao === "erro") setEtapa(primeiraEtapaComErro(estado.erros));
  }, [estado]);

  // "Pedir orçamento deste" (nos pacotes): com JavaScript, marca o serviço e o pacote sem recarregar.
  useEffect(() => {
    const aoClicar = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[data-servico]");
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const s = a.getAttribute("data-servico") ?? "";
      if (!ehServico(s)) return;
      e.preventDefault();
      setServico(s);
      setPacote(a.getAttribute("data-pacote") ?? "");
      setEtapa(1);
      document.getElementById("orcamento")?.scrollIntoView({ behavior: "smooth", block: "start" });
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLInputElement>(`input[name="servico"][value="${s}"]`)?.focus({ preventScroll: true }));
    };
    document.addEventListener("click", aoClicar);
    return () => document.removeEventListener("click", aoClicar);
  }, []);

  if (estado.situacao === "recebido") {
    return (
      <div className="site-orc" data-testid="orcamento-recebido">
        <p className="site-orc__ok" role="status">
          {estado.mensagem}
        </p>
        <p style={{ marginTop: "0.875rem" }}>
          <a
            className="site-botao site-botao--contorno"
            href="/para-empresas?novo=1#orcamento"
            data-testid="outro-pedido"
            onClick={(e) => {
              if (recomecar()) e.preventDefault();
            }}
          >
            Fazer outro pedido
          </a>
        </p>
      </div>
    );
  }

  const v = (k: keyof ValoresDoFormulario) => valores[k] ?? "";
  const prazo = servico ? prazos[servico] : null;
  const dias = data && /^\d{4}-\d{2}-\d{2}$/.test(data) ? diasEntre(hoje, data) : null;
  const prazoCurto = prazo !== null && dias !== null && dias >= 0 && dias < prazo;
  const erro = (c: CampoDoOrcamento) =>
    erros[c] ? (
      <span className="site-orc__erro" id={`erro-${c}`}>
        {erros[c]}
      </span>
    ) : null;
  const descrito = (c: CampoDoOrcamento, extra?: string) => [erros[c] ? `erro-${c}` : "", extra ?? ""].filter(Boolean).join(" ") || undefined;

  /** Continuar: confere só os campos da etapa atual (o navegador mostra o que falta). */
  const continuar = () => {
    const f = formRef.current?.querySelector<HTMLFieldSetElement>(`fieldset[data-etapa="${etapa}"]`);
    if (f) for (const el of Array.from(f.elements) as HTMLInputElement[]) if (el.willValidate && !el.checkValidity()) return void el.reportValidity();
    setEtapa((e) => (e < 3 ? ((e + 1) as 2 | 3) : e));
    requestAnimationFrame(() => tituloRef.current?.focus());
  };
  /**
   * Ao enviar, o navegador achou campo faltando numa etapa escondida (com JavaScript só uma aparece):
   * abre a etapa desse campo e mostra o aviso nele.
   */
  const aoFaltar = (e: FormEvent<HTMLFormElement>) => {
    // O navegador avisa campo por campo, na ordem da página: vale o primeiro.
    if (primeiroQueFalta.current) return;
    const alvo = e.target as HTMLInputElement;
    const n = Number(alvo.closest("fieldset")?.getAttribute("data-etapa"));
    if (n !== 1 && n !== 2 && n !== 3) return;
    primeiroQueFalta.current = alvo;
    requestAnimationFrame(() => {
      primeiroQueFalta.current = null;
      if (n !== etapa) {
        setEtapa(n);
        requestAnimationFrame(() => alvo.reportValidity());
      }
    });
  };
  const voltar = () => {
    setEtapa((e) => (e > 1 ? ((e - 1) as 1 | 2) : e));
    requestAnimationFrame(() => tituloRef.current?.focus());
  };

  return (
    <form ref={formRef} className="site-orc" action={enviar} onInvalidCapture={aoFaltar} data-testid="formulario-orcamento" data-etapa={etapa} aria-busy={enviando}>
      <div className="site-orc__barra site-so-js" aria-hidden="true">
        {[1, 2, 3].map((i) => (
          <i key={i} className={i <= etapa ? "site-orc__barra--on" : undefined} />
        ))}
      </div>
      <p className="site-oculto site-so-js" aria-live="polite" ref={tituloRef} tabIndex={-1}>
        Etapa {etapa} de 3: {TITULOS[etapa - 1]}
      </p>

      {estado.situacao === "falha" && (
        <p className="site-orc__falha" role="alert">
          {estado.mensagem}
        </p>
      )}
      {estado.situacao === "erro" && (
        <p className="site-orc__falha" role="alert">
          {estado.mensagem}
          {erros.chave ? ` ${erros.chave}` : ""}
        </p>
      )}

      <input type="hidden" name="chave" value={v("chave") || chave} />
      <input type="hidden" name="pacote" value={pacote} />
      {/* Campo-armadilha: escondido de quem vê a página e dos leitores de tela; robô preenche. */}
      <div className="site-orc__armadilha" aria-hidden="true">
        <label>
          Site da empresa
          <input type="text" name={armadilha} tabIndex={-1} autoComplete="off" defaultValue="" />
        </label>
      </div>

      <fieldset data-etapa="1" className={etapa === 1 ? "site-orc__etapa site-orc__etapa--atual" : "site-orc__etapa"}>
        <legend>
          <span className="site-orc__num">1.</span> {TITULOS[0]}
        </legend>
        <div className="site-orc__opcoes" role="radiogroup" aria-describedby={descrito("servico")}>
          {SERVICOS_DE_EMPRESA.map((s) => (
            <label key={s} className="site-orc__opcao">
              <input
                type="radio"
                name="servico"
                value={s}
                required
                checked={servico === s}
                onChange={() => {
                  setServico(s);
                  if (s !== servico) setPacote("");
                }}
              />
              {NOME_DO_SERVICO[s]}
            </label>
          ))}
        </div>
        {pacote && (
          <p className="site-apoio site-orc__pacote" data-testid="pacote-escolhido">
            Pacote: <b>{pacote}</b>{" "}
            <button type="button" className="site-botao--claro site-orc__tirar site-so-js" onClick={() => setPacote("")}>
              tirar
            </button>
          </p>
        )}
        {erro("servico")}
      </fieldset>

      <fieldset data-etapa="2" className={etapa === 2 ? "site-orc__etapa site-orc__etapa--atual" : "site-orc__etapa"}>
        <legend>
          <span className="site-orc__num">2.</span> {TITULOS[1]}
        </legend>
        <div className="site-orc__campos">
          <label className="site-orc__campo site-orc__campo--metade">
            Data
            <input
              type="date"
              name="data"
              required
              min={hoje}
              max={somarDias(hoje, LIMITES_DO_ORCAMENTO.diasAFrente)}
              value={data}
              onChange={(e) => setData(e.target.value)}
              aria-invalid={!!erros.data || undefined}
              aria-describedby={descrito("data", "prazos-de-antecedencia")}
            />
            {erro("data")}
          </label>
          <label className="site-orc__campo site-orc__campo--metade">
            Horário
            <input type="time" name="horario" defaultValue={v("horario") || "09:00"} aria-invalid={!!erros.horario || undefined} aria-describedby={descrito("horario")} />
            {erro("horario")}
          </label>
          <p id="prazos-de-antecedencia" className="site-orc__dica">
            Antecedência pedida: coffee break e almoço, {prazos.coffee_break} dias; noite no salão, {prazos.noite} dias.
          </p>
          <p className="site-orc__aviso" data-testid="aviso-prazo" role="status" hidden={!prazoCurto}>
            {prazoCurto && servico
              ? `Para ${NOME_DO_SERVICO[servico].toLowerCase()}, pedimos ${prazo} dias de antecedência e a data escolhida está a ${dias === 0 ? "menos de 1 dia" : dias === 1 ? "1 dia" : `${dias} dias`}. Pode enviar: vamos conferir se conseguimos atender e avisamos logo.`
              : ""}
          </p>
          <label className="site-orc__campo site-orc__campo--metade">
            Número de pessoas
            <input
              type="number"
              name="pessoas"
              inputMode="numeric"
              required
              min={LIMITES_DO_ORCAMENTO.pessoasMin}
              max={LIMITES_DO_ORCAMENTO.pessoasMax}
              defaultValue={v("pessoas")}
              aria-invalid={!!erros.pessoas || undefined}
              aria-describedby={descrito("pessoas")}
            />
            {erro("pessoas")}
          </label>
          <label className="site-orc__campo site-orc__campo--metade">
            Onde
            <select name="onde" required defaultValue={v("onde") || "na_empresa"} aria-invalid={!!erros.onde || undefined} aria-describedby={descrito("onde")}>
              {LUGARES_DO_EVENTO.map((l) => (
                <option key={l} value={l}>
                  {NOME_DO_LUGAR[l]}
                </option>
              ))}
            </select>
            {erro("onde")}
          </label>
          <label className="site-orc__campo">
            Detalhes (opcional)
            <textarea
              name="detalhes"
              rows={3}
              maxLength={LIMITES_DO_ORCAMENTO.detalhes}
              placeholder="Restrições alimentares, horário de montagem, orçamento previsto..."
              defaultValue={v("detalhes")}
              aria-invalid={!!erros.detalhes || undefined}
              aria-describedby={descrito("detalhes")}
            />
            {erro("detalhes")}
          </label>
        </div>
      </fieldset>

      <fieldset data-etapa="3" className={etapa === 3 ? "site-orc__etapa site-orc__etapa--atual" : "site-orc__etapa"}>
        <legend>
          <span className="site-orc__num">3.</span> {TITULOS[2]}
        </legend>
        <div className="site-orc__campos">
          <label className="site-orc__campo site-orc__campo--metade">
            Empresa
            <input name="empresa" autoComplete="organization" required minLength={2} maxLength={LIMITES_DO_ORCAMENTO.textoCurto} defaultValue={v("empresa")} aria-invalid={!!erros.empresa || undefined} aria-describedby={descrito("empresa")} />
            {erro("empresa")}
          </label>
          <label className="site-orc__campo site-orc__campo--metade">
            CNPJ (opcional)
            <input name="cnpj" inputMode="numeric" placeholder="Para a nota fiscal" maxLength={18} defaultValue={v("cnpj")} aria-invalid={!!erros.cnpj || undefined} aria-describedby={descrito("cnpj")} />
            {erro("cnpj")}
          </label>
          <label className="site-orc__campo site-orc__campo--metade">
            Seu nome
            <input name="nome" autoComplete="name" required minLength={2} maxLength={LIMITES_DO_ORCAMENTO.textoCurto} defaultValue={v("nome")} aria-invalid={!!erros.nome || undefined} aria-describedby={descrito("nome")} />
            {erro("nome")}
          </label>
          <label className="site-orc__campo site-orc__campo--metade">
            E-mail
            <input type="email" name="email" autoComplete="email" maxLength={LIMITES_DO_ORCAMENTO.email} defaultValue={v("email")} aria-invalid={!!erros.email || undefined} aria-describedby={descrito("email")} />
            {erro("email")}
          </label>
          <label className="site-orc__campo site-orc__campo--metade">
            WhatsApp
            <input type="tel" name="whatsapp" inputMode="tel" autoComplete="tel" placeholder="(32) 99999-0000" maxLength={20} defaultValue={v("whatsapp")} aria-invalid={!!erros.whatsapp || undefined} aria-describedby={descrito("whatsapp", "contato-dica")} />
            {erro("whatsapp")}
          </label>
          <p id="contato-dica" className="site-orc__dica site-orc__campo--metade">
            Informe o WhatsApp, o e-mail ou os dois: é por onde respondemos.
          </p>
          <label className="site-orc__campo site-orc__check">
            <input type="checkbox" name="consentimento" value="sim" required defaultChecked={v("consentimento") === "sim"} aria-invalid={!!erros.consentimento || undefined} aria-describedby={descrito("consentimento")} />
            <span>
              {consentimento} <a href="/privacidade">Ver a política de privacidade</a>
            </span>
          </label>
          {erro("consentimento")}
        </div>
      </fieldset>

      <div className="site-orc__botoes">
        {etapa > 1 && (
          <button type="button" className="site-botao site-botao--contorno site-so-js" onClick={voltar}>
            Voltar
          </button>
        )}
        {etapa < 3 && (
          <button type="button" className="site-botao site-so-js site-orc__continuar" onClick={continuar}>
            Continuar
          </button>
        )}
        <button type="submit" className={etapa < 3 ? "site-botao site-orc__enviar site-orc__enviar--depois" : "site-botao site-orc__enviar"} disabled={enviando} data-testid="enviar-orcamento">
          {enviando ? "Enviando..." : "Enviar pedido de orçamento"}
        </button>
      </div>
    </form>
  );
}
