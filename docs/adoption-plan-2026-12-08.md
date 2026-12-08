# Plan d'adoption

> **Généré le** : 2026-12-08
> **Phase du projet** : Production (déduite : 32 fichiers dans `src/`, aucun `project.stage`)
> **Moteur** : non configuré
> **Version du gabarit** : 1.3.0 · workflow `minimal`

Suivre les étapes dans l'ordre et cocher au fur et à mesure. Relancer `/adopt` pour revérifier.

---

## Étape 1 : écarts bloquants

Aucun.

---

## Étape 2 : écarts importants

### 2a. Moteur non configuré
`project.yaml` n'a pas de bloc `engine`, et `CLAUDE.md` contient encore les mentions `[CHOOSE: …]`.

- Commande : `/setup-engine` (choisir **Web** ; le projet est en Vite 7.3.7, TypeScript 5.9.3, three 0.187.0, React 19.2.6)
- Ne pas mettre à jour les dépendances pour coller aux versions de référence du kit (Vite 8, TypeScript 7).
- Durée : 5 min
- [ ] Moteur configuré

### 2b. Document de jeu absent
`design/game-brief.md` n'existe pas. Au niveau `minimal`, c'est le seul document de conception.

- Aucune commande dédiée trouvée pour un jeu déjà construit sans document. `/reverse-document` rédige un brief à partir du code : à relire, car ce qui est déduit doit être confirmé.
- Gabarit : `.claude/docs/templates/game-brief.md`
- Six champs requis : Pitch, Core loop, Goal & fail state, Features, Out of scope, Build order
- Durée : 30 min
- [ ] `design/game-brief.md` écrit et relu

---

## Étape 3 : infrastructure

Pas sur le parcours minimal : l'ordre de construction du brief tient lieu de plan. Ensuite : `/create-stories` (puis `/dev-story` quand des tâches existent).

---

## Étape 4 : écarts moyens

- [ ] Conventions de nommage (`naming.*`) non renseignées. Les reprendre du code existant, via `/setup-engine` ou `/project-settings`. Durée : 5 min
- [ ] Budgets de performance (`performance.*`) non renseignés. Cible demandée le 2026-12-07 : 60 FPS sur GTX 1060 6 Go, 16 Go, i7-7700HQ ; **non démontrée à ce jour**. Durée : 5 min

---

## Étape 5 : améliorations facultatives

- [ ] Pratiques interdites et bibliothèques autorisées (`.claude/docs/technical-preferences.md`) vides, ce qui est normal au départ.

---

## Non évalué

- Documentation de référence du moteur : aucun moteur configuré. À revérifier après 2a.
- Les bancs `tools/*Check.ts` ne sont pas dans `tests/unit/`, emplacement attendu par le kit pour le Web. Les tests ne sont pas exigés à ce niveau ; ne rien déplacer sans le décider.

---

## Tâches existantes

Aucune tâche n'existe encore. Les contrôles de format ne concernent donc rien pour l'instant.

---

## Relancer

Relancer `/adopt` après l'étape 2 pour vérifier que les écarts importants sont résolus.
