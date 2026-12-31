import { matierePrincipale, type PointMoyenne, type SegmentMoyenne } from "./modele.ts";

const NS = "http://www.w3.org/2000/svg";
const HAUTEUR = 250;
const MARGE = { haut: 46, droite: 14, bas: 26, gauche: 32 };

const nombre = (n: number) => n.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const date = (d: number) => new Date(d).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });

function svg(nom: string, attributs: Record<string, string | number>, texte?: string): SVGElement {
  const el = document.createElementNS(NS, nom);
  for (const [k, v] of Object.entries(attributs)) el.setAttribute(k, String(v));
  if (texte !== undefined) el.textContent = texte;
  return el;
}

/** Bornes et graduations entières encadrant les valeurs, avec une étendue d'au moins 4 points. */
export function echelle(valeurs: number[]): { min: number; max: number; pas: number } {
  let min = Math.max(0, Math.floor(Math.min(...valeurs) - 0.5));
  let max = Math.min(20, Math.ceil(Math.max(...valeurs) + 0.5));
  while (max - min < 4) {
    if (min > 0) min--;
    if (max - min < 4 && max < 20) max++;
  }
  const pas = max - min <= 6 ? 1 : 2;
  if ((max - min) % pas) { if (max < 20) max++; else min--; }
  return { min, max, pas };
}

