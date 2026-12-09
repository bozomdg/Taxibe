/**
 * Vue moteur à pied, façon My Summer Car : le capot se lève, la caméra tourne librement autour du
 * moteur, on survole une pièce, on la choisit, puis on maintient Espace (ou le clic) pour la dévisser ou
 * la revisser. Les règles (usure, stock, effets) sont dans maintenance.ts ; l'affichage 3D dans
 * engineBay.ts. Ce module relie les deux au clavier, à la souris et à la caméra.
 *
 * Le reste du jeu ne le touche que par `EngineHost` (état moteur, messages, effets d'un montage).
 */
import * as THREE from 'three';
import type { TaxibeModelRig } from './malagasyBusModels';
import {
  installPart,
  PART_IDS,
  PARTS,
  partRows,
  removePart,
  warningsOf,
  type Maintenance,
  type PartId,
  type PartRow,
  type WorkResult
} from './maintenance';

export interface EngineHost {
  maint: Maintenance;
  engineOn(): boolean;
  coolant(): number;
  battery(): number;
  say(msg: string): void;
  /** charge de batterie / usure d'embrayage à poser sur la chaîne cinématique après un montage */
  applied(res: WorkResult): void;
  /** coupe le contact (le capot s'ouvre moteur arrêté) */
  cutEngine(): void;
}

/** Ce que le HUD affiche, mis à jour avec la télémétrie. */
export interface EngineTelemetry {
  /** vue moteur ouverte */
  view: boolean;
  hover: PartId | null;
  selected: PartId | null;
  /** 0..1, travail en cours sur la pièce choisie */
  progress: number;
  /** ce que fait Espace sur la pièce choisie, ou comment la choisir */
  action: string;
  /** ce que fait une pièce usée, pour la pièce choisie ou survolée */
  detail: string;
  rows: PartRow[];
  /** pièces usées ou absentes, en permanence */
  warnings: string[];
  battery: number;
}

export const NO_ENGINE: EngineTelemetry = {
  view: false,
  hover: null,
  selected: null,
  progress: 0,
  action: '',
  detail: '',
  rows: [],
  warnings: [],
  battery: 100
};

const ease = (t: number) => t * t * (3 - 2 * t);
const clamp = THREE.MathUtils.clamp;

