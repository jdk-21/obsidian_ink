import { TLEditorSnapshot } from "@tldraw/tldraw";
import { Notice } from "obsidian";
import { OcrProvider, OcrProviderType } from "./ocr-types";
import { extractStrokes } from "./stroke-extractor";

const MYSCRIPT_API_URL = "https://cloud.myscript.com/api/v4.0/iink/recognize";

export class MyScriptProvider implements OcrProvider {
	readonly id: OcrProviderType = "myscript";
	readonly name = "MyScript";

	constructor(
		private readonly applicationKey: string,
		private readonly hmacKey: string,
	) {}

	isConfigured(): boolean {
		return (
			this.applicationKey.trim().length > 0 &&
			this.hmacKey.trim().length > 0
		);
	}

	async recognizeStrokes(snapshot: TLEditorSnapshot): Promise<string | null> {
		const strokes = extractStrokes(snapshot);
		if (strokes.length === 0) return null;

		// Build the MyScript recognize request body
		const requestBody = JSON.stringify({
			configuration: {
				lang: "en_US",
				text: {
					guides: { enable: false },
					eraser: { "erase-precisely": false },
					margin: { top: 20, left: 10, right: 10, bottom: 10 },
					mimeTypes: ["application/vnd.myscript.jiix"],
				},
				export: {
					"image-resolution": 300,
					jiix: {
						"bounding-box": false,
						strokes: false,
						ids: false,
						"full-stroke-ids": false,
						text: { chars: false, words: true, lines: false },
					},
				},
			},
			contentType: "Text",
			scaleX: 1,
			scaleY: 1,
			strokes: strokes.map((s, i) => ({
				id: `stroke-${i}`,
				pointerType: "pen",
				x: s.x,
				y: s.y,
				p: s.p,
				t: s.x.map((_, j) => Date.now() + j), // Generate timestamps
			})),
		});

		let hmac: string;
		try {
			hmac = await computeHmac(
				this.applicationKey,
				this.hmacKey,
				requestBody,
			);
		} catch (e) {
			new Notice("Ink OCR: Failed to compute HMAC signature.");
			return null;
		}

		let response: Response;
		try {
			response = await fetch(MYSCRIPT_API_URL, {
				method: "POST",
				headers: {
					Accept: "application/vnd.myscript.jiix",
					"Content-Type": "application/json",
					applicationKey: this.applicationKey,
					hmac: hmac,
				},
				body: requestBody,
			});
		} catch (e) {
			new Notice("Ink OCR: Network error contacting MyScript API.");
			return null;
		}

		if (!response.ok) {
			const errText = await response.text().catch(() => "");
			new Notice(
				`Ink OCR: MyScript API error ${response.status}: ${errText.slice(0, 100)}`,
			);
			return null;
		}

		const jiix = await response.json();
		// The JIIX response has a top-level label field with the recognised text
		let text: string | null = jiix?.label ?? null;
		if (text) {
			// Replace newlines with spaces for better searchability in Obsidian
			text = text.replace(/\n+/g, ' ').trim();
		}
		return text && text.length > 0 ? text : null;
	}
}

/** Compute HMAC-SHA512 using Web Crypto API (available in Electron / Obsidian). */
async function computeHmac(
	applicationKey: string,
	hmacKey: string,
	body: string,
): Promise<string> {
	const encoder = new TextEncoder();
	// Key is applicationKey + hmacKey concatenated
	const keyData = encoder.encode(applicationKey + hmacKey);
	// Message is just the body
	const message = encoder.encode(body);

	const cryptoKey = await window.crypto.subtle.importKey(
		"raw",
		keyData,
		{ name: "HMAC", hash: "SHA-512" },
		false,
		["sign"],
	);

	const signature = await window.crypto.subtle.sign(
		"HMAC",
		cryptoKey,
		message,
	);
	return Array.from(new Uint8Array(signature))
		.map((b) => b.toString(16).padStart(2, "0"))
		.join("");
}