export function dessinerCourbe(zone: HTMLElement, segments: SegmentMoyenne[]): void {
  const points = segments.flatMap((s) => s.points.map((p) => ({ ...p, periode: s.nom })));
  const bulle = document.createElement("div");
  bulle.className = "bulle";
  bulle.hidden = true;
  bulle.setAttribute("role", "status");
  let choisi = -1;

  const tracer = () => {
    const largeur = zone.clientWidth;
    if (!largeur) return;
    const debut = segments[0].debut;
    const fin = Math.max(...segments.map((s) => s.fin));
    const { min, max, pas } = echelle(points.map((p) => p.moyenne));
    const x = (d: number) => MARGE.gauche + ((d - debut) / (fin - debut)) * (largeur - MARGE.gauche - MARGE.droite);
    const y = (v: number) => HAUTEUR - MARGE.bas - ((v - min) / (max - min)) * (HAUTEUR - MARGE.haut - MARGE.bas);

    const dessin = svg("svg", {
      width: largeur, height: HAUTEUR, tabindex: 0, role: "application",
      "aria-label": "Évolution de la moyenne générale sur l'année. Flèches gauche et droite pour parcourir les valeurs, aussi présentes dans le tableau.",
    });
    for (let v = min; v <= max; v += pas) {
      dessin.append(svg("line", { class: "grille", x1: MARGE.gauche, x2: largeur - MARGE.droite, y1: y(v), y2: y(v) }));
      dessin.append(svg("text", { class: "graduation", x: MARGE.gauche - 8, y: y(v) + 4, "text-anchor": "end" }, String(v)));
    }
    const mois = new Date(debut);
    mois.setDate(1);
    mois.setMonth(mois.getMonth() + (new Date(debut).getDate() > 20 ? 1 : 0));
    const pasMois = largeur < 560 ? 2 : 1;
    for (; +mois < fin - 10 * 86_400_000; mois.setMonth(mois.getMonth() + pasMois)) {
      const position = Math.max(x(+mois), MARGE.gauche);
      dessin.append(svg("text", { class: "graduation", x: position, y: HAUTEUR - 6 }, mois.toLocaleDateString("fr-FR", { month: "short" })));
    }

    const abreger = segments.some((s) => s.nom.length * 7 > x(s.fin) - x(s.debut) - 8);
    for (const s of segments) {
      const gauche = x(s.debut);
      dessin.append(svg("line", { class: "grille", x1: gauche, x2: gauche, y1: 4, y2: HAUTEUR - MARGE.bas }));
      const nom = abreger ? s.nom.replace(/^(\p{L})\p{L}*\s+/u, "$1") : s.nom;
      dessin.append(svg("text", { class: "graduation", x: gauche + 6, y: 15 }, nom));
      if (s.finale !== null) dessin.append(svg("text", { class: "valeur", x: gauche + 6, y: 33 }, nombre(s.finale)));
      if (!s.points.length) continue;
      const trace = s.points.map((p) => `${x(p.date).toFixed(1)},${y(p.moyenne).toFixed(1)}`).join(" ");
      if (s.points.length > 1) dessin.append(svg("polyline", { class: "trait", points: trace }));
      const dernier = s.points[s.points.length - 1];
      dessin.append(svg("circle", { class: "point", cx: x(dernier.date), cy: y(dernier.moyenne), r: 5 }));
    }
    const repere = svg("line", { class: "repere", y1: MARGE.haut - 6, y2: HAUTEUR - MARGE.bas, visibility: "hidden" });
    const curseur = svg("circle", { class: "point", r: 5, visibility: "hidden" });
    dessin.append(repere, curseur);

    const choisir = (i: number) => {
      choisi = i;
      const p = points[i];
      for (const el of [repere, curseur]) el.setAttribute("visibility", p ? "visible" : "hidden");
      bulle.hidden = !p;
      if (!p) return;
      const px = x(p.date);
      repere.setAttribute("x1", String(px));
      repere.setAttribute("x2", String(px));
      curseur.setAttribute("cx", String(px));
      curseur.setAttribute("cy", String(y(p.moyenne)));
      remplirBulle(bulle, p, p.periode);
      const l = bulle.offsetWidth;
      bulle.style.left = `${Math.max(0, px + 12 + l > largeur ? px - 12 - l : px + 12)}px`;
      bulle.style.top = `${MARGE.haut}px`;
    };
    const viser = (ev: PointerEvent) => {
      const px = ev.clientX - dessin.getBoundingClientRect().left;
      let proche = 0;
      points.forEach((p, i) => { if (Math.abs(x(p.date) - px) < Math.abs(x(points[proche].date) - px)) proche = i; });
      choisir(proche);
    };
    dessin.addEventListener("pointermove", viser as EventListener);
    dessin.addEventListener("pointerdown", viser as EventListener);
    dessin.addEventListener("pointerleave", (ev) => { if ((ev as PointerEvent).pointerType === "mouse") choisir(-1); });
    dessin.addEventListener("blur", () => choisir(-1));
    dessin.addEventListener("keydown", ((ev: KeyboardEvent) => {
      if (ev.key === "Escape") return choisir(-1);
      const sens = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
      if (!sens) return;
      ev.preventDefault();
      choisir(choisi < 0 ? (sens > 0 ? 0 : points.length - 1) : Math.min(points.length - 1, Math.max(0, choisi + sens)));
    }) as EventListener);
    zone.replaceChildren(dessin, bulle);
    bulle.hidden = true;
    choisi = -1;
  };

  let largeurTracee = 0;
  new ResizeObserver(() => {
    if (zone.clientWidth === largeurTracee) return;
    largeurTracee = zone.clientWidth;
    tracer();
  }).observe(zone);
}

function remplirBulle(bulle: HTMLElement, p: PointMoyenne, periode: string): void {
  const ligne = (balise: string, texte: string) => {
    const el = document.createElement(balise);
    el.textContent = texte;
    return el;
  };
  const visibles = p.notes.slice(0, 4).map((n) => {
    const v = n.valeur.mention ?? `${n.valeur.points!.toLocaleString("fr-FR")}/${n.bareme.toLocaleString("fr-FR")}`;
    return ligne("small", `${matierePrincipale(n.matiere)} : ${v}`);
  });
  const reste = p.notes.length - visibles.length;
  bulle.replaceChildren(
    ligne("strong", `${nombre(p.moyenne)}/20`), ligne("small", `${date(p.date)} · ${periode}`),
    ...visibles, ...(reste > 0 ? [ligne("small", `et ${reste} autre${reste > 1 ? "s" : ""} note${reste > 1 ? "s" : ""}`)] : []),
  );
}