export function createEngineMode(rig: TaxibeModelRig, camera: THREE.PerspectiveCamera, host: EngineHost) {
  const bay = rig.engineBay;
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2(2, 2);
  const eye = new THREE.Vector3();
  const aim = new THREE.Vector3();
  const look = new THREE.Matrix4();
  const aimQuat = new THREE.Quaternion();
  const latch = new THREE.Vector3();

  let hood = 0;
  let hoodWant = false;
  let view = false;
  let blend = 0;
  // orbite autour du moteur, repère de la caisse : yaw 0 = vu de face, limité à ±70° (côté cabine, le capot levé bouche la vue)
  let yaw = 0;
  let pitch = 0.95;
  let dist = 1.9;
  let hover: PartId | null = null;
  let selected: PartId | null = null;
  let drag: { x: number; y: number } | null = null;
  let mouseHeld = false;
  let spaceHeld = false;
  let lock = false;
  let working: PartId | null = null;
  let progress = 0;
  let syncT = 0;
  let wasPointer = false;

  bay.sync(host.maint);

  const focus = () => bay.setFocus(hover, selected);

  const open = () => {
    if (view) return;
    if (host.engineOn()) {
      host.cutEngine();
      host.say('Tu coupes le contact pour ouvrir le capot.');
    } else host.say('Capot ouvert. Survole une pièce, clique pour la choisir, maintiens Espace pour la dévisser.');
    view = true;
    hoodWant = true;
    yaw = 0;
    pitch = 0.95;
    dist = 1.9;
    bay.sync(host.maint);
    if (document.pointerLockElement) document.exitPointerLock();
  };

  const close = () => {
    if (!view && !hoodWant) return;
    view = false;
    hoodWant = false;
    hover = null;
    selected = null;
    drag = null;
    mouseHeld = false;
    spaceHeld = false;
    working = null;
    progress = 0;
    focus();
  };

  const finish = (id: PartId, installed: boolean) => {
    const res = installed
      ? removePart(host.maint, id, { engineOn: host.engineOn(), coolantTemp: host.coolant() }, host.battery())
      : installPart(host.maint, id, { engineOn: host.engineOn(), coolantTemp: host.coolant() });
    host.say(res.message);
    if (res.ok) {
      host.applied(res);
      bay.sync(host.maint);
    }
  };

  const actionText = (): string => {
    if (!selected) return hover ? `Clique pour choisir : ${PARTS[hover].label}` : 'Survole une pièce et clique pour la choisir (Tab : pièce suivante)';
    const st = host.maint.parts[selected];
    const spares = host.maint.stock[selected].length;
    const sec = PARTS[selected].workSec.toFixed(1);
    if (st.installed) return `${PARTS[selected].label} : maintiens Espace ou le clic pour la dévisser (${sec} s)`;
    if (spares > 0) return `${PARTS[selected].label} : maintiens Espace pour monter celle de ta poche (${sec} s)`;
    return `${PARTS[selected].label} démontée, rien en poche : achète-en une au garage`;
  };

  return {
    get view() {
      return view;
    },
    /** vue moteur ouverte ou en train de se fondre : la caméra n'est pas celle du chauffeur */
    get active() {
      return view || blend > 0;
    },
    /** vrai tant que le capot n'est pas retombé : la baie reste dessinée */
    get hoodOpen() {
      return hood > 0.01;
    },
    open,
    close,
    toggle: () => (view ? close() : open()),
    /** le chauffeur à pied est-il devant le capot ? */
    reach(wx: number, wz: number, r = 1.9): boolean {
      latch.copy(rig.hoodLatch);
      rig.chassis.localToWorld(latch);
      return Math.hypot(wx - latch.x, wz - latch.z) < r;
    },
    cycle(dir: number) {
      const i = selected ? PART_IDS.indexOf(selected) : dir > 0 ? -1 : 0;
      selected = PART_IDS[(i + dir + PART_IDS.length) % PART_IDS.length];
      lock = true;
      focus();
    },
    setSpace(on: boolean) {
      spaceHeld = on;
    },
    pointerMove(e: PointerEvent, rect: DOMRect) {
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      wasPointer = true;
      if (drag) {
        yaw = clamp(yaw - (e.clientX - drag.x) * 0.008, -1.25, 1.25);
        pitch = clamp(pitch + (e.clientY - drag.y) * 0.006, 0.55, 1.45);
        drag = { x: e.clientX, y: e.clientY };
      }
    },
    pointerDown(e: PointerEvent, rect: DOMRect) {
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      wasPointer = true;
      if (view && hood > 0.92) {
        // un toucher sans survol préalable (tactile) doit déjà viser la bonne pièce
        ray.setFromCamera(ndc, camera);
        hover = bay.pick(ray);
      }
      if (e.button === 0 && hover) {
        selected = hover;
        mouseHeld = true;
        lock = false;
        focus();
      } else {
        drag = { x: e.clientX, y: e.clientY };
        if (e.button === 0 && !hover) {
          selected = null;
          focus();
        }
      }
    },
    pointerUp() {
      drag = null;
      mouseHeld = false;
    },
    wheel(deltaY: number) {
      dist = clamp(dist + deltaY * 0.0016, 0.9, 2.8);
    },

    /** Après le calcul de la caméra à pied : y mêle la caméra orbitale (fondu à l'entrée et à la sortie). */
    applyCamera(dt: number) {
      blend = clamp(blend + (view ? dt / 0.75 : -dt / 0.5), 0, 1);
      if (blend <= 0) return;
      aim.copy(bay.center);
      rig.chassis.localToWorld(aim);
      eye.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(dist).add(bay.center);
      rig.chassis.localToWorld(eye);
      look.lookAt(eye, aim, camera.up);
      aimQuat.setFromRotationMatrix(look);
      const k = ease(blend);
      camera.position.lerp(eye, k);
      camera.quaternion.slerp(aimQuat, k);
      camera.updateMatrixWorld();
    },

    /** Une fois par image : capot, survol, travail en cours. `dom` reçoit le curseur. */
    update(dt: number, dom: HTMLElement) {
      hood = clamp(hood + (hoodWant ? dt / 0.9 : -dt / 0.7), 0, 1);
      rig.hoodPivot.rotation.x = -rig.hoodOpenAngle * ease(hood);
      const shown = hood > 0.01;
      bay.group.visible = shown;
      bay.light.intensity = shown ? 6 * ease(hood) : 0;
      if (!shown) {
        if (dom.style.cursor) dom.style.cursor = '';
        return;
      }
      bay.animate(dt, { running: host.engineOn(), rpm: 800, hot: host.coolant() > 100 });

      const ready = view && hood > 0.92;
      if (ready && wasPointer) {
        ray.setFromCamera(ndc, camera);
        const h = bay.pick(ray);
        if (h !== hover) {
          hover = h;
          focus();
        }
      }
      dom.style.cursor = !view ? '' : hover ? 'pointer' : drag ? 'grabbing' : 'grab';

      // le maintien de Espace agit sur la pièce choisie ; le clic seulement tant qu'on la survole encore
      const held = spaceHeld || (mouseHeld && hover === selected);
      if (!held) lock = false;
      if (ready && selected && held && !lock) {
        const installed = host.maint.parts[selected].installed;
        if (installed || host.maint.stock[selected].length > 0) {
          if (working !== selected) {
            working = selected;
            progress = 0;
          }
          progress += dt / PARTS[selected].workSec;
          if (progress >= 1) {
            finish(selected, installed);
            working = null;
            progress = 0;
            lock = true;
          }
        } else {
          host.say(actionText());
          lock = true;
        }
      } else {
        working = null;
        progress = 0;
      }

      // l'usure change la teinte des pièces : on rafraîchit de temps en temps
      syncT += dt;
      if (syncT > 0.6) {
        syncT = 0;
        bay.sync(host.maint);
      }
    },

    /** Position écran (-1..1) du centre de chaque pièce : pour les essais automatiques. */
    partNdc(): Record<string, [number, number]> {
      const out: Record<string, [number, number]> = {};
      const v = new THREE.Vector3();
      for (const id of PART_IDS) {
        v.copy(bay.parts[id].anchor);
        rig.chassis.localToWorld(v);
        v.project(camera);
        out[id] = [v.x, v.y];
      }
      return out;
    },

    telemetry(): EngineTelemetry {
      const focusId = selected ?? hover;
      return {
        view,
        hover,
        selected,
        progress: working ? clamp(progress, 0, 1) : 0,
        action: view ? actionText() : '',
        detail: focusId ? PARTS[focusId].wearText : '',
        rows: partRows(host.maint),
        warnings: warningsOf(host.maint),
        battery: Math.round(host.battery())
      };
    }
  };
}

export type EngineMode = ReturnType<typeof createEngineMode>;
