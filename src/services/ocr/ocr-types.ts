import { TLEditorSnapshot } from '@tldraw/tldraw';

/** Identifies which OCR provider is configured. */
export type OcrProviderType = 'none' | 'myscript';

/** Abstract interface all OCR providers must implement. */
export interface OcrProvider {
  readonly id: OcrProviderType;
  readonly name: string;
  /** Returns true when all required credentials are present. */
  isConfigured(): boolean;
  /**
   * Extract text from tldraw strokes.
   * Returns null when recognition fails or there are no strokes to process.
   */
  recognizeStrokes(snapshot: TLEditorSnapshot): Promise<string | null>;
}
