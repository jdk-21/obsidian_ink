// import { getAssetUrlsByMetaUrl } from '@tldraw/assets/urls';
import {
	EditorPosition,
	MarkdownPostProcessorContext,
	MarkdownRenderChild,
	TFile,
} from "obsidian";
import { getOcrProvider } from "src/services/ocr/ocr-service";
import { computeStrokesHash } from "src/services/ocr/stroke-extractor";
import * as React from "react";
import { Root, createRoot } from "react-dom/client";
import { InkFileData, stringifyPageData } from "src/utils/page-file";
import {
	DrawingEmbedData,
	applyCommonAncestorStyling,
	rebuildDrawingEmbed,
	removeEmbed,
	stringifyEmbedData,
} from "src/utils/embed";
import InkPlugin from "src/main";
import DrawingEmbed from "src/tldraw/drawing/drawing-embed";
import { DRAW_EMBED_KEY } from "src/constants";
import { Provider } from "react-redux";
import { store } from "src/logic/stores";
import { Provider as JotaiProvider } from "jotai";
import { debug } from "src/utils/log-to-console";

////////
////////

interface EmbedCtrls {
	removeEmbed: Function;
}

////////

export function registerDrawingEmbed(plugin: InkPlugin) {
	plugin.registerMarkdownCodeBlockProcessor(
		DRAW_EMBED_KEY,
		(source, el, ctx) => {
			const embedData = JSON.parse(source) as DrawingEmbedData;
			const embedCtrls: EmbedCtrls = {
				removeEmbed: () => removeEmbed(plugin, ctx, el),
			};
			if (embedData.filepath) {
				ctx.addChild(
					new DrawingEmbedWidget(
						el,
						plugin,
						embedData,
						embedCtrls,
						(newEmbedData) =>
							updateEmbed(plugin, ctx, el, newEmbedData),
						ctx,
					),
				);
			}
		},
	);
}

// let updateTimer: NodeJS.Timeout;
function updateEmbed(
	plugin: InkPlugin,
	ctx: MarkdownPostProcessorContext,
	el: HTMLElement,
	embedData: DrawingEmbedData,
) {
	// clearTimeout(updateTimer);

	// NOTE: The timeout stuff was here because I was trying to do this on every save... but it remounts the whole embed.
	// updateTimer = setTimeout( () => {

	const cmEditor = plugin.app.workspace.activeEditor?.editor;
	if (!cmEditor) return;

	const sectionInfo = ctx.getSectionInfo(el);
	if (
		sectionInfo?.lineStart === undefined ||
		sectionInfo.lineEnd === undefined
	)
		return;

	const embedStart: EditorPosition = {
		line: sectionInfo.lineStart + 1,
		ch: 0,
	};
	const embedEnd: EditorPosition = {
		line: sectionInfo.lineEnd - 1,
		ch: 1, // To allow for the closing } bracket
	};

	cmEditor.replaceRange(stringifyEmbedData(embedData), embedStart, embedEnd);

	// So even though it doesn't activate the visible cursor again when the embed updates & locks, it scrolls the cursors last position.
	// This prevents that.
	cmEditor.setCursor(embedStart);

	// }, 1000)
}

class DrawingEmbedWidget extends MarkdownRenderChild {
	el: HTMLElement;
	plugin: InkPlugin;
	embedData: DrawingEmbedData;
	embedCtrls: EmbedCtrls;
	root: Root;
	fileRef: TFile | null;
	updateEmbed: Function;
	ctx: MarkdownPostProcessorContext;

	constructor(
		el: HTMLElement,
		plugin: InkPlugin,
		embedData: DrawingEmbedData,
		embedCtrls: EmbedCtrls,
		updateEmbed: (embedData: DrawingEmbedData) => void,
		ctx: MarkdownPostProcessorContext,
	) {
		super(el);
		this.el = el;
		this.plugin = plugin;
		this.embedData = embedData;
		this.embedCtrls = embedCtrls;
		this.updateEmbed = updateEmbed;
		this.ctx = ctx;
	}

	async onload() {
		const v = this.plugin.app.vault;
		this.fileRef = v.getAbstractFileByPath(
			this.embedData.filepath,
		) as TFile;

		if (!this.fileRef || !(this.fileRef instanceof TFile)) {
			this.el.createEl("p").textContent = "Ink drawing file not found.";
			return;
		}

		const pageDataStr = await v.read(this.fileRef);
		const pageData = JSON.parse(pageDataStr) as InkFileData;

		this.root = createRoot(this.el);
		this.root.render(
			<JotaiProvider>
				<DrawingEmbed
					plugin={this.plugin}
					drawingFileRef={this.fileRef}
					pageData={pageData}
					saveSrcFile={this.save}
					setEmbedProps={this.setEmbedProps}
					remove={this.embedCtrls.removeEmbed}
					width={this.embedData.width}
					aspectRatio={this.embedData.aspectRatio}
					onEditorClosed={this.onEditorClosed}
				/>
			</JotaiProvider>,
		);

		applyCommonAncestorStyling(this.el);
	}

	async onunload() {
		this.root?.unmount();
	}

	// Helper functions
	///////////////////

	save = async (pageData: InkFileData) => {
		if (!this.fileRef) return;
		const pageDataStr = stringifyPageData(pageData);
		await this.plugin.app.vault.modify(this.fileRef, pageDataStr);
	};

	setEmbedProps = async (width: number, aspectRatio: number) => {
		const newEmbedData: DrawingEmbedData = {
			...this.embedData,
			width,
			aspectRatio,
		};
		this.updateEmbed(newEmbedData);
	};

	onEditorClosed = async (pageData: InkFileData): Promise<void> => {
		const provider = getOcrProvider(this.plugin.settings);
		if (!provider) return;

		// Check if strokes have changed since last OCR
		const currentHash = computeStrokesHash(pageData.tldraw);
		const previousHash = pageData.meta.transcriptStrokesHash;

		// Skip OCR if strokes haven't changed and we already have a transcript
		if (previousHash && currentHash === previousHash && pageData.meta.transcript) {
			return;
		}

		let transcript: string | null = null;
		try {
			transcript = await provider.recognizeStrokes(pageData.tldraw);
		} catch (e) {
			return;
		}
		if (!transcript) return;

		// Update the source .drawing file metadata with the transcript and hash
		if (this.fileRef) {
			try {
				// Update the pageData we already have instead of re-reading from disk
				pageData.meta.transcript = transcript;
				pageData.meta.transcriptStrokesHash = currentHash;
				await this.plugin.app.vault.modify(
					this.fileRef,
					stringifyPageData(pageData),
				);
			} catch (e) {
				// Non-fatal
			}
		}

		// Update the markdown codeblock so the transcript is searchable in Obsidian
		this.updateEmbedTranscript(transcript);
	};

	private updateEmbedTranscript(transcript: string) {
		const newEmbedData: DrawingEmbedData = {
			...this.embedData,
			transcript,
		};
		// this.updateEmbed calls the updateEmbed closure which uses ctx + cmEditor
		this.updateEmbed(newEmbedData);
		// Keep in-memory copy in sync
		this.embedData = newEmbedData;
	}
}
