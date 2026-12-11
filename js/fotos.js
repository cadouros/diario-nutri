// Diário Nutri · Criado por Lift Like a Girl (@liftlikeagirl.xo)
//
// Fotos das refeições livres: reduz a foto escolhida antes de guardar.
//
// Por que reduzir: uma foto do iPhone tem uns 3 a 5 MB. Reduzida (lado maior com 1280 px,
// JPEG qualidade 0,75) fica com uns 150 a 300 KB, ainda nítida no celular e no PDF.
// A foto original NUNCA é guardada.
//
// A rotação: fotos do iPhone vêm "deitadas" com uma etiqueta (EXIF) dizendo como girar.
// Os navegadores atuais já aplicam essa etiqueta ao desenhar a <img>, então a foto
// sai em pé no canvas sem precisar fazer nada.

import { FOTOS as T } from "./textos.js";

const LADO_MAIOR = 1280;
const QUALIDADE = 0.75;

// Abre o arquivo como imagem. Erro com mensagem em português se não for uma foto que o
// navegador consiga abrir.
function abrirImagem(arquivo) {
  return new Promise((ok, erro) => {
    const url = URL.createObjectURL(arquivo);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      ok(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      erro(new Error(T.erroAbrir));
    };
    img.src = url;
  });
}

// Recebe o arquivo escolhido (input type=file) e devolve
// { bytes (ArrayBuffer com o JPEG reduzido), largura, altura }
export async function reduzirFoto(arquivo) {
  const img = await abrirImagem(arquivo);
  const w0 = img.naturalWidth, h0 = img.naturalHeight;
  if (!w0 || !h0) throw new Error(T.erroAbrir);

  // Só diminui, nunca aumenta
  const escala = Math.min(1, LADO_MAIOR / Math.max(w0, h0));
  const largura = Math.round(w0 * escala);
  const altura = Math.round(h0 * escala);

  const canvas = document.createElement("canvas");
  canvas.width = largura;
  canvas.height = altura;
  try {
    const ctx = canvas.getContext("2d");
    // Fundo branco: imagens com partes transparentes (PNG) não ficam pretas no JPEG
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, largura, altura);
    ctx.drawImage(img, 0, 0, largura, altura);
    const blob = await new Promise((ok) => canvas.toBlob(ok, "image/jpeg", QUALIDADE));
    if (!blob) throw new Error(T.erroAbrir);
    return { bytes: await blob.arrayBuffer(), largura, altura };
  } finally {
    // O iPhone tem pouca memória para canvas: libera na hora
    canvas.width = 0;
    canvas.height = 0;
  }
}

// Endereço temporário para mostrar a foto guardada numa <img>.
// Quem usa deve liberar depois com URL.revokeObjectURL.
export function urlDaFoto(foto) {
  return URL.createObjectURL(new Blob([foto.bytes], { type: "image/jpeg" }));
}
