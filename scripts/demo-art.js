// A flat drawing for each demo event, in the site's own colours. No words and no people.
import sharp from "sharp";

const INK = "#4a272b", CREAM = "#fff1e3", CORAL = "#f7a698", DEEP = "#e08480", TEAL = "#1f6b70", MINT = "#a9e2d4", BUTTER = "#ffd675", SKY = "#a9cbf0", WOOD = "#f4d9b8", NIGHT = "#3c3a66";

const rect = (x, y, w, h, fill, r = 0, more = "") => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${more}/>`;
const circle = (cx, cy, r, fill) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${fill}"/>`;
const path = (d, fill, stroke = "none", width = 0) => `<path d="${d}" fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round"/>`;
const dots = (spots, r, fill) => spots.map(([x, y]) => circle(x, y, r, fill)).join("");

const DRAWINGS = {
  // A small robot on a taped line.
  robot: [MINT, rect(0, 430, 900, 170, WOOD) + path("M-20 520C200 440 330 590 500 505S780 450 930 500", "none", INK, 26)
    + rect(330, 250, 240, 170, CORAL, 40) + circle(400, 320, 34, CREAM) + circle(500, 320, 34, CREAM) + circle(408, 322, 15, INK) + circle(508, 322, 15, INK)
    + path("M410 375Q450 400 490 375", "none", INK, 10) + path("M450 250V185", "none", INK, 12) + circle(450, 170, 24, BUTTER) + circle(380, 440, 40, INK) + circle(520, 440, 40, INK)],
  // Hills, a sun and a pencil.
  sketch: [SKY, circle(720, 140, 70, BUTTER) + path("M0 420Q220 230 450 400T900 350V600H0Z", MINT) + path("M0 500Q260 380 520 500T900 460V600H0Z", TEAL)
    + `<g transform="translate(330 300) rotate(-38)">${rect(0, 0, 300, 70, BUTTER, 6)}${rect(300, 0, 50, 70, CORAL, 14)}${path("M0 0L-80 35L0 70Z", WOOD)}${path("M-52 23L-80 35L-52 47Z", INK)}</g>`],
  // Tools on a pegboard.
  tools: [WOOD, dots(Array.from({ length: 48 }, (_, i) => [80 + (i % 8) * 106, 70 + Math.floor(i / 8) * 92]), 7, "#d9b48c")
    + rect(190, 190, 52, 300, TEAL, 26) + circle(216, 180, 74, TEAL) + rect(196, 90, 40, 80, WOOD) + rect(410, 260, 46, 230, DEEP, 20) + rect(350, 170, 190, 90, INK, 16)
    + rect(660, 300, 50, 190, BUTTER, 24) + rect(674, 120, 22, 190, "#8b8f99", 8) + path("M664 120H706L696 90H674Z", "#8b8f99")],
  // Two dice and a few game pieces.
  dice: [BUTTER, rect(0, 440, 900, 160, DEEP) + `<g transform="rotate(-12 330 320)">${rect(230, 220, 200, 200, CREAM, 36)}${dots([[280, 270], [330, 320], [380, 370]], 20, INK)}</g>`
    + `<g transform="rotate(14 560 300)">${rect(470, 210, 180, 180, CORAL, 32)}${dots([[515, 255], [605, 255], [515, 345], [605, 345]], 19, CREAM)}</g>`
    + circle(160, 450, 44, TEAL) + circle(750, 470, 44, TEAL) + circle(690, 484, 44, MINT)],
  // A circuit board with a sensor sending waves.
  sensor: ["#e4e3f0", rect(170, 250, 420, 260, TEAL, 24) + dots(Array.from({ length: 9 }, (_, i) => [205 + i * 44, 480]), 10, BUTTER) + rect(230, 300, 150, 130, INK, 12)
    + circle(490, 345, 62, CREAM) + circle(490, 345, 30, DEEP) + path("M600 250Q660 345 600 440", "none", DEEP, 20) + path("M660 205Q750 345 660 485", "none", CORAL, 20) + path("M720 160Q840 345 720 530", "none", BUTTER, 20)],
  // A screen under the stars, with rooftops.
  film: [NIGHT, dots([[90, 80], [210, 150], [380, 60], [700, 90], [820, 190], [130, 260], [780, 300]], 7, CREAM) + circle(760, 90, 46, BUTTER) + circle(782, 74, 40, NIGHT)
    + rect(230, 160, 440, 270, CREAM, 18) + path("M410 240L520 295L410 350Z", CORAL) + rect(300, 430, 20, 80, INK) + rect(580, 430, 20, 80, INK)
    + path("M0 600V500H180V470H290V510H620V480H760V520H900V600Z", INK)],
  // A running track with a finish flag.
  run: [MINT, path("M-40 470C200 330 380 600 620 440S860 330 940 330", "none", DEEP, 120) + path("M-40 470C200 330 380 600 620 440S860 330 940 330", "none", CREAM, 10)
    + rect(640, 130, 18, 310, INK, 8) + rect(658, 140, 180, 120, CREAM) + Array.from({ length: 12 }, (_, i) => [i % 6, Math.floor(i / 6)]).filter(([x, y]) => (x + y) % 2 === 0).map(([x, y]) => rect(658 + x * 30, 140 + y * 60, 30, 60, INK)).join("")
    + circle(200, 150, 70, BUTTER)],
};

export async function drawing(name) {
  const [ground, shapes] = DRAWINGS[name];
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 30 900 506.25">${rect(0, 0, 900, 600, ground)}${shapes}</svg>`)).webp({ quality: 82 }).toBuffer();
}
