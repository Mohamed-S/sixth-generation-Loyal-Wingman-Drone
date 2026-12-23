import type { DifficultyId, DifficultyPreset, LevelConfig, ShipClassConfig, ShipClassId } from "../types";
import aircraft from "./aircraft.json";
import campaign from "./levels.json";
import ships from "./ships.json";
import weapons from "./weapons.json";

export const AIRCRAFT = aircraft;
export const WEAPONS = weapons;
export const SHIPS = ships as unknown as Record<ShipClassId, ShipClassConfig>;
export const CAMPAIGN = campaign.levels as unknown as LevelConfig[];
export const DIFFICULTY = campaign.difficulty as Record<DifficultyId, DifficultyPreset>;
