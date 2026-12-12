// Tests des cartes à collectionner (Boosters.gs + Cartes.gs) sur le faux Apps Script.
const assert = require("assert");
const H = require("../tools/gas-harness.js");
let n = 0; function t(name, fn) { try { fn(); n++; } catch (e) { console.error("ÉCHEC:", name, "\n ", e.stack); process.exitCode = 1; } }

const gas = H();
gas.run("initialiserClasseur");
const cfg = () => Object.fromEntries(gas.rows("Configuration").map((r) => [r[0], r[1]]));
const prof = cfg().CodeProfesseur;
const imp = gas.post({ action: "admin.eleves.importer", code: prof, liste: "Dupont;Camille;3TID\nMartin;Léa;3TID\nPetit;Noah;4TQ" });
const [cam, lea, noah] = imp.messages.map((m) => m.code);
const C = gas.context;

// ---- Catalogue
t("catalogue cohérent", () => {
  const ids = new Set();
  C.CARTES.forEach((c) => {
    assert.ok(!ids.has(c.id), "doublon " + c.id); ids.add(c.id);
    assert.ok(C.SERIES_CARTES.some((s) => s.id === c.serie), "série inconnue " + c.id);
    assert.ok(C.RARETES.includes(c.rarete), "rareté " + c.id);
    assert.ok(["calc", "word", "commun"].includes(c.app));
    assert.ok(c.theorie && c.theorie.length < 260, "théorie trop longue (carte) : " + c.id);
    assert.ok(c.nom.length <= 32, "nom trop long : " + c.id);
    assert.ok(c.defi && c.defi.taches.length, "défi manquant " + c.id);
  });
  C.SERIES_CARTES.forEach((s) => assert.strictEqual(C.carteParId(s.legendaire).rarete, "legendaire"));
  assert.ok(C.CARTES.length >= 45);
});

t("chaque défi est réussi par sa propre référence (et raté par une cellule vide)", () => {
  const E = C.CalcEngine;
  C.CARTES.forEach((c) => {
    const formules = c.defi.taches.filter((x) => x.type !== "format");
    if (!formules.length) return;
    const rep = {}; formules.forEach((x) => { rep[x.cell] = x.ref; });
    const g = E.gradeAll(formules, rep, E.gridFromRows(c.defi.grille, "A1"), { variants: 3, seed: 7 });
    assert.strictEqual(g.total, g.max, "défi " + c.id + " : " + JSON.stringify(g.results.filter((r) => !r.ok)));
    const vide = E.gradeAll(formules, {}, E.gridFromRows(c.defi.grille, "A1"), { variants: 3, seed: 7 });
    assert.ok(vide.total < vide.max, "défi " + c.id + " réussi à vide");
  });
});

t("exemples : les formules s'évaluent sans erreur (sauf #NOM? voulu)", () => {
  const E = C.CalcEngine;
  C.CARTES.filter((c) => c.exemple && c.exemple.formule).forEach((c) => {
    const v = E.evaluate(c.exemple.formule, E.gridFromRows(c.exemple.grille, "A1"), {});
    if (c.id === "calc-nom" || c.id === "calc-div0") assert.ok(E.isError(v), c.id);
    else assert.ok(!E.isError(v), c.id + " → " + JSON.stringify(v));
  });
});

