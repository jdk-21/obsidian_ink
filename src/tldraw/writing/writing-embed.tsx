import "./writing-embed.scss";
import * as React from "react";
import { useRef, useState } from "react";
import { TldrawWritingEditorWrapper } from "./tldraw-writing-editor";
import InkPlugin from "../../main";
import { InkFileData, stringifyPageData } from "../../utils/page-file";
import { Notice, TFile } from "obsidian";
import {
	duplicateWritingFile,
	rememberDrawingFile,
	rememberWritingFile,
} from "src/utils/rememberDrawingFile";
import { isEmptyWritingFile } from "src/utils/tldraw-helpers";
import { useSelector } from "react-redux";
import { GlobalSessionState } from "src/logic/stores";
import { useDispatch } from "react-redux";
import { WritingEmbedPreviewWrapper } from "./writing-embed-preview/writing-embed-preview";
import { openInkFile } from "src/utils/open-file";
import { nanoid } from "nanoid";
import { embedShouldActivateImmediately } from "src/utils/storage";
import classNames from "classnames";
import { atom, useSetAtom } from "jotai";
import { getInkFileData } from "src/utils/getInkFileData";
import { verbose } from "src/utils/log-to-console";
import { getOcrProvider } from "src/services/ocr/ocr-service";
import { computeStrokesHash } from "src/services/ocr/stroke-extractor";

///////
///////

export enum WritingEmbedState {
	preview = "preview",
	loadingEditor = "loadingEditor",
	editor = "editor",
	loadingPreview = "unloadingEditor",
}
export const embedStateAtom = atom(WritingEmbedState.preview);
export const previewActiveAtom = atom<boolean>((get) => {
	const embedState = get(embedStateAtom);
	return embedState !== WritingEmbedState.editor;
});
export const editorActiveAtom = atom<boolean>((get) => {
	const embedState = get(embedStateAtom);
	return embedState !== WritingEmbedState.preview;
});

///////

export type WritingEditorControls = {
	save: Function;
	saveAndHalt: Function;
};

