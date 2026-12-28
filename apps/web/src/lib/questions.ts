/** A question or an answer as the item page gets it: never the author's account ID or email. */
export interface CommentView {
	readonly id: string;
	/** Null once removed (a removed question that still has answers). */
	readonly body: string | null;
	readonly author: { readonly handle: string | null; readonly displayName: string } | null;
	readonly fromSeller: boolean;
	readonly mine: boolean;
	readonly canRemove: boolean;
	/** It looks like a payment request outside the invoice (MSG-payment-warning). */
	readonly paymentWarning: boolean;
	readonly createdAt: number;
}

export interface QuestionThread {
	readonly question: CommentView;
	readonly answers: readonly CommentView[];
}

/** What the item page's Q&A forms answer with; `target` is the question or comment it was about. */
export interface QuestionsResult {
	readonly target?: string;
	readonly questionError?: string;
	readonly body?: string;
	readonly posted?: boolean;
	readonly removed?: boolean;
	readonly reported?: boolean;
	readonly reportError?: string;
}
