"use client";

import * as React from "react";
import { useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";

import { useSceneContext } from "@/components/three/scene-context";
import { resolveParticleCount } from "@/lib/three";

import type { HomePointerTarget, HomeScrollSceneState } from "./home-3d-types";

export interface MarketplaceJourneySceneProps {
  /** Deterministic scroll choreography target updated exclusively by GSAP ScrollTrigger. */
  scrollStateRef: React.RefObject<HomeScrollSceneState>;
  /** Passive desktop fine-pointer parallax target (-1..1) with zero React re-renders. */
  pointerRef: React.RefObject<HomePointerTarget>;
  /** RTL Arabic vs LTR English directional symmetry. */
  isRtl?: boolean;
}

type DisciplineKind =
  | "creative"
  | "technical"
  | "educational"
  | "academic"
  | "professional";

interface DisciplineNodeSpec {
  id: DisciplineKind;
  radiusX: number;
  radiusZ: number;
  inclinationX: number;
  inclinationZ: number;
  baseAngle: number;
  arcAngle: number;
  workflowSlot: number;
  accent: boolean;
}

interface SatelliteBeaconSpec {
  radiusX: number;
  radiusZ: number;
  inclinationX: number;
  inclinationZ: number;
  baseAngle: number;
  size: number;
}

/**
 * Five abstract geometric emblems corresponding to Masarak's real active
 * marketplace categories (Creative/Design, Technical/Programming, Education,
 * Academic/Research, Professional/Services) without inventing platform features.
 */
const DISCIPLINE_NODE_SPECS: readonly DisciplineNodeSpec[] = [
  {
    id: "creative",
    radiusX: 1.98,
    radiusZ: 1.62,
    inclinationX: 0.38,
    inclinationZ: -0.26,
    baseAngle: 0.35,
    arcAngle: -1.12,
    workflowSlot: -2,
    accent: true,
  },
  {
    id: "technical",
    radiusX: 2.1,
    radiusZ: 1.56,
    inclinationX: -0.46,
    inclinationZ: 0.32,
    baseAngle: 1.62,
    arcAngle: -0.56,
    workflowSlot: -1,
    accent: false,
  },
  {
    id: "educational",
    radiusX: 1.86,
    radiusZ: 1.84,
    inclinationX: 0.24,
    inclinationZ: 0.52,
    baseAngle: 2.88,
    arcAngle: 0,
    workflowSlot: 0,
    accent: true,
  },
  {
    id: "academic",
    radiusX: 2.18,
    radiusZ: 1.52,
    inclinationX: -0.3,
    inclinationZ: -0.44,
    baseAngle: 4.15,
    arcAngle: 0.56,
    workflowSlot: 1,
    accent: false,
  },
  {
    id: "professional",
    radiusX: 1.9,
    radiusZ: 1.94,
    inclinationX: 0.56,
    inclinationZ: 0.16,
    baseAngle: 5.4,
    arcAngle: 1.12,
    workflowSlot: 2,
    accent: true,
  },
] as const;

/** Secondary customer/specialist connection beacons shown on medium & high device tiers. */
const SATELLITE_BEACON_SPECS: readonly SatelliteBeaconSpec[] = [
  {
    radiusX: 2.38,
    radiusZ: 1.72,
    inclinationX: -0.22,
    inclinationZ: 0.58,
    baseAngle: 0.98,
    size: 0.085,
  },
  {
    radiusX: 2.28,
    radiusZ: 1.64,
    inclinationX: 0.48,
    inclinationZ: -0.48,
    baseAngle: 3.45,
    size: 0.08,
  },
  {
    radiusX: 2.42,
    radiusZ: 1.78,
    inclinationX: -0.52,
    inclinationZ: -0.22,
    baseAngle: 5.02,
    size: 0.075,
  },
] as const;

function mulberry32(seed: number): () => number {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createSoftParticleTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") {
    return null;
  }

  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;

  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return null;
  }

  const gradient = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2,
  );
  gradient.addColorStop(0, "rgba(255, 255, 255, 1)");
  gradient.addColorStop(0.32, "rgba(255, 255, 255, 0.7)");
  gradient.addColorStop(0.7, "rgba(255, 255, 255, 0.14)");
  gradient.addColorStop(1, "rgba(255, 255, 255, 0)");

  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}

/** Evaluates a tilted 3D orbital point into a pre-allocated Vector3 (zero GC). */
function computeTiltedOrbitPoint(
  radiusX: number,
  radiusZ: number,
  inclinationX: number,
  inclinationZ: number,
  angle: number,
  target: THREE.Vector3,
): THREE.Vector3 {
  const x0 = Math.cos(angle) * radiusX;
  const z0 = Math.sin(angle) * radiusZ;

  const cosX = Math.cos(inclinationX);
  const sinX = Math.sin(inclinationX);
  const y1 = -z0 * sinX;
  const z1 = z0 * cosX;

  const cosZ = Math.cos(inclinationZ);
  const sinZ = Math.sin(inclinationZ);
  const x2 = x0 * cosZ - y1 * sinZ;
  const y2 = x0 * sinZ + y1 * cosZ;

  return target.set(x2, y2, z1);
}

/**
 * Deterministic multi-chapter position resolver for each of Masarak's 5 service
 * discipline emblems. Smoothly blends between:
 * 1. Hero Nexus constellation (tilted orbital pathways around hub)
 * 2. Categories Discipline Expansion (wide architectural arc)
 * 3. Providers Specialist Network (tighter triangulated trust constellation)
 * 4. How-It-Works Pathway Alignment (ordered horizontal step rail, RTL/LTR aware)
 * 5. CTA Unified Convergence (poised symmetric halo)
 */