// ---- Entraînement recorrigé côté serveur
t("entraînement faux : pas de booster", () => {
  const r = gas.post({ action: "entrainement.valider", code: cam, exId: "calc-01-e1", reponses: { B6: "5700" }, idEnvoi: "e1" });
  assert.strictEqual(r.reussi, false); assert.strictEqual(r.gains.length, 0);
  assert.strictEqual(gas.rows("Cartes - Boosters").length, 0);
});
t("entraînement juste après un essai raté : booster normal", () => {
  const r = gas.post({ action: "entrainement.valider", code: cam, exId: "calc-01-e1", reponses: { B6: "=SOMME(B2:B5)" }, idEnvoi: "e2" });
  assert.strictEqual(r.reussi, true); assert.strictEqual(r.gains.length, 1); assert.strictEqual(r.gains[0].type, "entrainement");
  assert.strictEqual(r.activites["calc-01-e1"].etat, "reussi");
});
t("même envoi rejoué / entraînement refait : rien de plus", () => {
  gas.post({ action: "entrainement.valider", code: cam, exId: "calc-01-e1", reponses: { B6: "=SOMME(B2:B5)" }, idEnvoi: "e2" });
  const r = gas.post({ action: "entrainement.valider", code: cam, exId: "calc-01-e1", reponses: { B6: "=SOMME(B2:B5)" }, idEnvoi: "e3" });
  assert.strictEqual(r.gains.length, 0);
  assert.strictEqual(gas.rows("Cartes - Boosters").length, 1);
});
t("réussi du premier coup : booster parfait avec une shiny", () => {
  const r = gas.post({ action: "entrainement.valider", code: lea, exId: "calc-01-e1", reponses: { B6: "=SOMME(B2:B5)" }, idEnvoi: "l1" });
  assert.strictEqual(r.gains[0].type, "parfait");
  const contenu = JSON.parse(gas.rows("Cartes - Boosters").find((l) => l[1] === lea)[8]);
  assert.strictEqual(contenu.length, 5);
  assert.ok(contenu.some((c) => c.shiny));
});
t("le navigateur ne peut pas forger « réussi »", () => {
  gas.post({ action: "progression.enregistrer", code: noah, exId: "calc-01-e2", type: "entrainement", etat: "reussi", score: 9, max: 9, idEnvoi: "n1" });
  assert.strictEqual(gas.rows("Cartes - Boosters").filter((l) => l[1] === noah).length, 0);
});

// ---- Album et ouverture
let album;
t("état de l'album : boosters fermés, silhouettes sans verso", () => {
  album = gas.post({ action: "boosters.etat", code: cam });
  assert.strictEqual(album.boosters.length, 1);
  assert.ok(album.cartes.every((c) => !c.theorie && !c.defi), "pas de verso avant ouverture");
  assert.ok(album.series.find((s) => s.id === "calc-formules").ouverte);
  assert.ok(!album.series.find((s) => s.id === "calc-forme").ouverte);
});
let ouvert;
t("ouverture : 5 cartes des séries ouvertes (ou aperçu), le plus rare en dernier", () => {
  ouvert = gas.post({ action: "boosters.ouvrir", code: cam, idBooster: album.boosters[0].id });
  const cartes = ouvert.ouvert.cartes;
  assert.strictEqual(cartes.length, 5);
  assert.ok(cartes.every((c) => c.theorie && c.defi && !JSON.stringify(c.defi).includes("ref")));
  const rang = cartes.map((c) => C.RARETES.indexOf(c.rarete));
  assert.deepStrictEqual(rang, rang.slice().sort((a, b) => a - b));
  cartes.forEach((c) => assert.ok(c.apercu || ["calc-formules", "calc-conditions", "calc-recopie"].includes(c.serie), c.id));
  assert.ok(cartes.some((c) => c.nouvelle));
  assert.strictEqual(ouvert.boosters.length, 0);
  assert.ok(Object.keys(ouvert.collection).length >= 4);
});
t("réouvrir le même booster : même contenu, plus rien de nouveau", () => {
  const r = gas.post({ action: "boosters.ouvrir", code: cam, idBooster: album.boosters[0].id });
  assert.deepStrictEqual(r.ouvert.cartes.map((c) => c.id), ouvert.ouvert.cartes.map((c) => c.id));
  assert.ok(r.ouvert.cartes.every((c) => !c.nouvelle));
});
t("le booster d'un autre élève est introuvable", () => {
  const b = gas.post({ action: "boosters.etat", code: lea }).boosters[0];
  assert.strictEqual(gas.post({ action: "boosters.ouvrir", code: cam, idBooster: b.id }).ok, false);
});

