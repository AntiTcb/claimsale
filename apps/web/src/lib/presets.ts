/** A saved shipping and payment preset (PRESET-seller) as the pages show it. */
export interface PresetSummary {
	readonly id: string;
	readonly name: string;
	readonly isDefault: boolean;
	/** The shipping options' names. */
	readonly shipping: readonly string[];
	/** The accepted payment methods' names. */
	readonly payment: readonly string[];
}