function computeDisciplinePosition(
  spec: DisciplineNodeSpec,
  index: number,
  state: HomeScrollSceneState,
  rtlSign: number,
  outOrbit: THREE.Vector3,
  outArc: THREE.Vector3,
  outCluster: THREE.Vector3,
  outWorkflow: THREE.Vector3,
  target: THREE.Vector3,
): THREE.Vector3 {
  const angle = spec.baseAngle + state.scrollOrbitAngle * (index % 2 === 0 ? 1 : -0.85);
  computeTiltedOrbitPoint(
    spec.radiusX,
    spec.radiusZ,
    spec.inclinationX,
    spec.inclinationZ,
    angle,
    outOrbit,
  );

  // Formation B: Panoramic Categories amphitheater arc
  const arcX = Math.sin(spec.arcAngle) * 2.55 * rtlSign;
  const arcY = Math.cos(spec.arcAngle * 1.25) * 0.72 - 0.1;
  const arcZ = (Math.cos(spec.arcAngle) - 0.55) * 1.15;
  outArc.set(arcX, arcY, arcZ);

  // Formation C: Tighter triangulated Providers specialist network
  const clusterAngle = spec.baseAngle + state.scrollOrbitAngle * 0.65;
  const clusterRadius = 1.48 + (index % 2) * 0.28;
  outCluster.set(
    Math.cos(clusterAngle) * clusterRadius,
    Math.sin(clusterAngle * 1.5) * 0.62,
    Math.sin(clusterAngle) * clusterRadius * 0.85,
  );

  // Formation D: Horizontal stepped 4/5-node pathway rail (RTL/LTR reading order)
  const wfX = spec.workflowSlot * 1.05 * rtlSign;
  const wfY = Math.sin(spec.workflowSlot * 0.65) * 0.22;
  const wfZ = -Math.abs(spec.workflowSlot) * 0.16 + 0.35;
  outWorkflow.set(wfX, wfY, wfZ);

  target.copy(outOrbit);
  if (state.disciplineSpread > 0.001) {
    target.lerp(outArc, Math.min(1, state.disciplineSpread));
  }
  if (state.networkCluster > 0.001) {
    target.lerp(outCluster, Math.min(1, state.networkCluster));
  }
  if (state.workflowAlign > 0.001) {
    target.lerp(outWorkflow, Math.min(1, state.workflowAlign));
  }

  return target;
}

/**
 * Masarak Scroll-Responsive Cinematic 3D Marketplace Scene (T-045).
 *
 * Renders inside a single persistent `<SceneCanvas>` without remounting on
 * theme changes, evolving deterministically across all 5 homepage sections:
 * Hero -> Categories -> Featured Providers -> How It Works -> Call To Action.
 */
