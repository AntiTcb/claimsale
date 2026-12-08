import type { Cents, Condition } from "@claimsale/core";

/**
 * The cards in staging's seed sales (TECH_STACK S45). Picked at random on 2026-12-08 from
 * the owner's Yu-Gi-Oh! card server (https://ygo.alexgravely.dev/mcp, catalogue
 * `ocg-1.1.632.tcg-1.1.631`), with conditions and prices spread across the scale so the
 * sale pages show every quality. Photos are the card's artwork from the same server,
 * fetched when a sale is seeded.
 */

export interface SeedCard {
	/** The card server's key, e.g. `yugioh:4103`. */
	readonly key: string;
	readonly name: string;
	/** The card's type line, used in the item description. */
	readonly typeLine: string;
	readonly condition: Condition;
	readonly priceCents: Cents;
	readonly quantity: number;
}

const card = (
	key: string,
	name: string,
	typeLine: string,
	condition: Condition,
	priceCents: number,
	quantity = 1,
): SeedCard => ({ key, name, typeLine, condition, priceCents, quantity });

/** The artwork URL for a card key (`yugioh:<cid>`). */
export const artUrl = (key: string): string => {
	const [game, cid] = key.split(":");
	return `https://ygo.alexgravely.dev/art/${game}/${cid}/1.png`;
};

export const LIVE_CARDS: readonly SeedCard[] = [
	card("yugioh:5501", "Dragon Master Knight", "Dragon / Fusion / Effect", "NM", 4500),
	card("yugioh:4728", "Magician of Black Chaos", "Spellcaster / Ritual", "LP", 1800),
	card("yugioh:5400", "Bottomless Trap Hole", "Trap / Normal", "NM", 350, 3),
	card("yugioh:4103", "Dragon Zombie", "Zombie / Normal", "HP", 25),
	card("yugioh:12416", "Magician of Dark Illusion", "Spellcaster / Effect", "MP", 275, 2),
	card("yugioh:4751", "Panther Warrior", "Beast-Warrior / Effect", "DMG", 50),
	card("yugioh:9049", "Dragon Ravine", "Spell / Field", "LP", 125, 2),
	card("yugioh:4744", "Alpha The Magnet Warrior", "Rock / Normal", "MP", 900),
];

export const SCHEDULED_CARDS: readonly SeedCard[] = [
	card("yugioh:8870", "Dragonecro Nethersoul Dragon", "Dragon / Fusion / Effect", "NM", 650),
	card("yugioh:14213", "Magician of Chaos", "Spellcaster / Ritual / Effect", "LP", 400),
	card("yugioh:4836", "Trap Hole", "Trap / Normal", "HP", 75, 4),
	card("yugioh:6457", "Warrior Lady of the Wasteland", "Warrior / Effect", "MP", 150),
	card("yugioh:10680", "Traptrix Trap Hole Nightmare", "Trap / Normal", "NM", 225, 2),
	card("yugioh:4300", "Dragoness the Wicked Knight", "Warrior / Fusion", "DMG", 40),
];

export const UNLISTED_CARDS: readonly SeedCard[] = [
	card("yugioh:4434", "Magician of Faith", "Spellcaster / Flip / Effect", "LP", 300, 2),
	card("yugioh:5869", "Magician's Valkyria", "Spellcaster / Effect", "NM", 120),
	card("yugioh:6446", "D.D. Trap Hole", "Trap / Normal", "MP", 60, 3),
	card("yugioh:4262", "D.D. Warrior", "Warrior / Effect", "HP", 90),
	card("yugioh:4659", "Warrior Elimination", "Spell / Normal", "DMG", 15),
	card("yugioh:5347", "Dragon's Rage", "Trap / Continuous", "NM", 200),
];
