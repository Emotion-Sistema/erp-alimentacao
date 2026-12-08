"use client";

/**
 * Seção Loja e horários (decisão 0042, parte 8): os Horários de venda (E07 parte 2, decisão 0016) e os Turnos
 * (decisão 0013). As mesmas rotas e os mesmos componentes de antes; quem só lê (`podeMudar` falso, vindo do servidor)
 * vê tudo travado. A semana da loja, o horário de cada canal e a margem de troca entram na barra "Alterações não
 * salvas"; datas especiais e pausas têm a janela delas e valem na hora, como antes.
 */
import { useCallback, useEffect, useState } from "react";
import { Aviso, Dado, FichaDeDados } from "@erp/interface";
import { CANAIS, type Canal } from "@erp/dominio/horarios";
import { chamar } from "../chamar";
import { Campo } from "../Campo";
import { AbasDoCanal } from "../cadastros/horarios/AbasDoCanal";
import { DatasEspeciais } from "../cadastros/horarios/DatasEspeciais";
import { FaixaAgora } from "../cadastros/horarios/FaixaAgora";
import { GradeDeVenda } from "../cadastros/horarios/GradeDeVenda";
import { Pausas } from "../cadastros/horarios/Pausas";
import { SemanaDaLoja } from "../cadastros/horarios/SemanaDaLoja";
import { usarHorarios } from "../cadastros/horarios/usarHorarios";
import { T } from "../cadastros/horarios/textos";
import { Bloco, ErroDaLeitura, usarAvisoRapido, usarPendencia } from "./contexto";

export function HorariosDeVenda() {
  const { horarios, categorias, erro, lidoAs, gravar, recarregar } = usarHorarios();
  const [canal, setCanal] = useState<Canal>("loja");
  const avisar = usarAvisoRapido();

  if (erro && !horarios) return <ErroDaLeitura mensagem={erro} aoTentarDeNovo={() => void recarregar()} />;
  if (!horarios) return <p className="cfg-carregando">{T.pagina.carregando}</p>;
  return (
    <>
      {erro && <ErroDaLeitura mensagem={erro} aoTentarDeNovo={() => void recarregar()} />}
      {!horarios.podeMudar && (
        <Aviso tipo="info" data-testid="so-ler">
          {T.pagina.soLer}
        </Aviso>
      )}
      <Bloco id="agora" titulo="Vendendo agora" explicacao="Se a loja e o delivery estão vendendo neste momento, e por quê. Atualiza sozinho a cada minuto." largo>
        <FaixaAgora agora={horarios.agora} lidoAs={lidoAs} noBloco />
      </Bloco>
      <Bloco id="semana" titulo={T.semana.titulo} explicacao={T.semana.explicacao} largo>
        <SemanaDaLoja semana={horarios.semana} podeMudar={horarios.podeMudar} gravar={gravar} avisar={avisar} noBloco />
      </Bloco>
      <Bloco id="canais" titulo={T.canais.titulo} explicacao={T.canais.explicacao} largo>
        <div data-testid="canais">
          <AbasDoCanal canal={canal} aoTrocar={setCanal}>
            {/* As duas grades ficam montadas: trocar de aba não perde o que ainda não foi salvo. */}
            {CANAIS.map((c) => (
              <div key={c} hidden={c !== canal}>
                <GradeDeVenda
                  canal={c}
                  categoriaId={null}
                  alvo={c === "delivery" ? "do delivery" : "da loja"}
                  horarios={horarios}
                  podeMudar={horarios.podeMudar}
                  gravar={gravar}
                  avisar={avisar}
                />
              </div>
            ))}
          </AbasDoCanal>
        </div>
      </Bloco>
      <Bloco id="datas" titulo={T.datas.titulo} explicacao={T.datas.explicacao} largo>
        <DatasEspeciais horarios={horarios} categorias={categorias} podeMudar={horarios.podeMudar} gravar={gravar} avisar={avisar} noBloco />
      </Bloco>
      <Bloco id="pausas" titulo={T.pausas.titulo} explicacao={T.pausas.explicacao} largo>
        <Pausas horarios={horarios} categorias={categorias} podeMudar={horarios.podeMudar} gravar={gravar} avisar={avisar} noBloco />
      </Bloco>
    </>
  );
}

type DadosDosTurnos = { turnos: { id: number; nome: string; inicio: string; fim: string }[]; margemMinutos: number };

export function Turnos() {
  const [dados, setDados] = useState<DadosDosTurnos | null>(null);
  const [margem, setMargem] = useState("");
  const [erroGeral, setErroGeral] = useState("");
  const [erro, setErro] = useState("");

  const carregar = useCallback(async (vivo: () => boolean = () => true) => {
    setErroGeral("");
    const r = await chamar<DadosDosTurnos>("/api/turnos");
    if (!vivo()) return;
    if (!r.ok || !r.dados) return setErroGeral(r.mensagem);
    setDados(r.dados);
    setMargem(String(r.dados.margemMinutos));
  }, []);
  useEffect(() => {
    let vivo = true;
    void carregar(() => vivo);
    return () => {
      vivo = false;
    };
  }, [carregar]);

  async function salvar(): Promise<boolean> {
    setErro("");
    if (!/^\d{1,3}$/.test(margem.trim())) {
      setErro("Digite os minutos, de 0 a 120.");
      return false;
    }
    const r = await chamar<DadosDosTurnos>("/api/turnos", "POST", { minutos: Number(margem.trim()) });
    if (!r.ok || !r.dados) {
      setErro(r.mensagem);
      return false;
    }
    setDados(r.dados);
    setMargem(String(r.dados.margemMinutos));
    return true;
  }
  usarPendencia("margem", "Margem de troca de turno", !!dados && margem !== String(dados.margemMinutos), salvar, () => {
    if (dados) setMargem(String(dados.margemMinutos));
    setErro("");
  });

  if (erroGeral) return <ErroDaLeitura mensagem={erroGeral} aoTentarDeNovo={() => void carregar()} />;
  if (!dados) return <p className="cfg-carregando">Carregando os turnos...</p>;
  return (
    <>
      <Bloco id="turnos-da-equipe" titulo="Turnos da equipe" explicacao="Os horários de cada turno. Para mudar, peça ao suporte.">
        <div data-testid="lista-turnos">
          <FichaDeDados>
            {dados.turnos.map((t) => (
              <Dado key={t.id} rotulo={t.nome} icone="relogio">
                {t.inicio} às {t.fim === "24:00" ? "00:00" : t.fim}
              </Dado>
            ))}
          </FichaDeDados>
        </div>
      </Bloco>
      <Bloco
        id="margem"
        titulo="Margem de troca de turno"
        explicacao="Depois do fim de cada turno, quem está saindo ainda recebe os avisos por este tempo. Assim nenhum aviso se perde na troca. Vale para os avisos criados depois da mudança."
        erro={erro}
      >
        <Campo
          rotulo="Minutos (0 a 120)"
          explicacao="Por quantos minutos, depois do fim do turno, quem está saindo ainda recebe os avisos."
          exemplo="30 = a pessoa que sai ainda recebe avisos por mais 30 minutos. 0 = corta na hora."
          type="number"
          inputMode="numeric"
          min={0}
          max={120}
          step={1}
          className="cfg-minutos"
          sufixo="min"
          value={margem}
          onChange={(e) => setMargem(e.target.value)}
          data-testid="margem-minutos"
        />
        {margem === "0" && <Aviso tipo="atencao">Com 0 minutos não há margem: um aviso que nasce perto do fim do turno pode não chegar a quem está entrando.</Aviso>}
      </Bloco>
    </>
  );
}
