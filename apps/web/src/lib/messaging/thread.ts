/** A message as the thread page shows it (server: #lib/server/messaging.ts `MessageView`). */
export interface ThreadMessage {
	readonly id: string;
	readonly mine: boolean;
	readonly senderName: string;
	readonly body: string;
	readonly paymentWarning: boolean;
	readonly createdAt: number;
	readonly attachments: ReadonlyArray<{
		readonly id: string;
		readonly url: string;
		readonly width: number | null;
		readonly height: number | null;
	}>;
}

/** The outcome of reporting one message (MSG-report), shown in that message's modal. */
export interface MessageReportResult {
	readonly messageId: string;
	readonly reported?: boolean;
	readonly reportError?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

const nullableNumber = (value: unknown): number | null => (typeof value === "number" ? value : null);

/** Checks a message from the poll endpoint; null if it isn't one. */
export function parseThreadMessage(raw: unknown): ThreadMessage | null {
	if (!isRecord(raw)) return null;
	const { id, mine, senderName, body, paymentWarning, createdAt, attachments } = raw;
	if (
		typeof id !== "string" ||
		typeof mine !== "boolean" ||
		typeof senderName !== "string" ||
		typeof body !== "string" ||
		typeof paymentWarning !== "boolean" ||
		typeof createdAt !== "number" ||
		!Array.isArray(attachments)
	)
		return null;
	return {
		id,
		mine,
		senderName,
		body,
		paymentWarning,
		createdAt,
		attachments: attachments.filter(isRecord).flatMap((a) =>
			typeof a["id"] === "string" && typeof a["url"] === "string"
				? [
						{
							id: a["id"],
							url: a["url"],
							width: nullableNumber(a["width"]),
							height: nullableNumber(a["height"]),
						},
					]
				: [],
		),
	};
}

/** The buyer's side of messaging about one sale, as the sale page's modal shows it. */
export interface SaleConversation {
	/** The seller blocked the buyer (MSG-block). */
	readonly blocked: boolean;
	/** Null until the first message. */
	readonly conversation: { readonly id: string; readonly messages: readonly ThreadMessage[] } | null;
}

/** Checks the answer of `GET /api/sales/[saleId]/conversation`; null if it isn't one. */
export function parseSaleConversation(raw: unknown): SaleConversation | null {
	if (!isRecord(raw) || typeof raw["blocked"] !== "boolean") return null;
	const { blocked, conversation } = raw;
	if (conversation === null) return { blocked, conversation };
	if (!isRecord(conversation)) return null;
	const { id, messages } = conversation;
	if (typeof id !== "string" || !Array.isArray(messages)) return null;
	return {
		blocked,
		conversation: { id, messages: messages.map(parseThreadMessage).filter((m) => m !== null) },
	};
}
