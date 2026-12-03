import { amountUnitEnum } from "./db/schema.js";

export type AmountUnit = (typeof amountUnitEnum.enumValues)[number];

// Units convert only within their kind. Mass converts to mass and volume to volume. Count converts
// only to count, because one item has no fixed weight or volume, so any other conversion would be a guess.
type Kind = "mass" | "volume" | "count";

const KIND: Record<AmountUnit, Kind> = {
  count: "count",
  g: "mass",
  kg: "mass",
  oz: "mass",
  lb: "mass",
  ml: "volume",
  l: "volume",
  tsp: "volume",
  tbsp: "volume",
  cup: "volume",
};

// How big one of each unit is, in grams for mass and millilitres for volume. Imperial and US
// customary units use their exact definitions: 1 lb = 453.59237 g, 1 oz = 1/16 lb, 1 US cup =
// 236.5882365 ml, 1 US tbsp = 1/16 cup, 1 US tsp = 1/3 tbsp.
const BASE_SIZE: Record<AmountUnit, number> = {
  count: 1,
  g: 1,
  kg: 1000,
  oz: 453.59237 / 16,
  lb: 453.59237,
  ml: 1,
  l: 1000,
  tsp: 14.78676478125 / 3,
  tbsp: 14.78676478125,
  cup: 236.5882365,
};

export function canConvert(from: AmountUnit, to: AmountUnit): boolean {
  return KIND[from] === KIND[to];
}

// Every unit an amount stored in `unit` can be consumed in, including itself.
export function convertibleUnits(unit: AmountUnit): AmountUnit[] {
  return amountUnitEnum.enumValues.filter((candidate) => canConvert(unit, candidate));
}

export function toBase(amount: number, unit: AmountUnit): number {
  return amount * BASE_SIZE[unit];
}

export function fromBase(base: number, unit: AmountUnit): number {
  return base / BASE_SIZE[unit];
}

// Converts between two units of the same kind. Throws for mixed kinds; callers check canConvert first.
export function convertAmount(amount: number, from: AmountUnit, to: AmountUnit): number {
  if (!canConvert(from, to)) {
    throw new Error(`Cannot convert ${from} to ${to}`);
  }
  return fromBase(toBase(amount, from), to);
}
