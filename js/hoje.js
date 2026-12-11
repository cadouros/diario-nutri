// Tela "Hoje": o checklist de um dia. Cada toque ou digitação salva na hora.
// As refeições e os hábitos extras vêm do perfil.
//
// Ordem: peso e sono; refeições; água (copinhos); fome e banheiro; hábitos extras; nota.
//
// Refeição livre: além do "O que comi", pode ter UMA foto (opcional). A foto fica numa
// gaveta separada do banco (ver dados.js). Como o texto, ela continua guardada se a
// refeição deixar de ser livre, mas só aparece aqui enquanto a refeição estiver livre.

import {
  BANHEIRO_MAX, LIMITES, proximoValor, infoValor, refeicoesDoDia, habitosDoDia,
  lerCampo, gravarCampo, litros, emojiDaRefeicao,
} from "./modelo.js";
import { lerDia, salvarDia, lerPerfil, lerFoto, salvarFoto, apagarFoto } from "./dados.js";
import { reduzirFoto, urlDaFoto } from "./fotos.js";
import { hojeISO, somarDias, formatarCabecalho, lerNumero, formatarNumero, escapar } from "./formato.js";
import { HOJE as T, FOTOS as TF } from "./textos.js";

// Limites aceitos nos campos numéricos
const PESO = { min: 20, max: 300 };
const SONO = { min: 0, max: 24 };

// Cada abertura de dia ganha um número; se a pessoa trocar de dia rápido,
// uma abertura antiga que termine atrasada é ignorada.
let aberturaAtual = 0;

// Endereços temporários das miniaturas das fotos: liberados ao trocar de dia ou de foto
let urlsFotos = [];
function liberarUrls() {
  urlsFotos.forEach((u) => URL.revokeObjectURL(u));
  urlsFotos = [];
}

// Cartão que avança no ciclo a cada toque.
// "campo" é o caminho do dado no dia: "fome", "refeicoes.r1", "habitos.h2"...
function cartaoToque(campo, nome, ciclo, classe = "", emoji = "") {
  return `
    <button type="button" class="cartao toque ${classe}" data-campo="${campo}" data-ciclo="${ciclo}">
      ${emoji ? `<span class="icone" aria-hidden="true">${emoji}</span>` : ""}
      <span class="nome">${escapar(nome)}</span>
      <span class="estado"></span>
    </button>`;
}

// Campo de texto livre: largura total, várias linhas, cresce com o texto
function campoTexto(campo, placeholder, mostrarSe = "") {
  return `<textarea class="cartao texto" data-campo="${campo}" rows="2" placeholder="${placeholder}"
    ${mostrarSe ? `data-mostrar-se="${mostrarSe}" hidden` : ""}></textarea>`;
}

