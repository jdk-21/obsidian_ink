// import { getAssetUrlsByMetaUrl } from '@tldraw/assets/urls';
import {
	MarkdownPostProcessorContext,
	MarkdownRenderChild,
	MarkdownView,
	TFile,
} from "obsidian";
import * as React from "react";
import { Root, createRoot } from "react-dom/client";
import { InkFileData, stringifyPageData } from "src/utils/page-file";
import {
	WritingEmbedData as WritingEmbedData,
	applyCommonAncestorStyling,
	removeEmbed,
} from "src/utils/embed";
import InkPlugin from "src/main";
import WritingEmbed from "src/tldraw/writing/writing-embed";
import { WRITE_EMBED_KEY } from "src/constants";
import { getOcrProvider } from "src/services/ocr/ocr-service";
import { computeStrokesHash } from "src/services/ocr/stroke-extractor";
import { Provider as JotaiProvider } from "jotai";

////////
////////

interface EmbedCtrls {
	removeEmbed: Function;
}

////////

export function registerWritingEmbed(plugin: InkPlugin) {
	plugin.registerMarkdownCodeBlockProcessor(
		WRITE_EMBED_KEY,
		(source, el, ctx) => {
			const embedData = JSON.parse(source) as WritingEmbedData;
			const embedCtrls: EmbedCtrls = {
				removeEmbed: () => removeEmbed(plugin, ctx, el),
			};
			if (embedData.filepath) {
				ctx.addChild(
					new WritingEmbedWidget(
						el,
						plugin,
						embedData,
						embedCtrls,
						ctx,
					),
				);
			}
		},
	);
}

class WritingEmbedWidget extends MarkdownRenderChild {
	el: HTMLElement;
	plugin: InkPlugin;
	embedData: WritingEmbedData;
	embedCtrls: EmbedCtrls;
	ctx: MarkdownPostProcessorContext;
	root: Root;
	fileRef: TFile | null;

	constructor(
		el: HTMLElement,
		plugin: InkPlugin,
		embedData: WritingEmbedData,
		embedCtrls: EmbedCtrls,
		ctx: MarkdownPostProcessorContext,
	) {
		super(el);
		this.el = el;
		this.plugin = plugin;
		this.embedData = embedData;
		this.embedCtrls = embedCtrls;
		this.ctx = ctx;
	}

	async onload() {
		const v = this.plugin.app.vault;
		this.fileRef = v.getAbstractFileByPath(
			this.embedData.filepath,
		) as TFile;

		if (!this.fileRef || !(this.fileRef instanceof TFile)) {
			this.el.createEl("p").textContent =
				"Ink writing file not found: " + this.embedData.filepath;
			return;
		}

		const pageDataStr = await v.read(this.fileRef);
		const pageData = JSON.parse(pageDataStr) as InkFileData;

		if (!this.root) this.root = createRoot(this.el);
		this.root.render(
			<JotaiProvider>
				<WritingEmbed
					plugin={this.plugin}
					writingFileRef={this.fileRef}
					pageData={pageData}
					save={this.save}
					remove={this.embedCtrls.removeEmbed}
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
			// Silently ignore OCR errors — the embed is already saved
			return;
		}
		if (!transcript) return;

		// Update the source .writing file with the transcript and hash in its metadata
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
				// Non-fatal: transcript won't be in source file but codeblock update below may still work
			}
		}

		// Update the markdown codeblock so the transcript is searchable in Obsidian
		this.updateEmbedTranscript(transcript);
	};

	private updateEmbedTranscript(transcript: string) {
		const cmEditor = this.plugin.app.workspace.activeEditor?.editor;
		if (!cmEditor) return;

		const sectionInfo = this.ctx.getSectionInfo(this.el);
		if (
			sectionInfo?.lineStart === undefined ||
			sectionInfo.lineEnd === undefined
		)
			return;

		const newEmbedData: WritingEmbedData = {
			...this.embedData,
			transcript,
		};

		const newContent = JSON.stringify(newEmbedData, null, "\t");

		const embedStart = { line: sectionInfo.lineStart + 1, ch: 0 };
		const embedEnd = { line: sectionInfo.lineEnd - 1, ch: 1 };

		cmEditor.replaceRange(newContent, embedStart, embedEnd);
		// Prevent the editor cursor from jumping to the changed location
		cmEditor.setCursor(embedStart);

		// Keep the in-memory embedData in sync
		this.embedData = newEmbedData;
	}
}
