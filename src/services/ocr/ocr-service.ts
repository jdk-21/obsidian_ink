import { PluginSettings } from 'src/types/plugin-settings';
import { OcrProvider } from './ocr-types';
import { MyScriptProvider } from './myscript-provider';

/**
 * Returns the active OCR provider based on plugin settings,
 * or null if OCR is disabled or not configured.
 */
export function getOcrProvider(settings: PluginSettings): OcrProvider | null {
  if (settings.ocrProvider === 'myscript') {
    const provider = new MyScriptProvider(
      settings.myScriptApplicationKey,
      settings.myScriptHmacKey,
    );
    return provider.isConfigured() ? provider : null;
  }
  return null;
}