// Desenho de câmera (contorno, como os ícones da barra inferior)
const ICONE_CAMERA = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M4 8.5h3.2l1.6-2.5h6.4l1.6 2.5H20v10H4z"/>
    <circle cx="12" cy="13.2" r="3.3"/>
  </svg>`;

// O que aparece embaixo de uma refeição livre: "O que comi" com o botão de câmera
// dentro da caixa (canto inferior direito) e, se houver foto, a miniatura com os botões.
function extraDaRefeicaoLivre(r) {
  return `
    <div class="livre-extra" data-refeicao="${r.id}" data-mostrar-se="refeicoes.${r.id}=livre" hidden>
      <div class="caixa-texto">
        <textarea class="cartao texto" data-campo="refeicoes_texto.${r.id}" rows="2" placeholder="${T.oQueComi}"></textarea>
        <button type="button" class="botao-camera" aria-label="${TF.anexar}">${ICONE_CAMERA}</button>
      </div>
      <p class="aviso-foto" aria-live="polite" hidden></p>
      <div class="foto-refeicao" hidden>
        <img alt="${escapar(TF.miniatura(r.nome))}">
        <div class="botoes">
          <button type="button" class="botao trocar-foto">${TF.trocar}</button>
          <button type="button" class="botao remover-foto">${TF.remover}</button>
        </div>
      </div>
      <!-- Sem "capture": o iPhone deixa escolher entre tirar a foto e usar a galeria -->
      <input type="file" accept="image/*" hidden>
    </div>`;
}

// ---------- Água em copinhos ----------

// Quantos copinhos desenhar: a meta; se já chegou nela, um copo extra vazio
// para poder passar da meta (até 12).
function quantosCopos(copos, meta) {
  const n = copos ?? 0;
  return n < meta ? meta : Math.min(LIMITES.aguaMax, n + 1);
}

// Copo trapezoidal em SVG. Cheio: água azul com uma linha de "nível" no topo.
function desenharCopo(i, cheio, extra) {
  return `
    <button type="button" class="copo ${cheio ? "cheio" : ""} ${extra ? "extra" : ""}" data-copo="${i}"
      aria-label="${T.copo(i, cheio)}" aria-pressed="${cheio}">
      <svg viewBox="0 0 32 40" aria-hidden="true">
        ${cheio ? `<path class="agua-copo" d="M5.6 10h20.8L24 36H8z"/><path class="nivel-copo" d="M5.6 10h20.8"/>` : ""}
        <path class="contorno-copo" d="M4 4h24l-4 32H8z"/>
      </svg>
    </button>`;
}

function htmlCopos(copos, meta) {
  const total = quantosCopos(copos, meta);
  let html = "";
  for (let i = 1; i <= total; i++) html += desenharCopo(i, i <= (copos ?? 0), i > meta);
  return html;
}

function textoAgua(copos, meta) {
  if (copos === undefined) return T.aguaVazia(meta, litros(meta));
  const base = T.aguaTexto(copos, meta, litros(copos), litros(meta));
  return copos >= meta ? `${base} · <strong>${T.aguaMetaAtingida}</strong>` : base;
}

// Toque no copo i: copo vazio enche até ele; o último copo cheio esvazia
function tocarCopo(copos, i) {
  const n = copos ?? 0;
  if (i === n) return i - 1 > 0 ? i - 1 : undefined; // não existe "0 copos": volta para vazio
  return i;
}

// ---------- Tela ----------

// "dia" é o registro do dia: as refeições e hábitos são os que existiam nele
function montarHTML(data, perfil, dia) {
  const hoje = hojeISO();
  const habitos = habitosDoDia(perfil, dia);
  return `
    <header class="cabecalho">
      <button type="button" class="seta" id="dia-anterior" aria-label="${T.diaAnterior}">‹</button>
      <h1>${formatarCabecalho(data)}</h1>
      <button type="button" class="seta" id="dia-seguinte" aria-label="${T.diaSeguinte}" ${data >= hoje ? "disabled" : ""}>›</button>
    </header>

    <div class="grade2">
      <div class="cartao medida">
        <label for="peso" class="nome">${T.peso}</label>
        <div class="linha-numero">
          <input id="peso" data-campo="peso" type="text" inputmode="decimal" autocomplete="off" placeholder="—">
          <span>${T.pesoUnidade}</span>
        </div>
      </div>
      <div class="cartao medida">
        <label for="sono-horas" class="nome">${T.sono}</label>
        <div class="linha-numero">
          <input id="sono-horas" data-campo="sono_horas" type="text" inputmode="decimal" autocomplete="off" placeholder="—">
          <span>${T.sonoUnidade}</span>
        </div>
        ${cartaoToque("sono_qualidade", T.sonoQualidade, "sonoQualidade", "mini")}
      </div>
    </div>

    <h2 class="secao">${T.refeicoes}</h2>
    ${refeicoesDoDia(perfil, dia).map((r) => `
      <div class="bloco">
        ${cartaoToque(`refeicoes.${r.id}`, r.nome, "refeicao", "grande", emojiDaRefeicao(r.nome))}
        ${extraDaRefeicaoLivre(r)}
      </div>`).join("")}

    <h2 class="secao">${T.agua}</h2>
    <div class="cartao agua">
      <div class="copos" id="copos"></div>
      <p class="texto-agua" id="texto-agua" aria-live="polite"></p>
    </div>

    <div class="bloco espaco-acima">
      ${cartaoToque("fome", T.fome, "fome", "grande")}
      ${campoTexto("fome_texto", T.fomeTexto, "fome=sim")}
    </div>

    <div class="cartao banheiro">
      <span class="nome">${T.banheiro}</span>
      <div class="contador">
        <button type="button" class="redondo" id="banheiro-menos" aria-label="${T.menos}">−</button>
        <span id="banheiro-valor" class="numero"></span>
        <button type="button" class="redondo" id="banheiro-mais" aria-label="${T.mais}">+</button>
      </div>
    </div>

    ${habitos.length === 0 ? "" : `
      <h2 class="secao">${T.habitos}</h2>
      <div class="grade2">
        ${habitos.map((h) => cartaoToque(`habitos.${h.id}`, h.nome, "habito", "pequeno")).join("")}
      </div>`}

    <h2 class="secao">${T.nota}</h2>
    ${campoTexto("nota", T.notaTexto)}
  `;
}

// Ajusta a altura do campo de texto ao que está escrito (nunca fica espremido)
function crescer(el) {
  if (el.getClientRects().length === 0) return; // escondido (ele ou a caixa em volta)
  el.style.height = "auto";
  const bordas = el.offsetHeight - el.clientHeight;
  el.style.height = el.scrollHeight + bordas + "px";
}

export async function mostrarHoje(tela, data) {
  const hoje = hojeISO();
  if (!data || data > hoje) data = hoje; // dias futuros não podem ser preenchidos

  const minhaAbertura = ++aberturaAtual;
  const [dia, perfil] = await Promise.all([lerDia(data), lerPerfil()]);
  // Fotos das refeições deste dia: { idDaRefeicao: registro }
  const refeicoes = refeicoesDoDia(perfil, dia);
  const fotos = Object.fromEntries(
    (await Promise.all(refeicoes.map((r) => lerFoto(data, r.id)))).map((f, i) => [refeicoes[i].id, f]));
  if (minhaAbertura !== aberturaAtual) return;

  liberarUrls();
  tela.innerHTML = montarHTML(data, perfil, dia);

  function salvar() {
    salvarDia(dia).catch((e) => alert(T.erroSalvar + e.message));
  }

  // Mostra/esconde campos de texto que dependem de outro (ex.: "O que comi" só se livre)
  function atualizarDependentes() {
    tela.querySelectorAll("[data-mostrar-se]").forEach((el) => {
      const [campo, valor] = el.dataset.mostrarSe.split("=");
      el.hidden = lerCampo(dia, campo) !== valor;
      (el.matches("textarea") ? [el] : el.querySelectorAll("textarea")).forEach(crescer);
    });
  }

  // Setas de dia
  tela.querySelector("#dia-anterior").onclick = () => mostrarHoje(tela, somarDias(data, -1));
  tela.querySelector("#dia-seguinte").onclick = () => mostrarHoje(tela, somarDias(data, 1));

  // Cartões de toque
  tela.querySelectorAll("[data-ciclo]").forEach((botao) => {
    const { campo, ciclo } = botao.dataset;
    const pintar = () => {
      const info = infoValor(ciclo, lerCampo(dia, campo));
      botao.dataset.cor = info.cor;
      botao.querySelector(".estado").textContent = info.palavra;
    };
    pintar();
    botao.onclick = () => {
      gravarCampo(dia, campo, proximoValor(ciclo, lerCampo(dia, campo)));
      pintar();
      atualizarDependentes();
      salvar();
    };
  });

  // Campos de texto livre: salvam a cada letra e crescem com o texto
  tela.querySelectorAll("textarea[data-campo]").forEach((el) => {
    el.value = lerCampo(dia, el.dataset.campo) || "";
    el.oninput = () => {
      gravarCampo(dia, el.dataset.campo, el.value);
      crescer(el);
      salvar();
    };
  });

  // Campos numéricos (peso e horas de sono)
  function ligarNumero(el, limites, casasMinimas) {
    const campo = el.dataset.campo;
    const mostrar = () => {
      el.value = dia[campo] === undefined ? "" : formatarNumero(dia[campo], casasMinimas);
      el.classList.remove("invalido");
    };
    mostrar();
    el.oninput = () => {
      if (el.value.trim() === "") {
        dia[campo] = undefined; // apagar volta para vazio
        el.classList.remove("invalido");
        salvar();
        return;
      }
      const n = lerNumero(el.value, limites.min, limites.max);
      if (n === null) {
        el.classList.add("invalido"); // não salva enquanto não for um número válido
        return;
      }
      el.classList.remove("invalido");
      dia[campo] = n;
      salvar();
    };
    el.onblur = mostrar; // ao sair do campo, mostra o valor guardado já formatado ("62,4")
  }
  ligarNumero(tela.querySelector("#peso"), PESO, 1);
  ligarNumero(tela.querySelector("#sono-horas"), SONO, 0);

  // Banheiro: começa em traço; primeiro + vai a 1, primeiro − vai a 0
  const valorBanheiro = tela.querySelector("#banheiro-valor");
  const pintarBanheiro = () => {
    valorBanheiro.textContent = dia.banheiro === undefined ? "–" : dia.banheiro;
  };
  pintarBanheiro();
  tela.querySelector("#banheiro-mais").onclick = () => {
    dia.banheiro = Math.min(BANHEIRO_MAX, (dia.banheiro ?? 0) + 1);
    pintarBanheiro();
    salvar();
  };
  tela.querySelector("#banheiro-menos").onclick = () => {
    dia.banheiro = Math.max(0, (dia.banheiro ?? 1) - 1);
    pintarBanheiro();
    salvar();
  };

  // Água em copinhos (um copo = 500 ml). Vazio ou de 1 a 12 copos.
  const areaCopos = tela.querySelector("#copos");
  const areaTextoAgua = tela.querySelector("#texto-agua");
  const meta = perfil.meta_agua_copos;
  const pintarAgua = () => {
    areaCopos.innerHTML = htmlCopos(dia.agua_copos, meta);
    areaTextoAgua.innerHTML = textoAgua(dia.agua_copos, meta);
    areaTextoAgua.classList.toggle("meta-atingida", (dia.agua_copos ?? 0) >= meta);
  };
  pintarAgua();
  areaCopos.onclick = (evento) => {
    const copo = evento.target.closest("[data-copo]");
    if (!copo) return;
    dia.agua_copos = tocarCopo(dia.agua_copos, Number(copo.dataset.copo));
    pintarAgua();
    salvar();
  };

  // Foto das refeições livres. Cada mudança salva na hora.
  tela.querySelectorAll(".livre-extra").forEach((area) => {
    const id = area.dataset.refeicao;
    const camera = area.querySelector(".botao-camera");
    const caixa = area.querySelector(".caixa-texto");
    const campo = area.querySelector("textarea");
    const aviso = area.querySelector(".aviso-foto");
    const blocoFoto = area.querySelector(".foto-refeicao");
    const img = blocoFoto.querySelector("img");
    const entrada = area.querySelector("input[type=file]");
    const botoes = area.querySelectorAll("button");

    // Com foto: some a câmera e aparece a miniatura. Sem foto: o contrário.
    const pintarFoto = () => {
      const foto = fotos[id];
      camera.hidden = Boolean(foto);
      caixa.classList.toggle("com-camera", !foto); // espaço para a câmera embaixo do texto
      blocoFoto.hidden = !foto;
      if (img.src) URL.revokeObjectURL(img.src);
      img.removeAttribute("src");
      if (foto) {
        img.src = urlDaFoto(foto);
        urlsFotos.push(img.src);
      }
      crescer(campo);
    };
    pintarFoto();

    const escolher = () => {
      entrada.value = ""; // permite escolher a mesma foto de novo
      entrada.click();
    };
    camera.onclick = escolher;
    area.querySelector(".trocar-foto").onclick = escolher;

    entrada.onchange = async () => {
      const arquivo = entrada.files[0];
      if (!arquivo) return;
      aviso.textContent = TF.preparando;
      aviso.hidden = false;
      botoes.forEach((b) => { b.disabled = true; });
      try {
        const reduzida = await reduzirFoto(arquivo);
        await salvarFoto(data, id, reduzida);
        fotos[id] = { data, refeicao: id, ...reduzida };
        aviso.hidden = true;
        pintarFoto();
      } catch (e) {
        // Mensagem da foto que não abre já vem em português; outras ganham o começo da frase
        aviso.textContent = e.message === TF.erroAbrir ? e.message : TF.erroSalvar + e.message;
      } finally {
        botoes.forEach((b) => { b.disabled = false; });
      }
    };

    area.querySelector(".remover-foto").onclick = async () => {
      if (!confirm(TF.confirmarRemover)) return;
      try {
        await apagarFoto(data, id);
        delete fotos[id];
        pintarFoto();
      } catch (e) {
        alert(TF.erroSalvar + e.message);
      }
    };
  });

  atualizarDependentes();
  tela.querySelectorAll("textarea[data-campo]").forEach(crescer);
}
