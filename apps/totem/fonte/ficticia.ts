/**
 * Fonte FICTÍCIA do totem: imita o servidor só para ver e testar as telas. Não fala com banco, provedor de pagamento nem
 * API nenhuma; não grava nada. Os preços e a conta aqui são de EXEMPLO (na fonte real, quem confere é o servidor).
 *
 * Para revisar as telas (só nesta fonte; a real ignora):
 *  - `?horario=manha|almoco|tarde|noite` troca o turno (sem isso, vale o relógio);
 *  - `?simular=cheia` liga "cozinha cheia"; `semrede` mostra o totem fora do ar; `pixvence` nunca paga (o Pix vence em
 *    15 min); `devolucao` simula "pago, mas um item acabou". Dá para juntar: `?simular=cheia,pixvence`.
 * O Pix de exemplo é "pago" sozinho 9 segundos depois de gerado.
 */
import {
  CATEGORIAS_FICTICIAS,
  COMBINA_FICTICIO,
  DESCANSO_FICTICIO,
  FOTO,
  GRUPOS_DA_TORTA,
  GRUPOS_DO_EXECUTIVO,
  ORDEM_POR_TURNO,
  PRODUTOS_FICTICIOS,
  type ProdutoFicticio,
} from "./dados-ficticios";
import type {
  CardapioDoTotem,
  CobrancaPix,
  Descanso,
  FonteDoTotem,
  GrupoDeOpcoes,
  PedidoDoTotem,
  PrevisaoDaCozinha,
  ProdutoDoTotem,
  RevisaoDoPedido,
  SituacaoDoPagamento,
  SituacaoDoTotem,
  Turno,
} from "./tipos";

export type OpcoesDaFonteFicticia = {
  turno?: Turno | null;
  cozinhaCheia?: boolean;
  semRede?: boolean;
  pixVence?: boolean;
  devolucao?: boolean;
  /** Segundos até o Pix de exemplo ser "pago". */
  segundosAtePagar?: number;
  /** Relógio (os testes de tela controlam o do navegador). */
  agora?: () => number;
};

const TURNOS: Turno[] = ["manha", "almoco", "tarde", "noite"];
export const ehTurno = (v: unknown): v is Turno => typeof v === "string" && (TURNOS as string[]).includes(v);

/** Turno pelo relógio: manhã antes das 11h, almoço até 14h30, tarde até 18h, noite depois (como o protótipo). */
export function turnoDoRelogio(d: Date): Turno {
  const m = d.getHours() * 60 + d.getMinutes();
  return m < 660 ? "manha" : m < 870 ? "almoco" : m < 1080 ? "tarde" : "noite";
}

/** Lê as opções de revisão do endereço da página (só a fonte fictícia usa). */
export function opcoesDoEndereco(busca: string): OpcoesDaFonteFicticia {
  const p = new URLSearchParams(busca);
  const horario = p.get("horario");
  const simular = new Set((p.get("simular") ?? "").split(",").map((s) => s.trim()));
  return {
    turno: ehTurno(horario) ? horario : null,
    cozinhaCheia: simular.has("cheia"),
    semRede: simular.has("semrede"),
    pixVence: simular.has("pixvence"),
    devolucao: simular.has("devolucao"),
  };
}

const QUINZE_MIN_MS = 15 * 60 * 1000;

