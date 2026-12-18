export interface IsoOrigin {
  readonly x: number;
  readonly y: number;
}

export interface IsoPoint {
  readonly x: number;
  readonly y: number;
}

export type IsoCoord = readonly [u: number, v: number, z: number];

export interface IsoBoxSpec {
  readonly du: number;
  readonly dv: number;
  readonly thickness?: number;
  readonly u: number;
  readonly v: number;
  readonly z: number;
}

export interface IsoSlabPaths {
  readonly corners: {
    readonly bottom: IsoPoint;
    readonly left: IsoPoint;
    readonly right: IsoPoint;
    readonly top: IsoPoint;
  };
  readonly leftWall: string;
  readonly rightWall: string;
  readonly topFace: string;
}

export interface IsoDiscSpec {
  readonly radius: number;
  readonly thickness?: number;
  readonly u: number;
  readonly v: number;
  readonly z: number;
}

export interface IsoDiscGeometry {
  readonly cx: number;
  readonly cy: number;
  readonly rx: number;
  readonly ry: number;
  readonly sidePath: string;
}

const COS_30 = Math.sqrt(3) / 2;
const SIN_30 = 0.5;
const TAN_30 = 1 / Math.sqrt(3);

export const DEFAULT_SLAB_THICKNESS = 5.3;

const round1 = (value: number): number => Math.round(value * 10) / 10;

const fmt = (value: number): string => String(round1(value));

export const isoPoint = (
  origin: IsoOrigin,
  u: number,
  v: number,
  z = 0
): IsoPoint => ({
  x: round1(origin.x + (u - v) * COS_30),
  y: round1(origin.y + (u + v) * SIN_30 - z),
});

export const isoSlab = (origin: IsoOrigin, spec: IsoBoxSpec): IsoSlabPaths => {
  const thickness = spec.thickness ?? DEFAULT_SLAB_THICKNESS;

  const top = isoPoint(origin, spec.u, spec.v, spec.z);
  const right = isoPoint(origin, spec.u + spec.du, spec.v, spec.z);
  const bottom = isoPoint(origin, spec.u + spec.du, spec.v + spec.dv, spec.z);
  const left = isoPoint(origin, spec.u, spec.v + spec.dv, spec.z);

  const rightBotY = round1(right.y + thickness);
  const bottomBotY = round1(bottom.y + thickness);
  const leftBotY = round1(left.y + thickness);

  const rightWall = `M${fmt(right.x)} ${fmt(rightBotY)}L${fmt(bottom.x)} ${fmt(bottomBotY)}V${fmt(bottom.y)}L${fmt(right.x)} ${fmt(right.y)}V${fmt(rightBotY)}Z`;

  const leftWall = `M${fmt(left.x)} ${fmt(leftBotY)}L${fmt(bottom.x)} ${fmt(bottomBotY)}V${fmt(bottom.y)}L${fmt(left.x)} ${fmt(left.y)}V${fmt(leftBotY)}Z`;

  const topFace = `M${fmt(top.x)} ${fmt(top.y)}L${fmt(right.x)} ${fmt(right.y)}L${fmt(bottom.x)} ${fmt(bottom.y)}L${fmt(left.x)} ${fmt(left.y)}Z`;

  return {
    corners: { bottom, left, right, top },
    leftWall,
    rightWall,
    topFace,
  };
};

export const isoRect = (
  origin: IsoOrigin,
  spec: Omit<IsoBoxSpec, "thickness">
): string => {
  const top = isoPoint(origin, spec.u, spec.v, spec.z);
  const right = isoPoint(origin, spec.u + spec.du, spec.v, spec.z);
  const bottom = isoPoint(origin, spec.u + spec.du, spec.v + spec.dv, spec.z);
  const left = isoPoint(origin, spec.u, spec.v + spec.dv, spec.z);

  return `M${fmt(top.x)} ${fmt(top.y)}L${fmt(right.x)} ${fmt(right.y)}L${fmt(bottom.x)} ${fmt(bottom.y)}L${fmt(left.x)} ${fmt(left.y)}Z`;
};

export const isoLine = (
  origin: IsoOrigin,
  from: IsoCoord,
  to: IsoCoord
): string => {
  const a = isoPoint(origin, from[0], from[1], from[2]);
  const b = isoPoint(origin, to[0], to[1], to[2]);

  return `M${fmt(a.x)} ${fmt(a.y)}L${fmt(b.x)} ${fmt(b.y)}`;
};

export const isoPolyline = (
  origin: IsoOrigin,
  coords: readonly IsoCoord[],
  close = false
): string => {
  if (coords.length === 0) {
    return "";
  }

  const segments: string[] = [];

  for (const [index, coord] of coords.entries()) {
    const pt = isoPoint(origin, coord[0], coord[1], coord[2]);
    const cmd = index === 0 ? "M" : "L";

    segments.push(`${cmd}${fmt(pt.x)} ${fmt(pt.y)}`);
  }

  return close ? `${segments.join("")}Z` : segments.join("");
};

export const isoDisc = (
  origin: IsoOrigin,
  spec: IsoDiscSpec
): IsoDiscGeometry => {
  const center = isoPoint(origin, spec.u, spec.v, spec.z);
  const rx = round1(spec.radius);
  const ry = round1(spec.radius * TAN_30);
  const thickness = spec.thickness ?? 3.6;

  const leftX = round1(center.x - rx);
  const rightX = round1(center.x + rx);
  const botY = round1(center.y + thickness);

  const sidePath = `M${fmt(leftX)} ${fmt(center.y)}V${fmt(botY)}A${fmt(rx)} ${fmt(ry)} 0 0 0 ${fmt(rightX)} ${fmt(botY)}V${fmt(center.y)}Z`;

  return {
    cx: center.x,
    cy: center.y,
    rx,
    ry,
    sidePath,
  };
};