// ---- Défi de la carte
t("défi : faux puis juste → shiny, une seule fois", () => {
  const carte = ouvert.ouvert.cartes.find((c) => !c.shiny && c.defi.taches.every((x) => x.type === "formule"));
  const def = C.carteParId(carte.id).defi;
  const faux = gas.post({ action: "carte.defi", code: cam, carteId: carte.id, reponses: {} });
  assert.strictEqual(faux.valide, false); assert.strictEqual(faux.shiny, false);
  const rep = {}; def.taches.forEach((x) => { rep[x.cell] = x.ref; });
  const ok = gas.post({ action: "carte.defi", code: cam, carteId: carte.id, reponses: rep });
  assert.strictEqual(ok.valide, true); assert.strictEqual(ok.shiny, true);
  assert.strictEqual(ok.album.collection[carte.id].shiny, true);
  assert.strictEqual(gas.post({ action: "carte.defi", code: cam, carteId: carte.id, reponses: rep }).shiny, false);
});
t("défi d'une carte non possédée refusé", () => {
  const absente = C.CARTES.find((c) => !ouvert.collection[c.id]);
  assert.strictEqual(gas.post({ action: "carte.defi", code: cam, carteId: absente.id, reponses: {} }).ok, false);
});

// ---- Formatif : premium au premier essai sans indice
t("formatif validé au premier essai : booster premium (6 cartes)", () => {
  const r = gas.post({ action: "formatif.soumettre", code: noah, exId: "calc-01-f1", reponses: { B7: "=SOMME(B2:B6)", B8: "=MOYENNE(B2:B6)", B9: "=MAX(B2:B6)", B10: "=B7/E1" } });
  assert.strictEqual(r.valide, true); assert.strictEqual(r.gains[0].type, "premium");
  const contenu = JSON.parse(gas.rows("Cartes - Boosters").find((l) => l[1] === noah)[8]);
  assert.strictEqual(contenu.length, 6);
  const rares = contenu.filter((c) => C.RARETES.indexOf(C.carteParId(c.id).rarete) >= 2);
  assert.ok(rares.length >= 2, JSON.stringify(contenu));
});

// ---- Plafond quotidien et réserve
t("au-delà du plafond, les boosters attendent en réserve", () => {
  gas.post({ action: "admin.config", code: prof, changements: {} });
  C.ecrireConfig("BoostersParJour", "2");
  const u = { role: "eleve", code: C.normaliserCode(noah), nom: "Petit", prenom: "Noah", classe: "4TQ" };
  C.avecVerrou(() => { C.gagnerBooster(u, "test-1", "entrainement"); C.gagnerBooster(u, "test-2", "entrainement"); });
  const etat = gas.post({ action: "boosters.etat", code: noah });
  assert.strictEqual(etat.boosters.length, 2); assert.strictEqual(etat.reserve, 1);
  C.ecrireConfig("BoostersParJour", "4");
  const apres = gas.post({ action: "boosters.etat", code: noah });
  assert.strictEqual(apres.boosters.length, 3); assert.strictEqual(apres.reserve, 0);
});

// ---- Pitié
t("pitié : après 7 boosters sans épique, le 8e en contient une", () => {
  const u = { role: "eleve", code: "PITIE001", nom: "P", prenom: "P", classe: "X" };
  const cb = C.cfgBoosters();
  for (let i = 0; i < 7; i++) C.ajouterLigne(C.ONGLETS.BOOSTERS, [new Date(), "PITI-E001", "P", "P", "X", "BX" + i, "src" + i, "entrainement", JSON.stringify([{ id: "calc-somme" }]), "OUVERT", new Date(), new Date(), ""]);
  for (let essai = 0; essai < 20; essai++) {
    const tirage = C.tirerBooster(u.code, "entrainement", cb);
    assert.ok(tirage.some((c) => C.RARETES.indexOf(C.carteParId(c.id).rarete) >= 3), JSON.stringify(tirage));
  }
});