export function criarFonteFicticia(o: OpcoesDaFonteFicticia = {}): FonteDoTotem {
  const agora = o.agora ?? (() => Date.now());
  const segundosAtePagar = o.segundosAtePagar ?? 9;
  const cobrancas = new Map<string, { criadaEm: number; cancelada: boolean; pago?: SituacaoDoPagamento }>();
  let numero = 0;
  let senha = 46;

  const turnoAgora = (): Turno => o.turno ?? turnoDoRelogio(new Date(agora()));
  const previsao = (): PrevisaoDaCozinha => (o.cozinhaCheia ? { faixa: "30 a 40 min", minutos: 35 } : { faixa: "15 a 20 min", minutos: 18 });
  const avisoDeHorario = (cat: string, turno: Turno) =>
    cat !== "almoco" || turno === "almoco" ? null : turno === "manha" ? "Começa às 11h" : "Volta amanhã às 11h";
  const grupos = (p: ProdutoFicticio): GrupoDeOpcoes[] => (p.tipo === "executivo" ? GRUPOS_DO_EXECUTIVO : p.tipo === "torta" ? GRUPOS_DA_TORTA : []);

  function produto(p: ProdutoFicticio, turno: Turno): ProdutoDoTotem {
    const aviso = avisoDeHorario(p.cat, turno);
    return {
      id: p.id,
      categoriaId: p.cat,
      nome: p.nome,
      descricao: p.desc,
      precoCentavos: p.preco,
      aPartirDe: !!p.aPartir,
      foto: p.foto ? FOTO(p.foto) : null,
      situacao: aviso ? "fora_do_horario" : p.esgotado ? "esgotado" : "a_venda",
      avisoDeHorario: aviso,
      selo: p.selo ?? null,
      demoraMais: !!o.cozinhaCheia && !!p.longo,
      alergenos: { conferido: p.conferido ?? true, contem: p.contem, tracos: [], opcionais: p.opcionais ?? [], vegetariano: !!p.veg },
      grupos: grupos(p),
      podeTirar: p.tirar ?? [],
    };
  }
  const achar = (id: number) => PRODUTOS_FICTICIOS.find((p) => p.id === id);

  function revisarAgora(pedido: PedidoDoTotem): RevisaoDoPedido {
    const turno = turnoAgora();
    const linhas = pedido.itens.map((it) => {
      const p = achar(it.produtoId);
      if (!p || it.quantidade < 1) return { nome: "Item indisponível", detalhe: "", foto: null, quantidade: 0, totalCentavos: 0, aVenda: false };
      const gs = grupos(p);
      let base = p.preco;
      let extra = 0;
      const nomes: string[] = [];
      for (const g of gs)
        for (const oId of it.opcoes) {
          const opcao = g.opcoes.find((x) => x.id === oId);
          if (!opcao) continue;
          nomes.push(g.id === "acompanhar" ? `com ${opcao.nome.toLowerCase()}` : opcao.nome);
          if (g.definePreco) base = opcao.precoCentavos;
          else extra += opcao.precoCentavos;
        }
      const detalhe = [...nomes, ...it.sem.map((s) => `sem ${s.toLowerCase()}`), ...(it.observacao ? [`“${it.observacao}”`] : [])].join(" · ");
      return { nome: p.nome, detalhe, foto: p.foto ? FOTO(p.foto) : null, quantidade: it.quantidade, totalCentavos: (base + extra) * it.quantidade, aVenda: produto(p, turno).situacao === "a_venda" };
    });
    const totalCentavos = linhas.reduce((s, l) => s + l.totalCentavos, 0);
    const quantidadeDeItens = linhas.reduce((s, l) => s + l.quantidade, 0);
    return {
      linhas: linhas.map(({ aVenda: _aVenda, ...l }) => l),
      avisos: [],
      totalCentavos,
      quantidadeDeItens,
      previsao: previsao(),
      podePagar: quantidadeDeItens > 0 && linhas.every((l) => l.aVenda),
    };
  }

  return {
    ficticia: true,

    async situacao(): Promise<SituacaoDoTotem> {
      return { noAr: !o.semRede, turno: turnoAgora(), cozinhaCheia: !!o.cozinhaCheia, previsao: previsao(), formasDePagar: ["pix"] };
    },

    async descanso(turno: Turno): Promise<Descanso> {
      const d = DESCANSO_FICTICIO[turno];
      const fotos = d.ids.flatMap((id) => {
        const p = achar(id);
        return p?.foto ? [{ foto: FOTO(p.foto), nome: p.nome, precoCentavos: p.preco, aPartirDe: !!p.aPartir }] : [];
      });
      return { titulo: d.titulo, fotos };
    },

    async cardapio(turno: Turno): Promise<CardapioDoTotem> {
      const categorias = ORDEM_POR_TURNO[turno].flatMap((id) => {
        const c = CATEGORIAS_FICTICIAS.find((x) => x.id === id);
        return c ? [{ ...c, avisoDeHorario: avisoDeHorario(c.id, turno) }] : [];
      });
      const produtos = PRODUTOS_FICTICIOS.map((p) => produto(p, turno));
      const atalhos =
        turno === "almoco"
          ? [
              { titulo: "Prato do dia", subtitulo: "Strogonoff de frango", produtoId: 10 },
              { titulo: "Monte seu executivo", subtitulo: "Do seu jeito", produtoId: 11 },
            ]
          : [];
      return { categorias, produtos, atalhos };
    },

    async combinaCom(produtoId: number, turno: Turno): Promise<number[]> {
      const lista = COMBINA_FICTICIO.map(achar).filter((p): p is ProdutoFicticio => !!p && p.id !== produtoId && !avisoDeHorario(p.cat, turno));
      const leve = lista.filter((p) => p.leve).slice(0, 1);
      return [...lista.filter((p) => !p.leve).slice(0, 3 - leve.length), ...leve].map((p) => p.id);
    },

    async revisar(pedido: PedidoDoTotem): Promise<RevisaoDoPedido> {
      return revisarAgora(pedido);
    },

    async pagarComPix(pedido: PedidoDoTotem, totalVistoCentavos: number): Promise<CobrancaPix> {
      const r = revisarAgora(pedido);
      if (!r.podePagar) throw new Error("Pedido vazio ou com item fora de venda.");
      if (r.totalCentavos !== totalVistoCentavos) throw new Error("O total mudou. Confira o pedido de novo.");
      numero += 1;
      const id = `ficticio-${numero}`;
      const criadaEm = agora();
      cobrancas.set(id, { criadaEm, cancelada: false });
      return { id, valorCentavos: r.totalCentavos, venceEm: new Date(criadaEm + QUINZE_MIN_MS).toISOString(), qrImagem: null };
    },

    async situacaoDoPagamento(cobrancaId: string): Promise<SituacaoDoPagamento> {
      const c = cobrancas.get(cobrancaId);
      if (!c || c.cancelada) return { estado: "vencido" };
      const passou = agora() - c.criadaEm;
      if (o.pixVence) return passou >= QUINZE_MIN_MS ? { estado: "vencido" } : { estado: "aguardando" };
      if (passou < segundosAtePagar * 1000) return { estado: "aguardando" };
      if (o.devolucao) return { estado: "devolvido", numero: "D-1042" };
      // Uma senha por pagamento: perguntar de novo devolve a mesma resposta.
      if (!c.pago) {
        senha += 1;
        c.pago = {
          estado: "pago",
          senha: String(senha).padStart(3, "0"),
          previsao: previsao(),
          pagoEm: new Date(agora()).toISOString(),
          comprovante: { notaQr: null, acompanharQr: null },
        };
      }
      return c.pago;
    },

    async cancelar(cobrancaId: string | null): Promise<void> {
      const c = cobrancaId ? cobrancas.get(cobrancaId) : undefined;
      if (c) c.cancelada = true;
    },

    async chamarAtendente(): Promise<void> {
      // Exemplo: na fonte real, avisa a equipe (avisos que já existem, H25).
    },

    async batimento(): Promise<void> {
      // A fictícia não chama nada (nem o relógio da batida liga com ela: fonte/batimento.ts). Na fonte de verdade, o "estou
      // vivo" vai ao servidor (registrarBatimentoDoTotem, PR T1b).
    },
  };
}