export function WritingEmbed(props: {
	plugin: InkPlugin;
	writingFileRef: TFile;
	pageData: InkFileData;
	save: (pageData: InkFileData) => void;
	remove: Function;
	onEditorClosed?: (pageData: InkFileData) => Promise<void>;
}) {
	const embedContainerElRef = useRef<HTMLDivElement>(null);
	const resizeContainerElRef = useRef<HTMLDivElement>(null);
	const editorControlsRef = useRef<WritingEditorControls>();
	const lastSavedPageDataRef = useRef<InkFileData>(props.pageData);
	// const previewFilePath = getPreviewFileResourcePath(props.plugin, props.fileRef)
	// const [embedId] = useState<string>(nanoid());
	// const activeEmbedId = useSelector((state: GlobalSessionState) => state.activeEmbedId);
	// const dispatch = useDispatch();

	const setEmbedState = useSetAtom(embedStateAtom);

	// On first mount
	React.useEffect(() => {
		//console.log('EMBED mounted')
		if (embedShouldActivateImmediately()) {
			// dispatch({ type: 'global-session/setActiveEmbedId', payload: embedId })
			setTimeout(() => {
				switchToEditMode();
			}, 200); // TODO: Why is there a delay?
		}
	}, []);

	// Whenever switching between readonly and edit mode
	// React.useEffect( () => {
	// 	if(embedState === EmbedState.preview) {
	// 		fetchTranscriptIfNeeded(props.plugin, props.fileRef, curPageData.current);
	// 	}
	// }, [embedState])

	// let isActive = (embedId === activeEmbedId);
	// if(!isActive && state === 'edit'){
	// 	saveAndSwitchToPreviewMode();
	// }

	const [transcript, setTranscript] = useState<string | undefined>(props.pageData.meta.transcript);
	const [strokesHash, setStrokesHash] = useState<string | undefined>(props.pageData.meta.transcriptStrokesHash);
	const [isRecognizing, setIsRecognizing] = useState(false);

	const runOcrRecognition = async (): Promise<string | null> => {
		const provider = getOcrProvider(props.plugin.settings);
		if (!provider) {
			new Notice(
				"No OCR provider configured. Go to Settings → Ink → Handwriting Recognition to set one up.",
				6000,
			);
			return null;
		}

		setIsRecognizing(true);
		new Notice("Recognizing handwriting...");

		try {
			const currentPageData = await getInkFileData(props.plugin, props.writingFileRef);
			if (!currentPageData) return null;

			const result = await provider.recognizeStrokes(currentPageData.tldraw);
			const currentHash = computeStrokesHash(currentPageData.tldraw);

			if (result) {
				setTranscript(result);
				setStrokesHash(currentHash);
				// Save transcript and hash to the file
				currentPageData.meta.transcript = result;
				currentPageData.meta.transcriptStrokesHash = currentHash;
				await props.plugin.app.vault.modify(
					props.writingFileRef,
					stringifyPageData(currentPageData),
				);
			}
			return result;
		} catch (e) {
			new Notice("OCR recognition failed.");
			return null;
		} finally {
			setIsRecognizing(false);
		}
	};

	const needsOcrUpdate = async (): Promise<boolean> => {
		// No transcript yet - needs OCR
		if (!transcript) return true;

		// Check if strokes have changed
		const currentPageData = await getInkFileData(props.plugin, props.writingFileRef);
		if (!currentPageData) return false;

		const currentHash = computeStrokesHash(currentPageData.tldraw);
		return currentHash !== strokesHash;
	};

	const commonExtendedOptions = [
		{
			text: "Copy writing",
			action: async () => {
				await rememberWritingFile(props.plugin, props.writingFileRef);
			},
		},
		// {
		// 	text: 'Open writing',
		// 	action: async () => {
		// 		openInkFile(props.plugin, props.fileRef)
		// 	}
		// },
		{
			text: isRecognizing ? "Recognizing..." : "Copy OCR text",
			action: async () => {
				if (isRecognizing) return;

				let textToCopy = transcript;

				// Run OCR if no transcript exists or strokes have changed
				if (await needsOcrUpdate()) {
					textToCopy = await runOcrRecognition() ?? undefined;
				}

				if (textToCopy) {
					navigator.clipboard.writeText(textToCopy);
					new Notice("OCR text copied to clipboard.");
				}
			},
		},
		{
			text: "Remove embed",
			action: () => {
				props.remove();
			},
		},
	];

	////////////

	return (
		<div
			ref={embedContainerElRef}
			className={classNames([
				"ddc_ink_embed",
				"ddc_ink_writing-embed",
			])}
			style={{
				// Must be padding as margin creates codemirror calculation issues
				paddingTop: "1em",
				paddingBottom: "0.5em",
			}}
		>
			{/* Include another container so that it's height isn't affected by the padding of the outer container */}
			<div
				className="ddc_ink_resize-container"
				ref={resizeContainerElRef}
			>
				<WritingEmbedPreviewWrapper
					plugin={props.plugin}
					onResize={(height: number) => resizeContainer(height)}
					writingFile={props.writingFileRef}
					onClick={async (event) => {
						// dispatch({ type: 'global-session/setActiveEmbedId', payload: embedId })
						// setPageData( await refreshPageData(props.plugin, props.fileRef) );
						switchToEditMode();
					}}
				/>

				<TldrawWritingEditorWrapper
					plugin={props.plugin} // TODO: Try and remove this
					onResize={(height: number) => resizeContainer(height)}
					writingFile={props.writingFileRef}
					save={handleSave}
					embedded
					saveControlsReference={registerEditorControls}
					closeEditor={saveAndSwitchToPreviewMode}
					extendedMenu={commonExtendedOptions}
				/>
			</div>
		</div>
	);

	// Helper functions
	///////////////////

	function registerEditorControls(handlers: WritingEditorControls) {
		editorControlsRef.current = handlers;
	}

	function handleSave(pageData: InkFileData) {
		lastSavedPageDataRef.current = pageData;
		props.save(pageData);
	}

	function resizeContainer(height: number) {
		if (!resizeContainerElRef.current) return;
		resizeContainerElRef.current.style.height = height + "px";
		setTimeout(() => {
			// Applies after slight delay so it doesn't affect the first resize
			if (!resizeContainerElRef.current) return;
			resizeContainerElRef.current.classList.add(
				"ddc_ink_smooth-transition",
			);
		}, 100);
	}

	function switchToEditMode() {
		verbose("Set WritingEmbedState: loadingEditor");
		setEmbedState(WritingEmbedState.loadingEditor);
	}

	async function saveAndSwitchToPreviewMode() {
		verbose("Set WritingEmbedState: loadingPreview");

		if (editorControlsRef.current) {
			await editorControlsRef.current.saveAndHalt();
		}

		setEmbedState(WritingEmbedState.loadingPreview);
		// Run OCR in the background after the editor has fully saved and closed
		if (props.onEditorClosed) {
			props.onEditorClosed(lastSavedPageDataRef.current);
		}
	}
}

export default WritingEmbed;