// ---- Échange d'éclats et série complète
t("éclats : échange refusé sans assez d'éclats, accepté sinon ; série complète → légendaire", () => {
  const code = C.normaliserCode(cam);
  const serie = C.CARTES.filter((c) => c.serie === "calc-conditions" && c.rarete !== "legendaire");
  // Les boosters précédents sont tirés au hasard : on choisit une carte que Camille n'a VRAIMENT pas encore,
  // et on lui donne toutes les autres de la série (déterministe quel que soit le tirage).
  const dejaLa = gas.post({ action: "boosters.etat", code: cam }).collection;
  const manquante = serie.find((c) => !dejaLa[c.id]);
  assert.ok(manquante, "au moins une carte de la série manque encore");
  const eclatsAvant = gas.post({ action: "boosters.etat", code: cam }).eclats;
  if (eclatsAvant < 10) assert.strictEqual(gas.post({ action: "carte.echanger", code: cam, carteId: manquante.id }).ok, false, "refus sans assez d'éclats");
  // Donne à Camille toutes les autres cartes de la série, avec 12 doubles (= au moins 12 éclats)
  const contenu = serie.filter((c) => c.id !== manquante.id).map((c) => ({ id: c.id })).concat(Array.from({ length: 12 }, () => ({ id: "calc-somme" })));
  C.ajouterLigne(C.ONGLETS.BOOSTERS, [new Date(), cam, "Dupont", "Camille", "3TID", "BTEST", "test-eclats", "cadeau", JSON.stringify(contenu), "OUVERT", new Date(), new Date(), ""]);
  const avant = gas.post({ action: "boosters.etat", code: cam });
  assert.ok(avant.eclats >= 10);
  assert.strictEqual(gas.post({ action: "carte.echanger", code: cam, carteId: "calc-visicalc" }).ok, false, "légendaire non échangeable");
  const r = gas.post({ action: "carte.echanger", code: cam, carteId: manquante.id });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.eclats, avant.eclats - 10);
  assert.ok(r.collection[manquante.id]);
  assert.ok(r.gains.some((g) => g.type === "recompense"), "booster récompense");
  const rec = r.boosters.find((b) => b.type === "recompense");
  const o = gas.post({ action: "boosters.ouvrir", code: cam, idBooster: rec.id });
  assert.strictEqual(o.ouvert.cartes.length, 1);
  assert.strictEqual(o.ouvert.cartes[0].id, "calc-lotus"); assert.strictEqual(o.ouvert.cartes[0].shiny, true);
  assert.ok(code);
});

// ---- Pause pendant le sommatif
t("pendant un sommatif ouvert, l'album est en pause pour l'élève qui compose", () => {
  gas.post({ action: "admin.config", code: prof, changements: { EtatSommatif: "OUVERT", FinSommatif: new Date(Date.now() + 3600e3).toISOString() } });
  assert.strictEqual(gas.post({ action: "boosters.etat", code: lea }).pause, true);
  const b = gas.post({ action: "boosters.etat", code: lea });
  assert.strictEqual(gas.post({ action: "boosters.ouvrir", code: lea, idBooster: (b.boosters[0] || {}).id || "x" }).ok, false);
  gas.post({ action: "admin.config", code: prof, changements: { EtatSommatif: "FERME" } });
  assert.strictEqual(gas.post({ action: "boosters.etat", code: lea }).pause, false);
});

// ---- Panneau enseignant
t("prof : suivi des albums, cadeau à une classe, interrupteur", () => {
  const a = gas.post({ action: "admin.boosters", code: prof });
  assert.strictEqual(a.eleves.length, 3);
  assert.strictEqual(gas.post({ action: "admin.boosters", code: cam }).ok, false);
  const o = gas.post({ action: "admin.boosters.offrir", code: prof, classe: "4TQ" });
  assert.strictEqual(o.offerts, 1);
  assert.ok(gas.post({ action: "boosters.etat", code: noah }).boosters.some((b) => b.type === "cadeau"));
  assert.ok(!gas.post({ action: "boosters.etat", code: lea }).boosters.some((b) => b.type === "cadeau"));
  gas.post({ action: "admin.boosters.activer", code: prof, actif: false });
  assert.strictEqual(gas.post({ action: "boosters.etat", code: lea }).actif, false);
  const r = gas.post({ action: "entrainement.valider", code: lea, exId: "calc-01-e2", reponses: {}, idEnvoi: "z1" });
  assert.strictEqual(r.gains.length, 0);
  gas.post({ action: "admin.boosters.activer", code: prof, actif: true });
});
t("prof : aperçu de toutes les cartes avec leur verso", () => {
  const a = gas.post({ action: "boosters.etat", code: prof });
  assert.strictEqual(a.apercuProf, true);
  assert.ok(a.cartes.every((c) => c.theorie));
});

console.log(n + " tests boosters réussis");