export function MarketplaceJourneyScene({
  scrollStateRef,
  pointerRef,
  isRtl = false,
}: MarketplaceJourneySceneProps) {
  const { theme, profile, prefersReducedMotion } = useSceneContext();
  const { viewport, invalidate } = useThree();

  const isDark = theme === "dark";
  const rtlSign = isRtl ? -1 : 1;

  // Theme palettes derived directly from Masarak's official Petrol Blue & Silver tokens (T-049)
  const palette = React.useMemo(
    () =>
      isDark
        ? {
            ambientColor: "#142B35",
            ambientIntensity: 0.74,
            hemiSky: "#78B2BE",
            hemiGround: "#0A151B",
            hemiIntensity: 0.6,
            keyColor: "#F4F7F8",
            keyIntensity: 1.32,
            rimEmerald: "#34798A",
            rimTurquoise: "#78B2BE",
            rimIntensity: 1.7,
            coreLightColor: "#78B2BE",
            coreLightIntensity: 1.85,
            shellColor: "#142B35",
            shellEmissive: "#193744",
            shellEmissiveIntensity: 0.48,
            edgeColor: "#C5D4D9",
            edgeOpacity: 0.52,
            coreColor: "#78B2BE",
            coreEmissive: "#4B91A1",
            coreEmissiveIntensity: 1.12,
            primaryRing: "#78B2BE",
            secondaryRing: "#4B91A1",
            tertiaryRing: "#34798A",
            nodeAccent: "#78B2BE",
            nodeEmerald: "#34798A",
            nodeWireframe: "#C5D4D9",
            filamentColor: "#4B91A1",
            filamentOpacity: 0.36,
            particlePrimary: "#78B2BE",
            particleSecondary: "#C5D4D9",
            particleMuted: "#34798A",
            particleOpacity: 0.66,
          }
        : {
            ambientColor: "#EAF0F2",
            ambientIntensity: 1.16,
            hemiSky: "#FFFFFF",
            hemiGround: "#D5E0E4",
            hemiIntensity: 0.9,
            keyColor: "#FFFFFF",
            keyIntensity: 1.38,
            rimEmerald: "#17485A",
            rimTurquoise: "#34798A",
            rimIntensity: 0.96,
            coreLightColor: "#34798A",
            coreLightIntensity: 0.92,
            shellColor: "#102A36",
            shellEmissive: "#17485A",
            shellEmissiveIntensity: 0.28,
            edgeColor: "#C5D4D9",
            edgeOpacity: 0.62,
            coreColor: "#34798A",
            coreEmissive: "#17485A",
            coreEmissiveIntensity: 0.58,
            primaryRing: "#34798A",
            secondaryRing: "#17485A",
            tertiaryRing: "#C5D4D9",
            nodeAccent: "#34798A",
            nodeEmerald: "#17485A",
            nodeWireframe: "#C5D4D9",
            filamentColor: "#17485A",
            filamentOpacity: 0.28,
            particlePrimary: "#34798A",
            particleSecondary: "#17485A",
            particleMuted: "#C5D4D9",
            particleOpacity: 0.44,
          },
    [isDark],
  );

  // Trigger single repaint when theme switches in reduced-motion ("demand") mode
  React.useEffect(() => {
    invalidate();
  }, [theme, invalidate]);

  // Adaptive geometry & satellite budgets per device performance tier
  const activeSatelliteCount =
    profile.tier === "high" ? 3 : profile.tier === "medium" ? 2 : 0;
  const activeSatellites = React.useMemo(
    () => SATELLITE_BEACON_SPECS.slice(0, activeSatelliteCount),
    [activeSatelliteCount],
  );
  const ringRadialSegments =
    profile.tier === "low" ? 6 : profile.tier === "medium" ? 8 : 10;
  const ringTubularSegments =
    profile.tier === "high" ? 72 : profile.tier === "medium" ? 48 : 32;
  const particleCount = React.useMemo(
    () => resolveParticleCount(88, profile),
    [profile],
  );

  // Responsive base scale calibrated to viewport aspect ratio
  const viewportBaseScale = React.useMemo(() => {
    if (viewport.width < 4.5) {
      return Math.min(0.84, Math.max(0.62, viewport.width / 5.2));
    }
    return Math.min(1.06, Math.max(0.82, viewport.width / 6.8));
  }, [viewport.width]);

  // Refs for zero-allocation frame updates
  const rigRef = React.useRef<THREE.Group>(null);
  const outerParallaxRef = React.useRef<THREE.Group>(null);
  const coreGroupRef = React.useRef<THREE.Group>(null);
  const innerCoreMatRef = React.useRef<THREE.MeshStandardMaterial>(null);
  const filamentMatRef = React.useRef<THREE.LineBasicMaterial>(null);
  const ringPrimaryRef = React.useRef<THREE.Mesh>(null);
  const ringSecondaryRef = React.useRef<THREE.Mesh>(null);
  const ringTertiaryRef = React.useRef<THREE.Mesh>(null);
  const particlesRef = React.useRef<THREE.Points>(null);
  const disciplineGroupRefs = React.useRef<Array<THREE.Group | null>>([]);
  const satelliteMeshRefs = React.useRef<Array<THREE.Mesh | null>>([]);

  // Dynamic lighting refs (smoothly respond to scroll + theme without remounting)
  const keyLightRef = React.useRef<THREE.DirectionalLight>(null);
  const rimLightRef = React.useRef<THREE.PointLight>(null);
  const coreLightRef = React.useRef<THREE.PointLight>(null);

  // Pre-allocated math helpers (zero heap allocations inside useFrame)
  const breathClockRef = React.useRef(0);
  const dampedStateRef = React.useRef<HomeScrollSceneState>({
    ...scrollStateRef.current,
  });
  const scratchRef = React.useRef({
    orbit: new THREE.Vector3(),
    arc: new THREE.Vector3(),
    cluster: new THREE.Vector3(),
    workflow: new THREE.Vector3(),
    pos: new THREE.Vector3(),
    lookTarget: new THREE.Vector3(),
    colorA: new THREE.Color(),
    colorB: new THREE.Color(),
    colorOut: new THREE.Color(),
  });

  // Shared procedural geometries for the hub & 5 distinct abstract service emblems
  const geometries = React.useMemo(() => {
    const outerShell = new THREE.IcosahedronGeometry(0.82, 0);
    const outerEdges = new THREE.EdgesGeometry(outerShell);
    const innerCore = new THREE.OctahedronGeometry(0.4, 0);

    // 1. Creative/Design: precision ring + diamond prism
    const designRing = new THREE.TorusGeometry(0.17, 0.022, 8, 28);
    const designDiamond = new THREE.OctahedronGeometry(0.1, 0);

    // 2. Technical/Programming: faceted cube + precision wireframe cage
    const techCube = new THREE.BoxGeometry(0.18, 0.18, 0.18);
    const techCage = new THREE.EdgesGeometry(new THREE.BoxGeometry(0.27, 0.27, 0.27));

    // 3. Education: stacked geometric knowledge slabs
    const eduSlab = new THREE.BoxGeometry(0.24, 0.042, 0.16);

    // 4. Academic/Research: octahedral compass spire + equator ring
    const academicSpire = new THREE.OctahedronGeometry(0.145, 0);
    const academicHalo = new THREE.TorusGeometry(0.2, 0.014, 6, 24);

    // 5. Professional/Services: hexagonal keystone cylinder + collar ring
    const profKeystone = new THREE.CylinderGeometry(0.13, 0.13, 0.12, 6);
    const profRing = new THREE.TorusGeometry(0.19, 0.018, 6, 24);

    // Shared satellite beacon octahedron
    const satelliteNode = new THREE.OctahedronGeometry(1, 0);

    return {
      outerShell,
      outerEdges,
      innerCore,
      designRing,
      designDiamond,
      techCube,
      techCage,
      eduSlab,
      academicSpire,
      academicHalo,
      profKeystone,
      profRing,
      satelliteNode,
    };
  }, []);

  React.useEffect(() => {
    return () => {
      Object.values(geometries).forEach((geo) => geo.dispose());
    };
  }, [geometries]);

  // Shared materials reused across discipline emblems (updated in-place on theme changes!)
  const sharedMaterials = React.useMemo(() => {
    const accent = new THREE.MeshStandardMaterial({
      color: "#78B2BE",
      emissive: "#4B91A1",
      emissiveIntensity: 0.9,
      metalness: 0.42,
      roughness: 0.26,
      flatShading: true,
    });
    const emerald = new THREE.MeshStandardMaterial({
      color: "#34798A",
      emissive: "#17485A",
      emissiveIntensity: 0.45,
      metalness: 0.48,
      roughness: 0.3,
      flatShading: true,
    });
    const wireframe = new THREE.LineBasicMaterial({
      color: "#C5D4D9",
      transparent: true,
      opacity: 0.72,
    });
    return { accent, emerald, wireframe };
  }, []);

  // Synchronize material colors smoothly on Dark <-> Light theme toggles without recreating materials
  React.useEffect(() => {
    sharedMaterials.accent.color.set(palette.nodeAccent);
    sharedMaterials.accent.emissive.set(palette.nodeAccent);
    sharedMaterials.accent.emissiveIntensity = isDark ? 0.92 : 0.4;

    sharedMaterials.emerald.color.set(palette.nodeEmerald);
    sharedMaterials.emerald.emissive.set(palette.secondaryRing);
    sharedMaterials.emerald.emissiveIntensity = isDark ? 0.48 : 0.22;

    sharedMaterials.wireframe.color.set(palette.nodeWireframe);
    sharedMaterials.wireframe.opacity = isDark ? 0.72 : 0.62;
  }, [isDark, palette, sharedMaterials]);

  React.useEffect(() => {
    return () => {
      sharedMaterials.accent.dispose();
      sharedMaterials.emerald.dispose();
      sharedMaterials.wireframe.dispose();
    };
  }, [sharedMaterials]);

  // Soft radial sprite for restrained atmospheric depth points
  const particleTexture = React.useMemo(() => createSoftParticleTexture(), []);
  React.useEffect(() => {
    return () => {
      particleTexture?.dispose();
    };
  }, [particleTexture]);

  const particleGeometry = React.useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    const positions = new Float32Array(particleCount * 3);
    const colors = new Float32Array(particleCount * 3);
    const rand = mulberry32(4509);

    const cPrimary = new THREE.Color(palette.particlePrimary);
    const cSecondary = new THREE.Color(palette.particleSecondary);
    const cMuted = new THREE.Color(palette.particleMuted);

    for (let i = 0; i < particleCount; i += 1) {
      const radius = 2.45 + rand() * 3.8;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);

      positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta) * 1.25;
      positions[i * 3 + 1] = radius * Math.cos(phi) * 0.85;
      positions[i * 3 + 2] = radius * Math.sin(phi) * Math.sin(theta) - 0.85;

      const pick = rand();
      const chosen = pick < 0.46 ? cPrimary : pick < 0.74 ? cSecondary : cMuted;
      colors[i * 3] = chosen.r;
      colors[i * 3 + 1] = chosen.g;
      colors[i * 3 + 2] = chosen.b;
    }

    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return geometry;
  }, [
    particleCount,
    palette.particleMuted,
    palette.particlePrimary,
    palette.particleSecondary,
  ]);

  React.useEffect(() => {
    return () => {
      particleGeometry.dispose();
    };
  }, [particleGeometry]);

  // Dynamic connection filaments: Hub -> 5 Disciplines + 5 Peer Bridges + Satellites -> Hub & Nearest Discipline
  const totalFilamentSegments =
    DISCIPLINE_NODE_SPECS.length * 2 + activeSatellites.length * 2;

  const filamentGeometry = React.useMemo(() => {
    const positions = new Float32Array(totalFilamentSegments * 2 * 3);
    const geometry = new THREE.BufferGeometry();
    const attr = new THREE.BufferAttribute(positions, 3);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("position", attr);
    return geometry;
  }, [totalFilamentSegments]);

  React.useEffect(() => {
    return () => {
      filamentGeometry.dispose();
    };
  }, [filamentGeometry]);

  // Helper applying deterministic scene pose (reused for both initial static frame & useFrame)
  const applyScenePose = React.useCallback(
    (
      camera: THREE.Camera,
      s: HomeScrollSceneState,
      breathTime: number,
      pointerX: number,
      pointerY: number,
    ) => {
      const scratch = scratchRef.current;
      // Whisper-subtle desktop pointer parallax strongest in Hero, gently damped during scroll
      const pointerWeight = prefersReducedMotion
        ? 0
        : Math.max(0.15, 1 - s.progress * 1.15);
      const px = pointerX * pointerWeight;
      const py = pointerY * pointerWeight;

      // 1. Deterministic Camera Position & Look-At
      camera.position.set(
        s.camX + px * 0.24,
        s.camY + py * 0.14,
        s.camZ,
      );
      scratch.lookTarget.set(s.lookX, s.lookY, s.lookZ);
      camera.lookAt(scratch.lookTarget);

      // 2. Rig Framing, Scale & Sculptural Rotation
      if (rigRef.current) {
        const halfHorizontalSpan = viewport.width * 0.275;
        rigRef.current.position.set(
          s.rigXNorm * halfHorizontalSpan,
          s.rigY,
          s.rigZ,
        );
        const finalScale = viewportBaseScale * s.rigScale;
        rigRef.current.scale.setScalar(finalScale);
        rigRef.current.rotation.set(
          s.rigRotX - py * 0.11,
          s.rigRotY + px * 0.18,
          s.rigRotZ,
        );
      }

      // 3. Central Faceted Crystal Hub (deterministic scroll rotation + subtle breath)
      const gentleFloat = prefersReducedMotion
        ? 0
        : Math.sin(breathTime * 0.85) * 0.04;
      if (coreGroupRef.current) {
        coreGroupRef.current.rotation.set(
          0.1 + s.progress * 0.45 + (prefersReducedMotion ? 0 : Math.sin(breathTime * 0.4) * 0.05),
          s.scrollOrbitAngle * 0.9 + (prefersReducedMotion ? 0 : breathTime * 0.1),
          s.workflowAlign * 0.25,
        );
        coreGroupRef.current.position.y = gentleFloat;
        const coreScale = 1 - s.workflowAlign * 0.22 + s.networkCluster * 0.06;
        coreGroupRef.current.scale.setScalar(coreScale);
      }

      if (innerCoreMatRef.current) {
        const pulse = prefersReducedMotion
          ? 0
          : Math.sin(breathTime * 1.35) * 0.12;
        innerCoreMatRef.current.emissiveIntensity =
          palette.coreEmissiveIntensity * s.coreGlow + pulse;
      }

      // 3B. Secondary deep parallax plane (outer architectural Petrol-Silver ring)
      if (outerParallaxRef.current) {
        const px = pointerRef.current?.x ?? 0;
        const py = pointerRef.current?.y ?? 0;
        const depthY = -s.progress * 1.15 + py * 0.14;
        const depthX = -s.rigXNorm * 0.65 - px * 0.18;
        outerParallaxRef.current.position.set(depthX, depthY, -2.35);
        outerParallaxRef.current.rotation.set(
          0.32 + s.progress * 0.45,
          -s.scrollOrbitAngle * 0.22 + px * 0.08,
          s.scrollOrbitAngle * 0.12,
        );
        const outerScale = 1 + s.disciplineSpread * 0.12 - s.networkCluster * 0.08;
        outerParallaxRef.current.scale.setScalar(outerScale);
      }

      // 4. Three Intersecting Orbital Pathways ("المسارات")
      // Smoothly tilt from hero diagonals -> expanded showcase -> aligned horizontal workflow rail -> CTA halo
      if (ringPrimaryRef.current) {
        const xBase = THREE.MathUtils.lerp(Math.PI * 0.36, Math.PI * 0.48, s.workflowAlign);
        const yBase = THREE.MathUtils.lerp(-0.34 * rtlSign, 0, s.workflowAlign);
        const zBase =
          0.2 * rtlSign + s.scrollOrbitAngle * 0.55 - s.ringOpen * 0.28;
        ringPrimaryRef.current.rotation.set(xBase, yBase, zBase);
        const scaleP = 1 + s.disciplineSpread * 0.18 + s.workflowAlign * 0.24;
        ringPrimaryRef.current.scale.set(
          scaleP,
          scaleP * (1 - s.workflowAlign * 0.58),
          1,
        );
      }

      if (ringSecondaryRef.current) {
        const xBase = THREE.MathUtils.lerp(-Math.PI * 0.28, Math.PI * 0.46, s.workflowAlign);
        const yBase = THREE.MathUtils.lerp(0.48 * rtlSign, 0.06 * rtlSign, s.workflowAlign);
        const zBase = -0.36 * rtlSign - s.scrollOrbitAngle * 0.42;
        ringSecondaryRef.current.rotation.set(xBase, yBase, zBase);
        const scaleS = 1 + s.disciplineSpread * 0.12 - s.networkCluster * 0.08;
        ringSecondaryRef.current.scale.setScalar(scaleS);
      }

      if (ringTertiaryRef.current) {
        const xBase = THREE.MathUtils.lerp(Math.PI * 0.52, Math.PI * 0.5, s.workflowAlign);
        const yBase = THREE.MathUtils.lerp(0.12, 0, s.workflowAlign) + s.scrollOrbitAngle * 0.22;
        const zBase = THREE.MathUtils.lerp(0.54 * rtlSign, 0, s.workflowAlign);
        ringTertiaryRef.current.rotation.set(xBase, yBase, zBase);
        const scaleT = 1 + s.ringOpen * 0.16;
        ringTertiaryRef.current.scale.setScalar(scaleT);
      }

      // 5. Five Distinct Abstract Service Discipline Emblems + Live Filaments
      const positionAttr = filamentGeometry.getAttribute(
        "position",
      ) as THREE.BufferAttribute;
      const posArray = positionAttr.array as Float32Array;
      const disciplineCount = DISCIPLINE_NODE_SPECS.length;

      for (let i = 0; i < disciplineCount; i += 1) {
        const spec = DISCIPLINE_NODE_SPECS[i];
        if (!spec) continue;

        computeDisciplinePosition(
          spec,
          i,
          s,
          rtlSign,
          scratch.orbit,
          scratch.arc,
          scratch.cluster,
          scratch.workflow,
          scratch.pos,
        );

        const group = disciplineGroupRefs.current[i];
        if (group) {
          group.position.copy(scratch.pos);
          // Subtle harmonic bob (strictly zero under reduced motion)
          if (!prefersReducedMotion) {
            group.position.y += Math.sin(breathTime * 1.1 + i * 1.3) * 0.035;
          }
          group.rotation.set(
            0.25 + s.scrollOrbitAngle * 0.4 + i * 0.35,
            s.scrollOrbitAngle * 0.75 + i * 0.6,
            0,
          );
          const emblemScale =
            1 + s.disciplineSpread * 0.16 + s.workflowAlign * 0.08;
          group.scale.setScalar(emblemScale);
        }

        // Hub -> Discipline filament
        const hubOffset = i * 6;
        posArray[hubOffset] = 0;
        posArray[hubOffset + 1] = gentleFloat;
        posArray[hubOffset + 2] = 0;
        posArray[hubOffset + 3] = scratch.pos.x;
        posArray[hubOffset + 4] = scratch.pos.y;
        posArray[hubOffset + 5] = scratch.pos.z;
      }

      // Peer-to-peer constellation bridges (sequential pathway in Workflow, closed ring elsewhere)
      for (let i = 0; i < disciplineCount; i += 1) {
        const nextIdx =
          s.workflowAlign > 0.65 && i === disciplineCount - 1
            ? i
            : (i + 1) % disciplineCount;
        const srcOffset = i * 6 + 3;
        const dstOffset = nextIdx * 6 + 3;
        const bridgeOffset = (disciplineCount + i) * 6;

        posArray[bridgeOffset] = posArray[srcOffset] ?? 0;
        posArray[bridgeOffset + 1] = posArray[srcOffset + 1] ?? 0;
        posArray[bridgeOffset + 2] = posArray[srcOffset + 2] ?? 0;
        posArray[bridgeOffset + 3] = posArray[dstOffset] ?? 0;
        posArray[bridgeOffset + 4] = posArray[dstOffset + 1] ?? 0;
        posArray[bridgeOffset + 5] = posArray[dstOffset + 2] ?? 0;
      }

      // Satellite customer/specialist beacon nodes
      for (let j = 0; j < activeSatellites.length; j += 1) {
        const sat = activeSatellites[j];
        if (!sat) continue;
        const satAngle = sat.baseAngle - s.scrollOrbitAngle * 0.72;
        const satRadiusScale =
          1 + s.disciplineSpread * 0.14 - s.networkCluster * 0.24;
        computeTiltedOrbitPoint(
          sat.radiusX * satRadiusScale,
          sat.radiusZ * satRadiusScale,
          sat.inclinationX * (1 - s.workflowAlign * 0.7),
          sat.inclinationZ * (1 - s.workflowAlign * 0.7),
          satAngle,
          scratch.pos,
        );

        const satMesh = satelliteMeshRefs.current[j];
        if (satMesh) {
          satMesh.position.copy(scratch.pos);
          satMesh.rotation.set(
            s.scrollOrbitAngle * 0.6 + j,
            s.scrollOrbitAngle * 0.8,
            0,
          );
        }

        const baseSegIdx = disciplineCount * 2 + j * 2;
        const hubSegOffset = baseSegIdx * 6;
        posArray[hubSegOffset] = 0;
        posArray[hubSegOffset + 1] = gentleFloat;
        posArray[hubSegOffset + 2] = 0;
        posArray[hubSegOffset + 3] = scratch.pos.x;
        posArray[hubSegOffset + 4] = scratch.pos.y;
        posArray[hubSegOffset + 5] = scratch.pos.z;

        const linkedDisciplineOffset = ((j * 2) % disciplineCount) * 6 + 3;
        const peerSegOffset = (baseSegIdx + 1) * 6;
        posArray[peerSegOffset] = scratch.pos.x;
        posArray[peerSegOffset + 1] = scratch.pos.y;
        posArray[peerSegOffset + 2] = scratch.pos.z;
        posArray[peerSegOffset + 3] = posArray[linkedDisciplineOffset] ?? 0;
        posArray[peerSegOffset + 4] = posArray[linkedDisciplineOffset + 1] ?? 0;
        posArray[peerSegOffset + 5] = posArray[linkedDisciplineOffset + 2] ?? 0;
      }

      positionAttr.needsUpdate = true;

      if (filamentMatRef.current) {
        filamentMatRef.current.opacity = Math.min(
          0.72,
          palette.filamentOpacity * s.filamentStrength,
        );
      }

      // 6. Scroll-Linked Atmospheric Depth Points (deterministic depth rotation)
      if (particlesRef.current) {
        particlesRef.current.rotation.set(
          s.progress * 0.32,
          s.scrollOrbitAngle * 0.18 + (prefersReducedMotion ? 0 : breathTime * 0.014),
          0,
        );
      }

      // 7. Scroll-Synchronized Emerald & Turquoise Lighting Rig
      if (keyLightRef.current) {
        keyLightRef.current.intensity = palette.keyIntensity * s.lightIntensity;
        keyLightRef.current.position.set(
          4.2 - s.progress * 5.2 * rtlSign,
          5.6 - s.networkCluster * 2.2 + s.workflowAlign * 1.4,
          5.2,
        );
      }

      if (rimLightRef.current) {
        scratch.colorA.set(palette.rimEmerald);
        scratch.colorB.set(palette.rimTurquoise);
        scratch.colorOut.lerpColors(
          scratch.colorA,
          scratch.colorB,
          Math.max(0, Math.min(1, s.lightTint)),
        );
        rimLightRef.current.color.copy(scratch.colorOut);
        rimLightRef.current.intensity =
          palette.rimIntensity * s.lightIntensity * (0.9 + s.networkCluster * 0.35);
        rimLightRef.current.position.set(
          (-4.6 + s.progress * 7.4) * rtlSign,
          2.2 - s.progress * 1.4,
          -3.4 + s.workflowAlign * 2.2,
        );
      }

      if (coreLightRef.current) {
        coreLightRef.current.intensity =
          palette.coreLightIntensity * s.coreGlow * s.lightIntensity;
      }
    },
    [
      activeSatellites,
      filamentGeometry,
      palette,
      pointerRef,
      prefersReducedMotion,
      rtlSign,
      viewport.width,
      viewportBaseScale,
    ],
  );

  // Immediately position the resting pose on mount / viewport resize (essential for reduced-motion "demand" mode!)
  const camera = useThree((state) => state.camera);
  React.useLayoutEffect(() => {
    const initial = scrollStateRef.current;
    dampedStateRef.current = { ...initial };
    applyScenePose(camera, dampedStateRef.current, 0, 0, 0);
    invalidate();
  }, [applyScenePose, camera, invalidate, scrollStateRef]);

  // Smooth deterministic damping toward GSAP ScrollTrigger's exact scroll state
  useFrame((state, rawDelta) => {
    const target = scrollStateRef.current;
    if (!target) return;

    if (prefersReducedMotion) {
      applyScenePose(state.camera, target, 0, 0, 0);
      return;
    }

    const delta = Math.min(rawDelta, 0.05);
    breathClockRef.current += delta;

    const d = dampedStateRef.current;
    const lambda = 7.5;

    d.progress = THREE.MathUtils.damp(d.progress, target.progress, lambda, delta);
    d.camX = THREE.MathUtils.damp(d.camX, target.camX, lambda, delta);
    d.camY = THREE.MathUtils.damp(d.camY, target.camY, lambda, delta);
    d.camZ = THREE.MathUtils.damp(d.camZ, target.camZ, lambda, delta);
    d.lookX = THREE.MathUtils.damp(d.lookX, target.lookX, lambda, delta);
    d.lookY = THREE.MathUtils.damp(d.lookY, target.lookY, lambda, delta);
    d.lookZ = THREE.MathUtils.damp(d.lookZ, target.lookZ, lambda, delta);
    d.rigXNorm = THREE.MathUtils.damp(d.rigXNorm, target.rigXNorm, lambda, delta);
    d.rigY = THREE.MathUtils.damp(d.rigY, target.rigY, lambda, delta);
    d.rigZ = THREE.MathUtils.damp(d.rigZ, target.rigZ, lambda, delta);
    d.rigScale = THREE.MathUtils.damp(d.rigScale, target.rigScale, lambda, delta);
    d.rigRotX = THREE.MathUtils.damp(d.rigRotX, target.rigRotX, lambda, delta);
    d.rigRotY = THREE.MathUtils.damp(d.rigRotY, target.rigRotY, lambda, delta);
    d.rigRotZ = THREE.MathUtils.damp(d.rigRotZ, target.rigRotZ, lambda, delta);
    d.scrollOrbitAngle = THREE.MathUtils.damp(
      d.scrollOrbitAngle,
      target.scrollOrbitAngle,
      lambda,
      delta,
    );
    d.disciplineSpread = THREE.MathUtils.damp(
      d.disciplineSpread,
      target.disciplineSpread,
      lambda,
      delta,
    );
    d.networkCluster = THREE.MathUtils.damp(
      d.networkCluster,
      target.networkCluster,
      lambda,
      delta,
    );
    d.workflowAlign = THREE.MathUtils.damp(
      d.workflowAlign,
      target.workflowAlign,
      lambda,
      delta,
    );
    d.ringOpen = THREE.MathUtils.damp(d.ringOpen, target.ringOpen, lambda, delta);
    d.coreGlow = THREE.MathUtils.damp(d.coreGlow, target.coreGlow, lambda, delta);
    d.filamentStrength = THREE.MathUtils.damp(
      d.filamentStrength,
      target.filamentStrength,
      lambda,
      delta,
    );
    d.lightIntensity = THREE.MathUtils.damp(
      d.lightIntensity,
      target.lightIntensity,
      lambda,
      delta,
    );
    d.lightTint = THREE.MathUtils.damp(d.lightTint, target.lightTint, lambda, delta);

    applyScenePose(
      state.camera,
      d,
      breathClockRef.current,
      pointerRef.current?.x ?? 0,
      pointerRef.current?.y ?? 0,
    );
  });

  return (
    <>
      {/* Scroll-Synchronized & Theme-Aware Lighting Rig (updates live without remounting Canvas) */}
      <ambientLight
        color={palette.ambientColor}
        intensity={palette.ambientIntensity}
      />
      <hemisphereLight
        args={[palette.hemiSky, palette.hemiGround, palette.hemiIntensity]}
      />
      <directionalLight
        ref={keyLightRef}
        position={[4.2, 5.6, 5.2]}
        color={palette.keyColor}
        intensity={palette.keyIntensity}
      />
      <pointLight
        ref={rimLightRef}
        position={[-4.6 * rtlSign, 2.2, -3.4]}
        color={palette.rimTurquoise}
        intensity={palette.rimIntensity}
        decay={2}
      />

      <group ref={rigRef}>
        {/* Selective luminous turquoise hub light */}
        <pointLight
          ref={coreLightRef}
          position={[0, 0, 0]}
          color={palette.coreLightColor}
          intensity={palette.coreLightIntensity}
          distance={6}
          decay={2}
        />

        {/* Central Sculpted Masarak Marketplace Hub */}
        <group ref={coreGroupRef}>
          <mesh geometry={geometries.innerCore} renderOrder={1}>
            <meshStandardMaterial
              ref={innerCoreMatRef}
              color={palette.coreColor}
              emissive={palette.coreEmissive}
              emissiveIntensity={palette.coreEmissiveIntensity}
              roughness={0.18}
              metalness={0.16}
            />
          </mesh>

          <mesh geometry={geometries.outerShell} renderOrder={2}>
            <meshStandardMaterial
              color={palette.shellColor}
              emissive={palette.shellEmissive}
              emissiveIntensity={palette.shellEmissiveIntensity}
              metalness={isDark ? 0.56 : 0.38}
              roughness={isDark ? 0.22 : 0.32}
              transparent
              opacity={isDark ? 0.76 : 0.82}
              flatShading
            />
          </mesh>

          <lineSegments geometry={geometries.outerEdges} renderOrder={3}>
            <lineBasicMaterial
              color={palette.edgeColor}
              transparent
              opacity={palette.edgeOpacity}
            />
          </lineSegments>
        </group>

        {/* Three Intersecting Emerald Orbital Pathways ("المسارات") */}
        <mesh ref={ringPrimaryRef}>
          <torusGeometry
            args={[1.82, 0.015, ringRadialSegments, ringTubularSegments]}
          />
          <meshStandardMaterial
            color={palette.primaryRing}
            emissive={palette.primaryRing}
            emissiveIntensity={isDark ? 0.75 : 0.32}
            metalness={0.42}
            roughness={0.25}
            transparent
            opacity={0.78}
          />
        </mesh>

        <mesh ref={ringSecondaryRef}>
          <torusGeometry
            args={[1.52, 0.011, ringRadialSegments, ringTubularSegments]}
          />
          <meshStandardMaterial
            color={palette.secondaryRing}
            emissive={palette.secondaryRing}
            emissiveIntensity={isDark ? 0.45 : 0.18}
            metalness={0.6}
            roughness={0.32}
            transparent
            opacity={0.7}
          />
        </mesh>

        <mesh ref={ringTertiaryRef}>
          <torusGeometry
            args={[2.18, 0.0085, ringRadialSegments, ringTubularSegments]}
          />
          <meshStandardMaterial
            color={palette.tertiaryRing}
            emissive={palette.secondaryRing}
            emissiveIntensity={isDark ? 0.28 : 0.12}
            metalness={0.5}
            roughness={0.4}
            transparent
            opacity={0.5}
          />
        </mesh>

        {/* Dynamic Hub-to-Discipline & Specialist Network Connection Filaments */}
        <lineSegments geometry={filamentGeometry}>
          <lineBasicMaterial
            ref={filamentMatRef}
            color={palette.filamentColor}
            transparent
            opacity={palette.filamentOpacity}
            depthWrite={false}
          />
        </lineSegments>

        {/* Five Abstract Service Discipline Emblems (Creative, Technical, Educational, Academic, Professional) */}
        {DISCIPLINE_NODE_SPECS.map((spec, index) => (
          <group
            key={spec.id}
            ref={(el) => {
              disciplineGroupRefs.current[index] = el;
            }}
          >
            {spec.id === "creative" ? (
              <>
                <mesh
                  geometry={geometries.designRing}
                  material={sharedMaterials.accent}
                  rotation={[0.5, 0.4, 0]}
                />
                <mesh
                  geometry={geometries.designDiamond}
                  material={sharedMaterials.emerald}
                />
              </>
            ) : spec.id === "technical" ? (
              <>
                <mesh
                  geometry={geometries.techCube}
                  material={sharedMaterials.emerald}
                />
                <lineSegments
                  geometry={geometries.techCage}
                  material={sharedMaterials.wireframe}
                />
              </>
            ) : spec.id === "educational" ? (
              <>
                <mesh
                  geometry={geometries.eduSlab}
                  material={sharedMaterials.accent}
                  position={[0, 0.075, 0]}
                />
                <mesh
                  geometry={geometries.eduSlab}
                  material={sharedMaterials.emerald}
                  position={[0, 0, 0]}
                  scale={[0.88, 1, 0.92]}
                />
                <mesh
                  geometry={geometries.eduSlab}
                  material={sharedMaterials.accent}
                  position={[0, -0.075, 0]}
                  scale={[0.76, 1, 0.84]}
                />
              </>
            ) : spec.id === "academic" ? (
              <>
                <mesh
                  geometry={geometries.academicSpire}
                  material={sharedMaterials.emerald}
                  scale={[0.82, 1.38, 0.82]}
                />
                <mesh
                  geometry={geometries.academicHalo}
                  material={sharedMaterials.accent}
                  rotation={[Math.PI * 0.46, 0.2, 0]}
                />
              </>
            ) : (
              <>
                <mesh
                  geometry={geometries.profKeystone}
                  material={sharedMaterials.accent}
                  rotation={[Math.PI * 0.5, 0, 0]}
                />
                <mesh
                  geometry={geometries.profRing}
                  material={sharedMaterials.emerald}
                  rotation={[0.42, -0.35, 0]}
                />
              </>
            )}
          </group>
        ))}

        {/* Secondary Customer / Specialist Connection Beacons (Desktop & Tablet Tiers) */}
        {activeSatellites.map((sat, index) => (
          <mesh
            key={`satellite-beacon-${index}`}
            ref={(el) => {
              satelliteMeshRefs.current[index] = el;
            }}
            geometry={geometries.satelliteNode}
            material={
              index % 2 === 0 ? sharedMaterials.accent : sharedMaterials.emerald
            }
            scale={sat.size}
          />
        ))}

        {/* Restrained Atmospheric Petrol-Silver Depth Points */}
        <points ref={particlesRef} geometry={particleGeometry}>
          <pointsMaterial
            size={isDark ? 0.08 : 0.07}
            map={particleTexture ?? undefined}
            vertexColors
            transparent
            opacity={palette.particleOpacity}
            sizeAttenuation
            depthWrite={false}
            alphaTest={0.02}
            blending={isDark ? THREE.AdditiveBlending : THREE.NormalBlending}
          />
        </points>
      </group>

      {/* Secondary Deep Parallax Plane: Architectural Outer Network Ring (Desktop & Tablet Tiers) */}
      {profile.tier !== "low" ? (
        <group ref={outerParallaxRef} position={[0, 0, -2.35]}>
          <mesh rotation={[Math.PI * 0.42, 0.2, 0]}>
            <torusGeometry args={[3.45, 0.011, 6, ringTubularSegments]} />
            <meshBasicMaterial
              color={palette.edgeColor}
              transparent
              opacity={isDark ? 0.22 : 0.28}
            />
          </mesh>
          <mesh rotation={[-Math.PI * 0.28, -0.35, 0.22]}>
            <torusGeometry args={[2.95, 0.008, 6, ringTubularSegments]} />
            <meshBasicMaterial
              color={palette.primaryRing}
              transparent
              opacity={isDark ? 0.16 : 0.2}
            />
          </mesh>
          {[0, 1, 2, 3, 4, 5].map((idx) => {
            const angle = (idx / 6) * Math.PI * 2;
            const x = Math.cos(angle) * 3.45;
            const y = Math.sin(angle) * 1.45;
            const z = Math.sin(angle) * 2.15;
            return (
              <mesh
                key={`outer-node-${idx}`}
                position={[x, y, z]}
                geometry={geometries.satelliteNode}
                material={
                  idx % 2 === 0
                    ? sharedMaterials.accent
                    : sharedMaterials.emerald
                }
                scale={0.055}
              />
            );
          })}
        </group>
      ) : null}
    </>
  );
}
