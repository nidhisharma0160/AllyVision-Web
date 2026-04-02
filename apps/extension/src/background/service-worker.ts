import type {
  CaptionProcessingResult,
  ExtensionRequest,
  ExtensionResponse,
  GenerateCaptionsResponse,
  GenerateSingleCaptionResponse,
  GetRecentScansResponse,
  GetSettingsResponse,
  SaveSettingsResponse
} from '@shared/types';
import { createRecordId } from '@shared/utils';
import { createProvider } from '../lib/provider-factory';
import { getRecentScans, getSettings, saveRecentScan, saveSettings } from '../lib/storage';

function buildGeneratedResult(result: {
  candidateId: string;
  suggestedAlt: string;
  detailedDescription?: string;
  confidence: 'high' | 'medium' | 'low';
  reason?: string;
}): CaptionProcessingResult {
  if (!result.suggestedAlt.trim()) {
    return {
      candidateId: result.candidateId,
      status: 'skipped',
      message: 'Skipped because no useful caption was produced for this image.'
    };
  }

  return {
    candidateId: result.candidateId,
    status: 'generated',
    caption: result,
    message: 'Caption generated successfully.'
  };
}

chrome.runtime.onMessage.addListener((message: ExtensionRequest, _sender, sendResponse) => {
  void (async () => {
    if (message.type === 'GET_SETTINGS') {
      const settings = await getSettings();
      const response: GetSettingsResponse = { type: 'GET_SETTINGS_RESULT', payload: settings };
      sendResponse(response satisfies ExtensionResponse);
      return;
    }

    if (message.type === 'SAVE_SETTINGS') {
      const saved = await saveSettings(message.payload);
      const response: SaveSettingsResponse = { type: 'SAVE_SETTINGS_RESULT', payload: saved };
      sendResponse(response satisfies ExtensionResponse);
      return;
    }

    if (message.type === 'GET_RECENT_SCANS') {
      const scans = await getRecentScans();
      const response: GetRecentScansResponse = { type: 'GET_RECENT_SCANS_RESULT', payload: scans };
      sendResponse(response satisfies ExtensionResponse);
      return;
    }

    if (message.type === 'GENERATE_CAPTIONS') {
      const settings = await getSettings();
      const provider = createProvider(settings);
      const issueIds = new Set(message.payload.summary.issues.map((issue) => issue.candidateId));
      const candidates = message.payload.summary.candidates.filter((candidate) => issueIds.has(candidate.id));

      const results: CaptionProcessingResult[] = [];

      for (const candidate of candidates) {
        try {
          const caption = await provider.generateCaption({
            candidate,
            mode: message.payload.mode
          });

          results.push(buildGeneratedResult(caption));
        } catch (error) {
          results.push({
            candidateId: candidate.id,
            status: 'failed',
            message: error instanceof Error ? error.message : 'Caption generation failed for this image.'
          });
        }
      }

      await saveRecentScan({
        id: createRecordId('scan'),
        savedAt: Date.now(),
        summary: message.payload.summary,
        results
      });

      const response: GenerateCaptionsResponse = {
        type: 'GENERATE_CAPTIONS_RESULT',
        payload: results
      };

      sendResponse(response satisfies ExtensionResponse);
      return;
    }

    if (message.type === 'GENERATE_SINGLE_CAPTION') {
      const settings = await getSettings();
      const provider = createProvider(settings);

      try {
        const caption = await provider.generateCaption({
          candidate: message.payload.candidate,
          mode: message.payload.mode
        });

        const result = buildGeneratedResult(caption);

        const response: GenerateSingleCaptionResponse = {
          type: 'GENERATE_SINGLE_CAPTION_RESULT',
          payload: result
        };

        sendResponse(response satisfies ExtensionResponse);
        return;
      } catch (error) {
        const failedResult: CaptionProcessingResult = {
          candidateId: message.payload.candidate.id,
          status: 'failed',
          message: error instanceof Error ? error.message : 'Caption generation failed for this image.'
        };

        const response: GenerateSingleCaptionResponse = {
          type: 'GENERATE_SINGLE_CAPTION_RESULT',
          payload: failedResult
        };

        sendResponse(response satisfies ExtensionResponse);
        return;
      }
    }

    sendResponse({ error: 'Unsupported message type.' });
  })().catch((error) => {
    sendResponse({ error: error instanceof Error ? error.message : 'Unknown error' });
  });

  return true;
});